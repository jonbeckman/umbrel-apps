// Smoke test of the tile proxy against a real `t3` binary. No Docker needed.
//
//   node jonbeckman-t3code/server/smoke-t3.mjs /path/to/t3
//
// The binary is the linux-x64 t3 from the release archive that the
// Dockerfile unpacks (t3-0.1.13-linux-x64.tar.gz). The script starts
// `t3 serve` and info.mjs on loopback, with a temporary base dir, then
// checks through the tile port:
//   - / and /pair answer with T3's HTML, and an unpaired browser gets the pairing pill
//   - /_umbrel/healthz and /_umbrel/pair answer from info.mjs
//   - POST /_umbrel/api/pair mints a link, and a cross-site Origin is refused
//   - the one-time token signs a browser in through the proxy (session cookie)
//   - the /ws upgrade is refused without that cookie, refused with a foreign
//     Origin, and accepted with the cookie and a same-host Origin
// Tokens stay in memory. Nothing secret is printed.
import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const t3Bin = path.resolve(process.argv[2] || '');
if (!process.argv[2]) {
  console.error('usage: node smoke-t3.mjs /path/to/t3');
  process.exit(2);
}

const dir = mkdtempSync(path.join(tmpdir(), 't3-smoke-'));
const base = path.join(dir, 'base');
const bin = path.join(dir, 'bin');
mkdirSync(base);
mkdirSync(bin);
// info.mjs runs `t3 auth pairing create --base-dir /data ...`. Point that at the temp dir.
writeFileSync(
  path.join(bin, 't3'),
  `#!/bin/sh\nargs=""\nfor a in "$@"; do if [ "$a" = "/data" ]; then a="${base}"; fi; args="$args '$a'"; done\neval exec "'${t3Bin}'" $args\n`,
);
chmodSync(path.join(bin, 't3'), 0o755);

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

const t3Port = await freePort();
const tilePort = await freePort();
const children = [];
let failed = 0;

function check(name, ok, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ` (${detail})`}`);
  if (!ok) failed += 1;
}

async function stop() {
  await Promise.all(
    children.map(
      (child) =>
        new Promise((resolve) => {
          if (child.exitCode !== null || child.signalCode !== null) return resolve();
          child.once('exit', resolve);
          child.kill('SIGTERM');
          setTimeout(() => child.kill('SIGKILL'), 3000).unref();
        }),
    ),
  );
}

async function waitFor(url, label) {
  for (let i = 0; i < 120; i += 1) {
    try {
      const res = await fetch(url);
      if (res.status === 200) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`${label} did not start`);
}

function wsUpgrade({ cookie, origin, host, ping = false }) {
  const lines = [
    'GET /ws?orchestrationProtocol=2 HTTP/1.1',
    `Host: ${host}`,
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Key: ${Buffer.from('smoke-test-key-1').toString('base64')}`,
    'Sec-WebSocket-Version: 13',
  ];
  if (origin) lines.push(`Origin: ${origin}`);
  if (cookie) lines.push(`Cookie: ${cookie}`);
  return new Promise((resolve) => {
    const socket = net.connect(tilePort, '127.0.0.1');
    let buffer = '';
    let pong = false;
    const done = () => {
      socket.destroy();
      const status = buffer.split('\r\n')[0];
      resolve(ping ? { status, pong } : status);
    };
    socket.on('connect', () => socket.write(`${lines.join('\r\n')}\r\n\r\n`));
    socket.on('data', (chunk) => {
      buffer += chunk.toString('latin1');
      if (!ping) {
        if (buffer.includes('\r\n')) done();
        return;
      }
      const head = buffer.indexOf('\r\n\r\n');
      if (head < 0) return;
      if (!buffer.startsWith('HTTP/1.1 101')) return done();
      const frames = Buffer.from(buffer.slice(head + 4), 'latin1');
      if (frames.length === 0 && !socket.pinged) {
        socket.pinged = true;
        socket.write(Buffer.from([0x89, 0x80, 1, 2, 3, 4]));
        return;
      }
      if (frames.length && frames[0] === 0x8a) {
        pong = true;
        done();
      }
    });
    socket.on('close', done);
    socket.on('error', done);
    setTimeout(done, 5000).unref();
  });
}

try {
  const t3 = spawn(t3Bin, ['serve', '--host', '0.0.0.0', '--port', String(t3Port), '--base-dir', base], {
    env: { ...process.env, HOME: dir, T3CODE_HOME: base },
    stdio: 'ignore',
  });
  children.push(t3);
  const info = spawn(
    process.execPath,
    [fileURLToPath(new URL('./info.mjs', import.meta.url)), String(tilePort)],
    {
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        T3_UPSTREAM: `127.0.0.1:${t3Port}`,
        T3_ADDRESS: '100.114.244.65',
        T3_BASE_HOST: 'umbrel.skate-pence.ts.net',
        APP_PROXY_HOST: '',
      },
      stdio: ['ignore', 'ignore', 'ignore'],
    },
  );
  children.push(info);

  const tile = `http://127.0.0.1:${tilePort}`;
  const tileHost = `127.0.0.1:${tilePort}`;
  await waitFor(`${tile}/_umbrel/healthz`, 'tile');
  await waitFor(`http://127.0.0.1:${t3Port}/`, 't3');

  const doc = { accept: 'text/html', 'sec-fetch-dest': 'document' };
  const root = await fetch(`${tile}/`, { headers: doc });
  const rootHtml = await root.text();
  check('GET / is T3 web UI through the proxy', root.status === 200 && /<div id="root"/.test(rootHtml));
  check('unpaired GET / carries the pairing pill', rootHtml.includes('href="/_umbrel/pair"'));
  const pair = await fetch(`${tile}/pair`, { headers: doc });
  check('GET /pair is T3 SPA route', pair.status === 200 && (await pair.text()).includes('<div id="root"'));
  const session = await (await fetch(`${tile}/api/auth/session`)).json();
  check('T3 auth API reachable and unauthenticated', session.authenticated === false);
  check('T3 requires one-time-token pairing (no no-auth mode)', session.auth?.bootstrapMethods?.join() === 'one-time-token');

  const pairPage = await fetch(`${tile}/_umbrel/pair`);
  check('/_umbrel/pair is the pairing page', pairPage.status === 200 && (await pairPage.text()).includes('Create pairing link'));
  check('unknown /_umbrel path is 404, not proxied', (await fetch(`${tile}/_umbrel/nope`)).status === 404);

  const cross = await fetch(`${tile}/_umbrel/api/pair`, { method: 'POST', headers: { origin: 'http://evil.example' } });
  check('cross-site POST /_umbrel/api/pair refused', cross.status === 403);

  const minted = await fetch(`${tile}/_umbrel/api/pair`, { method: 'POST', headers: { origin: tile, host: tileHost } });
  const mintedBody = await minted.json();
  const url = new URL(mintedBody.url ?? 'http://invalid/');
  const token = url.hash.replace(/^#token=/, '');
  check(
    'pairing link is minted with the Tailscale base URL',
    minted.status === 200 && url.origin === 'http://umbrel.skate-pence.ts.net:3773' && url.pathname === '/pair' && token.length >= 8,
  );

  const unpairedWs = await wsUpgrade({ origin: tile, host: tileHost });
  check('/ws without a session is refused (401/403)', /^HTTP\/1\.1 40[13] /.test(unpairedWs), unpairedWs);

  const exchange = await fetch(`${tile}/api/auth/browser-session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: tile },
    body: JSON.stringify({ credential: token }),
  });
  const setCookie = exchange.headers.getSetCookie().find((c) => c.startsWith('t3_session')) ?? '';
  check('one-time token signs in through the proxy', exchange.status === 200 && setCookie.length > 0, String(exchange.status));
  check('session cookie is HttpOnly, SameSite=Lax, not Secure over http', /HttpOnly/i.test(setCookie) && /SameSite=Lax/i.test(setCookie) && !/Secure/i.test(setCookie));
  const cookie = setCookie.split(';')[0];

  const reuse = await fetch(`${tile}/api/auth/browser-session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: tile },
    body: JSON.stringify({ credential: token }),
  });
  check('the token is one-time', reuse.status >= 400, String(reuse.status));

  const authed = await (await fetch(`${tile}/api/auth/session`, { headers: { cookie } })).json();
  check('cookie authenticates API calls through the proxy', authed.authenticated === true);

  const pairedHtml = await (await fetch(`${tile}/`, { headers: { ...doc, cookie } })).text();
  check('paired GET / is T3 untouched', !pairedHtml.includes('/_umbrel/pair'));

  const good = await wsUpgrade({ cookie, origin: tile, host: tileHost, ping: true });
  check('/ws upgrade with cookie and same-host Origin is accepted (101)', good.status.includes(' 101 '), good.status);
  check('frames flow both ways over the proxied socket (ping gets a pong)', good.pong);
  const foreign = await wsUpgrade({ cookie, origin: 'http://evil.example', host: tileHost });
  check('/ws upgrade with a foreign Origin is refused by T3 (401/403)', /^HTTP\/1\.1 40[13] /.test(foreign), foreign);
  const noCookie = await wsUpgrade({ origin: tile, host: tileHost });
  check('/ws upgrade without the cookie is still refused (401/403)', /^HTTP\/1\.1 40[13] /.test(noCookie), noCookie);
} catch (error) {
  console.error(`smoke error: ${error.message}`);
  failed += 1;
} finally {
  await stop();
}
console.log(failed === 0 ? 'smoke passed' : `smoke FAILED (${failed})`);
process.exit(failed === 0 ? 0 : 1);
