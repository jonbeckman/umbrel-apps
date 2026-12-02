// Setup page behind the Umbrel login. T3's own UI is not this port.
//
// A button runs, with stdout captured:
//   t3 auth pairing create --base-dir /data --base-url http://<T3_ADDRESS>:3773 --json --ttl 15m --log-level error
// v0.1.13 --help names `pairing create` and `--base-url` ("a ready /pair#token=... link").
// --json is the machine-readable form of that command. The URL is returned
// on this HTTP response and is not written to this process's logs.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { pathToFileURL } from 'node:url';

const port = Number(process.argv[2] || process.env.PORT || 3506);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  process.stderr.write('info port is invalid\n');
  process.exit(1);
}

const HERE = new URL('.', import.meta.url);
const html = readFileSync(new URL('./info.html', HERE));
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

export function bridgeGatewayIps(routeText) {
  const ips = new Set(['127.0.0.1', '::1']);
  for (const line of String(routeText || '').trim().split('\n').slice(1)) {
    const gw = line.trim().split(/\s+/)[2];
    if (!gw || gw === '00000000' || gw.length !== 8) continue;
    const bytes = Buffer.from(gw, 'hex');
    ips.add(`${bytes[3]}.${bytes[2]}.${bytes[1]}.${bytes[0]}`);
  }
  return ips;
}

export function allowRequest(ip, { gateways, proxyIps }) {
  const normalized = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  return gateways.has(normalized) || gateways.has(ip) || proxyIps.has(normalized) || proxyIps.has(ip);
}

// Accept only the link this page asked t3 to mint. A stdout line that is
// not that URL is refused, and nothing from the CLI is logged.
export function pairingFromJson(text, address) {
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
  const expected = `http://${address}:3773`;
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

function runPairing(address) {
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
        `http://${address}:3773`,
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
      resolve(pairingFromJson(stdout, address));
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

function main() {
  const server = createServer(async (req, res) => {
    const path = (req.url || '/').split('?')[0];
    const ip = clientIp(req);
    if (!allowRequest(ip, { gateways, proxyIps })) {
      send(res, 403, 'forbidden\n', 'text/plain; charset=utf-8');
      return;
    }
    if (path === '/healthz') {
      send(res, 200, 'ok\n', 'text/plain; charset=utf-8');
      return;
    }
    if (path === '/page.js' && req.method === 'GET') {
      send(res, 200, script, 'text/javascript; charset=utf-8');
      return;
    }
    if ((path === '/' || path === '/index.html') && req.method === 'GET') {
      send(res, 200, html, 'text/html; charset=utf-8');
      return;
    }
    if (path === '/api/pair' && req.method === 'POST') {
      const address = process.env.T3_ADDRESS || '';
      if (ipv4Problem(address)) {
        send(res, 500, { error: 'T3_ADDRESS is not a specific IPv4 address.' }, 'application/json; charset=utf-8');
        return;
      }
      if (pairing) {
        send(res, 429, { error: 'A pairing link is already being created.' }, 'application/json; charset=utf-8');
        return;
      }
      pairing = true;
      try {
        const issued = await runPairing(address);
        if (!issued) {
          send(res, 502, { error: 'Could not create a pairing link. The server may still be starting.' }, 'application/json; charset=utf-8');
          return;
        }
        log('info', 'issued a pairing link', { expiresAt: issued.expiresAt });
        send(res, 200, { url: issued.url, expiresAt: issued.expiresAt }, 'application/json; charset=utf-8');
      } finally {
        pairing = false;
      }
      return;
    }
    send(res, 404, 'not found\n', 'text/plain; charset=utf-8');
  });

  refreshProxy().finally(() => {
    setInterval(() => {
      refreshProxy().catch(() => {});
    }, 30_000).unref();
    server.listen(port, '0.0.0.0');
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
