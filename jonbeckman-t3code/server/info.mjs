// The Umbrel tile. Runs behind Umbrel's login on port 3506.
//
//   /_umbrel/pair, /_umbrel/page.js, /_umbrel/api/pair, /_umbrel/healthz
//       This process: the pairing page and its link minting.
//   everything else, including every WebSocket upgrade
//       proxy.mjs forwards it to T3 Code's own server on the private
//       Docker network. T3's sign-in still applies.
//
// The pairing button runs, with stdout captured:
//   t3 auth pairing create --base-dir /data --base-url <origin> --json --ttl 15m --log-level error
// v0.1.15 --help names `pairing create` and `--base-url` ("a ready /pair#token=... link").
// --json is the machine-readable form of that command. The URL is returned
// on this HTTP response and is not written to this process's logs.
//
// T3_BASE_URL, when set, is that origin in full (scheme, host, and port).
// The compose default is https://umbrel.skate-pence.ts.net:8443, Tailscale
// Serve in front of the published port. An unset or empty T3_BASE_URL keeps
// the older origin: http://<T3_BASE_HOST>:3773.
//
// T3_ADDRESS is the Docker publish address (tailnet IPv4). T3_BASE_HOST is
// the host inside the pairing link when T3_BASE_URL is empty. v0.1.15
// isTailnetHost accepts a *.ts.net name or an IPv6 address in
// fd7a:115c:a1e0::/48. It does not accept 100.64.0.0/10, so
// http://100.114.244.65:3773 fails later with PeerLinkError. The port stays
// bound to the IPv4. Desktop and mobile clients keep using that address;
// only a browser at this tile uses the proxy.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { pathToFileURL } from 'node:url';
import { createProxy, isReservedPath, DEFAULT_UPSTREAM, RESERVED_PREFIX } from './proxy.mjs';

const port = Number(process.argv[2] || process.env.PORT || 3506);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  process.stderr.write('info port is invalid\n');
  process.exit(1);
}

export const DEFAULT_BASE_HOST = 'umbrel.skate-pence.ts.net';

const HERE = new URL('.', import.meta.url);
const html = readFileSync(new URL('./info.html', HERE), 'utf8');
const script = readFileSync(new URL('./page.js', HERE));
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

export function ipv4Problem(address) {
  if (address === '0.0.0.0' || address === '::' || address === '::0' || address === '[::]' || address === '*') {
    return 'wildcard';
  }
  const parts = String(address || '').split('.');
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)) {
    return 'not-ipv4';
  }
  return '';
}

// Empty string means the host is usable in http://<host>:3773.
// Accept a DNS hostname (the MagicDNS name is one) or an IPv6 address.
// Reject IPv4, including the tailnet CGNAT address, and anything that is
// already a URL.
export function baseHostProblem(host) {
  if (typeof host !== 'string' || host.length === 0) return 'empty';
  if (host.length > 253) return 'not-host';
  // Printable ASCII only: no spaces, tabs, newlines, or other controls.
  if (/[^\u0021-\u007e]/.test(host)) return 'illegal-char';
  if (host.includes('%')) return 'illegal-char';
  if (host.includes('://') || /[\\/?#@]/.test(host)) return 'url';

  const wrapped = host.startsWith('[') && host.endsWith(']');
  const bare = wrapped ? host.slice(1, -1) : host;
  if (!bare || bare.includes('[') || bare.includes(']')) return 'not-host';
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(bare) || isIP(bare) === 4) return 'ipv4';
  if (bare.includes(':') || wrapped) {
    if (isIP(bare) !== 6) return 'not-host';
    const lower = bare.toLowerCase();
    if (lower === '::' || lower === '::0') return 'not-host';
    // Dotted or hex IPv4-mapped form. isTailnetHost does not treat it as Tailscale.
    if (lower.includes('.') || lower.startsWith('::ffff:')) return 'ipv4';
    return '';
  }
  if (!isDnsHostname(bare)) return 'not-host';
  return '';
}

function isDnsHostname(host) {
  if (host.length > 253 || host.endsWith('.')) return false;
  const labels = host.split('.');
  if (labels.some((label) => label.length === 0)) return false;
  return labels.every((label) => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label));
}

// Empty string means the value is a usable http(s) origin: scheme, host,
// and an optional port, with no userinfo, path, query, or hash.
export function originProblem(origin) {
  if (typeof origin !== 'string' || origin.length === 0) return 'empty';
  if (origin.length > 300) return 'not-origin';
  if (/[^\u0021-\u007e]/.test(origin)) return 'illegal-char';
  let url;
  try {
    url = new URL(origin);
  } catch {
    return 'not-origin';
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'scheme';
  if (url.username || url.password) return 'userinfo';
  if ((url.pathname !== '/' && url.pathname !== '') || url.search || url.hash) return 'path';
  if (!url.host) return 'not-origin';
  return '';
}

// baseUrl wins when it is non-empty. The caller rejects a bad value first.
// An empty baseUrl keeps http://<host>:3773.
export function advertisedOrigin(host, baseUrl) {
  const override = typeof baseUrl === 'string' ? baseUrl.trim() : '';
  if (override) return new URL(override).origin;
  const wrapped = host.startsWith('[') && host.endsWith(']');
  const bare = (wrapped ? host.slice(1, -1) : host).toLowerCase();
  const formatted = bare.includes(':') ? `[${bare}]` : bare;
  return `http://${formatted}:3773`;
}

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

export function renderPage(template, { baseHost, bindAddress, baseUrl }) {
  const override = typeof baseUrl === 'string' ? baseUrl.trim() : '';
  const baseText = override
    ? (originProblem(override) ? 'T3_BASE_URL is not an http(s) origin' : advertisedOrigin(baseHost, override))
    : (baseHostProblem(baseHost)
      ? 'T3_BASE_HOST is not a DNS hostname or an IPv6 address'
      : advertisedOrigin(baseHost));
  const bindText = ipv4Problem(bindAddress)
    ? 'T3_ADDRESS is not a specific IPv4 address'
    : bindAddress;
  return String(template)
    .replaceAll('__T3_BASE_URL__', escapeHtml(baseText))
    .replaceAll('__T3_BIND__', escapeHtml(bindText));
}

function leHexToInt(hex) {
  if (!/^[0-9a-fA-F]{8}$/.test(hex || '')) return null;
  const bytes = Buffer.from(hex, 'hex');
  return ((bytes[3] << 24) | (bytes[2] << 16) | (bytes[1] << 8) | bytes[0]) >>> 0;
}

function intToIpv4(value) {
  return `${(value >>> 24) & 255}.${(value >>> 16) & 255}.${(value >>> 8) & 255}.${value & 255}`;
}

// Loopback, every default-route gateway, and the first host of each
// directly connected non-loopback network. /proc/net/route is little-endian.
// The first host is (destination & mask) + 1, so a /16 allows x.y.0.1 and
// a narrower mask is not treated as a /24. umbrelOS 2 reaches the tile from
// the Umbrel bridge gateway. With two networks, Docker may put the default
// route on t3_private, and that gateway is then not 10.21.0.1.
export function bridgeGatewayIps(routeText) {
  const ips = new Set(['127.0.0.1', '::1']);
  for (const line of String(routeText || '').trim().split('\n').slice(1)) {
    const fields = line.trim().split(/\s+/);
    const iface = fields[0];
    const destination = fields[1];
    const gateway = fields[2];
    const mask = fields[7];
    const gatewayIp = gateway && gateway !== '00000000' ? leHexToInt(gateway) : null;
    if (gatewayIp !== null) ips.add(intToIpv4(gatewayIp));
    if (!iface || iface === 'lo' || gateway !== '00000000') continue;
    const network = leHexToInt(destination);
    const maskValue = leHexToInt(mask);
    if (network === null || maskValue === null || maskValue === 0) continue;
    const base = (network & maskValue) >>> 0;
    const firstHost = (base + 1) >>> 0;
    if ((firstHost & maskValue) !== base) continue;
    const ip = intToIpv4(firstHost);
    if (ip !== '0.0.0.0') ips.add(ip);
  }
  return ips;
}

export function allowRequest(ip, { gateways, proxyIps }) {
  const normalized = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  return gateways.has(normalized) || gateways.has(ip) || proxyIps.has(normalized) || proxyIps.has(ip);
}

// Accept only the link this page asked t3 to mint. A stdout line that is
// not that URL is refused, and nothing from the CLI is logged.
export function pairingFromJson(text, host, baseUrl) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed.pairUrl !== 'string' || typeof parsed.expiresAt !== 'string') return null;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(parsed.expiresAt)) return null;
  let url;
  try {
    url = new URL(parsed.pairUrl);
  } catch {
    return null;
  }
  let expected;
  try {
    expected = new URL(advertisedOrigin(host, baseUrl)).origin;
  } catch {
    return null;
  }
  if (url.username || url.password) return null;
  if (url.origin !== expected || url.pathname !== '/pair' || url.search) return null;
  if (!url.hash.startsWith('#token=') || url.hash.length < '#token='.length + 4) return null;
  return { url: url.toString(), expiresAt: parsed.expiresAt };
}

function clientIp(req) {
  const raw = req.socket.remoteAddress || '';
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
}

function log(level, msg, fields = {}) {
  process.stdout.write(`${JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields })}\n`);
}

let routeText = '';
try {
  routeText = readFileSync('/proc/net/route', 'utf8');
} catch {
  routeText = '';
}
const gateways = bridgeGatewayIps(routeText);
let proxyIps = new Set();
let proxyMissLogged = false;
const proxyHost = process.env.APP_PROXY_HOST || '';

async function refreshProxy() {
  if (!proxyHost) return;
  try {
    const rows = await lookup(proxyHost, { all: true });
    proxyIps = new Set(rows.map((row) => row.address));
    proxyMissLogged = false;
  } catch (error) {
    if (proxyMissLogged) return;
    proxyMissLogged = true;
    log('info', 'app proxy lookup missed', { host: proxyHost, error: error.code || 'lookup failed' });
  }
}

let pairing = false;

function configuredHosts() {
  return {
    bindAddress: process.env.T3_ADDRESS || '',
    baseHost: process.env.T3_BASE_HOST || DEFAULT_BASE_HOST,
    baseUrl: process.env.T3_BASE_URL || '',
  };
}

function runPairing(host, baseUrl) {
  const origin = advertisedOrigin(host, baseUrl);
  return new Promise((resolve) => {
    const child = spawn(
      't3',
      [
        'auth',
        'pairing',
        'create',
        '--base-dir',
        '/data',
        '--base-url',
        origin,
        '--json',
        '--ttl',
        '15m',
        '--log-level',
        'error',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], env: process.env },
    );
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, 30_000);
    child.stdout.on('data', (chunk) => {
      if (stdout.length < 8192) stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 2048) stderr += chunk.toString('utf8');
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        log('error', 'pairing create failed', { exit: code ?? 1, stderrBytes: Buffer.byteLength(stderr) });
        resolve(null);
        return;
      }
      resolve(pairingFromJson(stdout, host, baseUrl));
    });
  });
}

function send(res, status, body, type) {
  const payload = type.startsWith('application/json') ? JSON.stringify(body) : body;
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': CSP,
  });
  res.end(payload);
}

// A browser POST from another site would carry Umbrel's login cookie too.
// Refuse it when Origin names a different host than the request. A client
// with no Origin (curl, tests, the tile's own fetch in older browsers) is
// allowed, as T3 itself allows it.
export function sameOriginPost(headers) {
  const origin = headers.origin;
  if (origin === undefined) return true;
  if (headers['sec-fetch-site'] === 'same-origin') return true;
  try {
    return new URL(origin).host.toLowerCase() === String(headers.host || '').toLowerCase();
  } catch {
    return false;
  }
}

function pairingRoutes() {
  return {
    async healthz(req, res) {
      send(res, 200, 'ok\n', 'text/plain; charset=utf-8');
    },
    async pairPage(req, res) {
      send(res, 200, renderPage(html, configuredHosts()), 'text/html; charset=utf-8');
    },
    async pageScript(req, res) {
      send(res, 200, script, 'text/javascript; charset=utf-8');
    },
    async mint(req, res) {
      if (!sameOriginPost(req.headers)) {
        send(res, 403, { error: 'Cross-site request refused.' }, 'application/json; charset=utf-8');
        return;
      }
      const { bindAddress, baseHost, baseUrl } = configuredHosts();
      if (ipv4Problem(bindAddress)) {
        send(res, 500, { error: 'T3_ADDRESS is not a specific IPv4 address.' }, 'application/json; charset=utf-8');
        return;
      }
      const override = baseUrl.trim();
      if (override) {
        if (originProblem(override)) {
          send(res, 500, { error: 'T3_BASE_URL must be an http or https origin.' }, 'application/json; charset=utf-8');
          return;
        }
      } else if (baseHostProblem(baseHost)) {
        send(res, 500, { error: 'T3_BASE_HOST must be a DNS hostname or an IPv6 address.' }, 'application/json; charset=utf-8');
        return;
      }
      if (pairing) {
        send(res, 429, { error: 'A pairing link is already being created.' }, 'application/json; charset=utf-8');
        return;
      }
      pairing = true;
      try {
        const issued = await runPairing(baseHost, override);
        if (!issued) {
          send(res, 502, { error: 'Could not create a pairing link. The server may still be starting.' }, 'application/json; charset=utf-8');
          return;
        }
        log('info', 'issued a pairing link', { expiresAt: issued.expiresAt });
        send(res, 200, { url: issued.url, expiresAt: issued.expiresAt }, 'application/json; charset=utf-8');
      } finally {
        pairing = false;
      }
    },
  };
}

// Resolve a /_umbrel/ request to a handler. Every other /_umbrel/ path is a
// 404 here and is never forwarded to T3.
export function routeReserved(method, path) {
  const routes = pairingRoutes();
  if (method === 'GET' && path === `${RESERVED_PREFIX}/healthz`) return routes.healthz;
  if (method === 'GET' && (path === `${RESERVED_PREFIX}/pair` || path === `${RESERVED_PREFIX}/pair/`)) return routes.pairPage;
  if (method === 'GET' && path === `${RESERVED_PREFIX}/page.js`) return routes.pageScript;
  if (method === 'POST' && path === `${RESERVED_PREFIX}/api/pair`) return routes.mint;
  return null;
}

function main() {
  const proxy = createProxy({
    upstream: process.env.T3_UPSTREAM || DEFAULT_UPSTREAM,
    injectLink: process.env.T3_TILE_PAIR_LINK !== '0',
    allow: (socket) => {
      const raw = socket.remoteAddress || '';
      return allowRequest(raw.startsWith('::ffff:') ? raw.slice(7) : raw, { gateways, proxyIps });
    },
  });
  const server = createServer(async (req, res) => {
    const path = (req.url || '/').split('?')[0];
    const ip = clientIp(req);
    if (!allowRequest(ip, { gateways, proxyIps })) {
      send(res, 403, 'forbidden\n', 'text/plain; charset=utf-8');
      return;
    }
    if (isReservedPath(req.url)) {
      const handler = routeReserved(req.method, path);
      if (!handler) {
        send(res, 404, 'not found\n', 'text/plain; charset=utf-8');
        return;
      }
      await handler(req, res);
      return;
    }
    proxy.handleRequest(req, res);
  });
  // A long agent turn or an upload must not be cut by Node's defaults.
  server.requestTimeout = 0;
  server.timeout = 0;
  server.on('upgrade', (req, socket, head) => proxy.handleUpgrade(req, socket, head));

  refreshProxy().finally(() => {
    setInterval(() => {
      refreshProxy().catch(() => {});
    }, 30_000).unref();
    server.listen(port, '0.0.0.0');
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
