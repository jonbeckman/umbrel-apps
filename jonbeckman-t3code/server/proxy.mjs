// Reverse proxy from the Umbrel tile to T3 Code's own web server.
//
// The tile (info.mjs, port 3506, behind the Umbrel login) forwards every
// request that is not under /_umbrel/ to the `server` container on the
// private Docker network. That covers the web app, its HTTP API, and every
// WebSocket route (/ws for the app, plus the device, speech, and browser
// streams), because the proxy forwards by upgrade header and not by a
// path list.
//
// Nothing here replaces T3's sign-in. T3 still demands its own session
// cookie or bearer token on every API call and WebSocket.
//
// Origin and Host are forwarded unchanged. T3 v0.1.15 accepts a
// cookie-authenticated request that carries an Origin header only when
// Sec-Fetch-Site is same-origin, or the Origin's host equals the request's
// Host (or X-Forwarded-Host) header (isBrowserOriginAllowed in
// apps/server/src/auth/EnvironmentAuth.ts). Umbrel's gateway keeps the
// browser's Host and sets X-Forwarded-Host to it. So a browser on
// http://umbrel.local:3506, http://192.168.0.254:3506, or
// http://umbrel.skate-pence.ts.net:3506 sends Origin and Host that agree,
// and this hop must not touch either. A rewritten Origin would be a
// weaker check than the one T3 already runs.
import http from 'node:http';
import net from 'node:net';

export const RESERVED_PREFIX = '/_umbrel';
export const DEFAULT_UPSTREAM = 'jonbeckman-t3code_server_1:3773';

// Hop-by-hop headers are not forwarded (RFC 9110 7.6.1). Upgrade and
// Connection are put back by hand for WebSocket handshakes.
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

export function parseUpstream(value) {
  const text = String(value || DEFAULT_UPSTREAM).trim();
  const match = text.match(/^([A-Za-z0-9._-]+):(\d{1,5})$/);
  if (!match) throw new Error('T3_UPSTREAM must be host:port');
  const port = Number(match[2]);
  if (port < 1 || port > 65535) throw new Error('T3_UPSTREAM port is out of range');
  return { host: match[1], port };
}

export function isReservedPath(url) {
  const pathname = String(url || '/').split('?')[0];
  return pathname === RESERVED_PREFIX || pathname.startsWith(`${RESERVED_PREFIX}/`);
}

function connectionTokens(headers) {
  return String(headers.connection || '')
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean);
}

export function isWebSocketUpgrade(req) {
  return (
    String(req.headers.upgrade || '').toLowerCase() === 'websocket' &&
    connectionTokens(req.headers).includes('upgrade')
  );
}

function remoteAddress(socket) {
  const raw = socket.remoteAddress || '';
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
}

// Umbrel's gateway sets X-Forwarded-Proto, -Host and -For. Keep what it
// set. Fill in only what is missing, from this connection's own view.
function forwardedDefaults(headers, socket) {
  const extra = {};
  if (!headers['x-forwarded-proto']) extra['x-forwarded-proto'] = 'http';
  if (!headers['x-forwarded-host'] && headers.host) extra['x-forwarded-host'] = headers.host;
  if (!headers['x-forwarded-for']) extra['x-forwarded-for'] = remoteAddress(socket);
  return extra;
}

export function upstreamHeaders(req, { identityEncoding = false } = {}) {
  const drop = new Set([...HOP_BY_HOP, ...connectionTokens(req.headers)]);
  const out = {};
  for (const [name, value] of Object.entries(req.headers)) {
    if (!drop.has(name)) out[name] = value;
  }
  Object.assign(out, forwardedDefaults(req.headers, req.socket));
  if (identityEncoding) out['accept-encoding'] = 'identity';
  return out;
}

function responseHeaders(upstreamResponse) {
  const drop = new Set([...HOP_BY_HOP, ...connectionTokens(upstreamResponse.headers)]);
  const out = {};
  for (const [name, value] of Object.entries(upstreamResponse.headers)) {
    if (!drop.has(name)) out[name] = value;
  }
  return out;
}

const SESSION_COOKIE = /(?:^|;\s*)t3_session/;

// A browser with no T3 session cookie is at T3's sign-in screen. Only that
// page gets the pairing link. A paired browser sees T3 untouched.
export function wantsPairLink(req, enabled) {
  if (!enabled || req.method !== 'GET') return false;
  if (!String(req.headers.accept || '').includes('text/html')) return false;
  if (req.headers['sec-fetch-dest'] && req.headers['sec-fetch-dest'] !== 'document') return false;
  return !SESSION_COOKIE.test(String(req.headers.cookie || ''));
}

export const PAIR_LINK_HTML =
  '<a id="umbrel-t3-pair" href="/_umbrel/pair" style="position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:2147483647;padding:4px 10px;border-radius:999px;background:#000c;color:#fff;font:12px/1.4 system-ui,sans-serif;text-decoration:none">Need a pairing link? Open the Umbrel pairing page</a>';

export function injectPairLink(html) {
  const index = html.toLowerCase().lastIndexOf('</body>');
  if (index < 0) return `${html}${PAIR_LINK_HTML}`;
  return `${html.slice(0, index)}${PAIR_LINK_HTML}${html.slice(index)}`;
}

const BAD_GATEWAY_BODY =
  '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="5"><title>T3 Code</title><p>T3 Code is not answering yet. This page retries every five seconds.</p><p><a href="/_umbrel/pair">Pairing page</a></p>\n';

export function createProxy({ upstream, allow, injectLink = true, agent, halfCloseMs = 2000 } = {}) {
  const target = typeof upstream === 'string' ? parseUpstream(upstream) : upstream;
  const keepAlive = agent ?? new http.Agent({ keepAlive: true, maxSockets: 64 });

  function handleRequest(req, res) {
    const inject = wantsPairLink(req, injectLink);
    const upstreamReq = http.request(
      {
        host: target.host,
        port: target.port,
        method: req.method,
        path: req.url,
        headers: upstreamHeaders(req, { identityEncoding: inject }),
        agent: keepAlive,
      },
      (upstreamRes) => {
        const headers = responseHeaders(upstreamRes);
        const type = String(upstreamRes.headers['content-type'] || '');
        const canInject =
          inject &&
          upstreamRes.statusCode === 200 &&
          type.startsWith('text/html') &&
          !upstreamRes.headers['content-encoding'];
        if (!canInject) {
          res.writeHead(upstreamRes.statusCode, upstreamRes.statusMessage, headers);
          upstreamRes.pipe(res);
          return;
        }
        const chunks = [];
        upstreamRes.on('data', (chunk) => chunks.push(chunk));
        upstreamRes.on('end', () => {
          const body = Buffer.from(injectPairLink(Buffer.concat(chunks).toString('utf8')), 'utf8');
          delete headers['content-length'];
          delete headers.etag;
          headers['content-length'] = String(body.length);
          res.writeHead(upstreamRes.statusCode, upstreamRes.statusMessage, headers);
          res.end(body);
        });
        upstreamRes.on('error', () => res.destroy());
      },
    );
    upstreamReq.on('error', () => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.writeHead(502, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'retry-after': '5',
      });
      res.end(BAD_GATEWAY_BODY);
    });
    res.on('close', () => {
      if (!res.writableEnded) upstreamReq.destroy();
    });
    req.pipe(upstreamReq);
  }

  function refuse(socket, status, text) {
    socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.destroy();
  }

  function handleUpgrade(req, socket, head) {
    if (allow && !allow(socket)) return refuse(socket, 403, 'Forbidden');
    if (isReservedPath(req.url) || !isWebSocketUpgrade(req)) return refuse(socket, 404, 'Not Found');

    const extra = forwardedDefaults(req.headers, socket);
    const lines = [`${req.method} ${req.url} HTTP/1.1`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    }
    for (const [name, value] of Object.entries(extra)) lines.push(`${name}: ${value}`);

    const upstreamSocket = net.connect({ host: target.host, port: target.port });
    let open = false;
    const close = () => {
      socket.destroy();
      upstreamSocket.destroy();
    };
    // http.Server keeps half-open sockets alive. When one side finishes, give
    // the other a moment to flush, then drop both so nothing lingers.
    const finish = () => setTimeout(close, halfCloseMs).unref();
    socket.on('end', finish);
    upstreamSocket.on('end', finish);
    socket.on('error', close);
    upstreamSocket.on('error', () => {
      if (!open && socket.writable) {
        refuse(socket, 502, 'Bad Gateway');
        upstreamSocket.destroy();
        return;
      }
      close();
    });
    socket.on('close', close);
    upstreamSocket.on('close', close);
    upstreamSocket.on('connect', () => {
      open = true;
      socket.setNoDelay(true);
      upstreamSocket.setNoDelay(true);
      socket.setKeepAlive(true, 30_000);
      upstreamSocket.setKeepAlive(true, 30_000);
      upstreamSocket.write(`${lines.join('\r\n')}\r\n\r\n`);
      if (head && head.length) upstreamSocket.write(head);
      socket.pipe(upstreamSocket);
      upstreamSocket.pipe(socket);
    });
  }

  return { handleRequest, handleUpgrade, target };
}
