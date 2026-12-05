import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import { test } from 'node:test';
import {
  PAIR_LINK_HTML,
  createProxy,
  injectPairLink,
  isReservedPath,
  isWebSocketUpgrade,
  parseUpstream,
  wantsPairLink,
} from './proxy.mjs';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const sockets = new WeakMap();

function listen(server) {
  const open = new Set();
  sockets.set(server, open);
  server.on('connection', (socket) => {
    open.add(socket);
    socket.on('close', () => open.delete(socket));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

function close(server) {
  // Upgraded sockets are not tracked by closeAllConnections.
  for (const socket of sockets.get(server) ?? []) socket.destroy();
  return new Promise((resolve) => server.close(resolve));
}

// Stands in for T3: records the requests it gets, serves a small SPA, and
// completes a WebSocket handshake, then echoes whatever bytes arrive.
async function fakeT3() {
  const seen = { http: [], upgrade: [] };
  const server = http.createServer((req, res) => {
    seen.http.push({ method: req.method, url: req.url, headers: req.headers });
    if (req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', etag: 'W/"x"' });
      res.end('<!doctype html><html><body><div id="root"></div></body></html>');
      return;
    }
    if (req.url === '/pair') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html><body>pair</body></html>');
      return;
    }
    if (req.url === '/app.js') {
      res.writeHead(200, { 'content-type': 'text/javascript', 'x-upstream': 'yes' });
      res.end('console.log(1)');
      return;
    }
    if (req.url === '/api/echo') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        res.writeHead(201, { 'set-cookie': ['a=1; HttpOnly', 'b=2'], 'content-type': 'application/json' });
        res.end(JSON.stringify({ body: Buffer.concat(chunks).toString(), host: req.headers.host }));
      });
      return;
    }
    if (req.url === '/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: one\n\n');
      setTimeout(() => res.end('data: two\n\n'), 80);
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('nope');
  });
  server.on('upgrade', (req, socket, head) => {
    seen.upgrade.push({ url: req.url, headers: req.headers });
    seen.upstreamClosed = new Promise((resolve) => socket.once('close', resolve));
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}${GUID}`).digest('base64');
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    if (head.length) socket.write(head);
    socket.on('data', (chunk) => socket.write(chunk));
    socket.on('end', () => socket.end());
    socket.on('error', () => {});
  });
  const port = await listen(server);
  return { server, port, seen };
}

async function setup({ allow, injectLink = true } = {}) {
  const t3 = await fakeT3();
  const proxy = createProxy({ upstream: `127.0.0.1:${t3.port}`, allow, injectLink, halfCloseMs: 20 });
  const edge = http.createServer((req, res) => proxy.handleRequest(req, res));
  edge.on('upgrade', (req, socket, head) => proxy.handleUpgrade(req, socket, head));
  const port = await listen(edge);
  return {
    t3,
    port,
    async stop() {
      await close(edge);
      await close(t3.server);
    },
  };
}

function rawRequest(port, text) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    const chunks = [];
    socket.on('connect', () => socket.write(text));
    socket.on('data', (chunk) => chunks.push(chunk));
    socket.on('close', () => resolve(Buffer.concat(chunks).toString('latin1')));
    socket.on('error', reject);
  });
}

function wsHandshake(port, { path = '/ws?orchestrationProtocol=2', origin, host } = {}) {
  const key = Buffer.from('0123456789abcdef').toString('base64');
  const lines = [
    `GET ${path} HTTP/1.1`,
    `Host: ${host ?? `127.0.0.1:${port}`}`,
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Key: ${key}`,
    'Sec-WebSocket-Version: 13',
  ];
  if (origin) lines.push(`Origin: ${origin}`);
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    let buffer = '';
    let opened = false;
    socket.on('connect', () => socket.write(`${lines.join('\r\n')}\r\n\r\n`));
    socket.on('data', (chunk) => {
      buffer += chunk.toString('latin1');
      if (!opened && buffer.includes('\r\n\r\n')) {
        opened = true;
        resolve({ socket, head: buffer, key });
      }
    });
    socket.on('close', () => {
      if (!opened) resolve({ socket, head: buffer, key, closed: true });
    });
    socket.on('error', reject);
  });
}

test('only /_umbrel is reserved', () => {
  assert.equal(isReservedPath('/_umbrel'), true);
  assert.equal(isReservedPath('/_umbrel/pair?x=1'), true);
  assert.equal(isReservedPath('/_umbrelx'), false);
  assert.equal(isReservedPath('/pair'), false);
  assert.equal(isReservedPath('/ws'), false);
  assert.equal(isReservedPath('/api/_umbrel/pair'), false);
});

test('T3_UPSTREAM must be host:port', () => {
  assert.deepEqual(parseUpstream(''), { host: 'jonbeckman-t3code_server_1', port: 3773 });
  assert.deepEqual(parseUpstream('server:3773'), { host: 'server', port: 3773 });
  assert.throws(() => parseUpstream('http://server:3773'));
  assert.throws(() => parseUpstream('server'));
  assert.throws(() => parseUpstream('server:0'));
  assert.throws(() => parseUpstream('server:70000'));
});

test('WebSocket upgrades are recognised by header, not path', () => {
  assert.equal(isWebSocketUpgrade({ headers: { upgrade: 'WebSocket', connection: 'keep-alive, Upgrade' } }), true);
  assert.equal(isWebSocketUpgrade({ headers: { upgrade: 'h2c', connection: 'Upgrade' } }), false);
  assert.equal(isWebSocketUpgrade({ headers: { upgrade: 'websocket' } }), false);
});

test('the pairing pill goes only to unpaired document loads', () => {
  const nav = { method: 'GET', headers: { accept: 'text/html,*/*', 'sec-fetch-dest': 'document' } };
  assert.equal(wantsPairLink(nav, true), true);
  assert.equal(wantsPairLink(nav, false), false);
  assert.equal(wantsPairLink({ ...nav, headers: { ...nav.headers, cookie: 'x=1; t3_session_abc=zzz' } }, true), false);
  assert.equal(wantsPairLink({ ...nav, method: 'POST' }, true), false);
  assert.equal(wantsPairLink({ ...nav, headers: { accept: 'application/json' } }, true), false);
  assert.equal(wantsPairLink({ ...nav, headers: { ...nav.headers, 'sec-fetch-dest': 'iframe' } }, true), false);
  assert.equal(
    injectPairLink('<html><body>x</body></html>'),
    `<html><body>x${PAIR_LINK_HTML}</body></html>`,
  );
  assert.match(PAIR_LINK_HTML, /href="\/_umbrel\/pair"/);
});

test('HTTP: pages, assets, bodies, status, and cookies pass through', async () => {
  const s = await setup();
  try {
    const asset = await fetch(`http://127.0.0.1:${s.port}/app.js`);
    assert.equal(asset.status, 200);
    assert.equal(asset.headers.get('x-upstream'), 'yes');
    assert.equal(await asset.text(), 'console.log(1)');

    const posted = await fetch(`http://127.0.0.1:${s.port}/api/echo`, { method: 'POST', body: 'hello' });
    assert.equal(posted.status, 201);
    assert.deepEqual(posted.headers.getSetCookie(), ['a=1; HttpOnly', 'b=2']);
    const json = await posted.json();
    assert.equal(json.body, 'hello');
    assert.equal(json.host, `127.0.0.1:${s.port}`);

    assert.equal((await fetch(`http://127.0.0.1:${s.port}/missing`)).status, 404);
  } finally {
    await s.stop();
  }
});

test('HTTP: Host and Origin reach T3 unchanged, and forwarding headers are filled only when absent', async () => {
  const s = await setup();
  try {
    await rawRequest(
      s.port,
      'GET /app.js HTTP/1.1\r\nHost: umbrel.local:3506\r\nOrigin: http://umbrel.local:3506\r\nX-Forwarded-Proto: https\r\nX-Forwarded-Host: umbrel.local:3506\r\nConnection: close\r\n\r\n',
    );
    await rawRequest(s.port, 'GET /app.js HTTP/1.1\r\nHost: 192.168.0.254:3506\r\nConnection: close\r\n\r\n');
    const [withGateway, bare] = s.t3.seen.http.map((entry) => entry.headers);
    assert.equal(withGateway.host, 'umbrel.local:3506');
    assert.equal(withGateway.origin, 'http://umbrel.local:3506');
    assert.equal(withGateway['x-forwarded-proto'], 'https');
    assert.equal(withGateway['x-forwarded-host'], 'umbrel.local:3506');
    assert.equal(bare.host, '192.168.0.254:3506');
    assert.equal(bare['x-forwarded-proto'], 'http');
    assert.equal(bare['x-forwarded-host'], '192.168.0.254:3506');
    assert.equal(bare['x-forwarded-for'], '127.0.0.1');
  } finally {
    await s.stop();
  }
});

test('HTTP: an unpaired browser gets the pairing pill, a paired one gets T3 untouched', async () => {
  const s = await setup();
  try {
    const headers = { accept: 'text/html', 'sec-fetch-dest': 'document' };
    const unpaired = await fetch(`http://127.0.0.1:${s.port}/`, { headers });
    const html = await unpaired.text();
    assert.match(html, /href="\/_umbrel\/pair"/);
    assert.match(html, /<div id="root"><\/div>/);
    assert.equal(unpaired.headers.get('content-length'), String(Buffer.byteLength(html)));
    assert.equal(unpaired.headers.get('etag'), null);

    const paired = await fetch(`http://127.0.0.1:${s.port}/`, { headers: { ...headers, cookie: 't3_session_ab=1' } });
    assert.doesNotMatch(await paired.text(), /_umbrel/);

    const api = await fetch(`http://127.0.0.1:${s.port}/app.js`, { headers });
    assert.equal(await api.text(), 'console.log(1)');
  } finally {
    await s.stop();
  }
});

test('HTTP: streamed responses are not buffered', async () => {
  const s = await setup();
  try {
    const res = await fetch(`http://127.0.0.1:${s.port}/stream`);
    const reader = res.body.getReader();
    const started = Date.now();
    const first = await reader.read();
    assert.match(Buffer.from(first.value).toString(), /one/);
    assert.ok(Date.now() - started < 60, 'first chunk should arrive before the stream ends');
    let rest = '';
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      rest += Buffer.from(next.value).toString();
    }
    assert.match(rest, /two/);
  } finally {
    await s.stop();
  }
});

test('HTTP: a dead upstream is a 502 retry page, not a hang or a crash', async () => {
  const t3 = await fakeT3();
  const deadPort = t3.port;
  await close(t3.server);
  const proxy = createProxy({ upstream: `127.0.0.1:${deadPort}` });
  const edge = http.createServer((req, res) => proxy.handleRequest(req, res));
  const port = await listen(edge);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(res.status, 502);
    assert.equal(res.headers.get('retry-after'), '5');
    assert.match(await res.text(), /not answering yet/);
  } finally {
    await close(edge);
  }
});

test('WebSocket: handshake and frames pass through, with Origin and Host untouched', async () => {
  const s = await setup();
  try {
    const origin = 'http://umbrel.local:3506';
    const ws = await wsHandshake(s.port, { origin, host: 'umbrel.local:3506' });
    assert.match(ws.head, /^HTTP\/1\.1 101 /);
    const accept = createHash('sha1').update(`${ws.key}${GUID}`).digest('base64');
    assert.match(ws.head, new RegExp(`Sec-WebSocket-Accept: ${accept.replaceAll('+', '\\+')}`));

    const echoed = new Promise((resolve) => ws.socket.once('data', resolve));
    ws.socket.write(Buffer.from([0x81, 0x03, 0x61, 0x62, 0x63]));
    assert.deepEqual([...(await echoed)], [0x81, 0x03, 0x61, 0x62, 0x63]);
    ws.socket.destroy();
    await Promise.race([
      s.t3.seen.upstreamClosed,
      new Promise((_, reject) => setTimeout(() => reject(new Error('upstream socket stayed open')), 2000)),
    ]);

    const seen = s.t3.seen.upgrade[0];
    assert.equal(seen.url, '/ws?orchestrationProtocol=2');
    assert.equal(seen.headers.origin, origin);
    assert.equal(seen.headers.host, 'umbrel.local:3506');
    assert.equal(seen.headers['x-forwarded-proto'], 'http');
    assert.equal(seen.headers['x-forwarded-host'], 'umbrel.local:3506');
  } finally {
    await s.stop();
  }
});

test('WebSocket: any path upgrades, a reserved path does not, and a plain GET is not an upgrade', async () => {
  const s = await setup();
  try {
    const other = await wsHandshake(s.port, { path: '/api/device/stream' });
    assert.match(other.head, /^HTTP\/1\.1 101 /);
    other.socket.destroy();

    const reserved = await wsHandshake(s.port, { path: '/_umbrel/pair' });
    assert.match(reserved.head, /^HTTP\/1\.1 404 /);
    assert.equal(s.t3.seen.upgrade.length, 1);

    const notWs = await rawRequest(
      s.port,
      'GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: h2c\r\nConnection: Upgrade\r\n\r\n',
    );
    assert.match(notWs, /^HTTP\/1\.1 404 /);
  } finally {
    await s.stop();
  }
});

test('WebSocket: a dead upstream is a 502 and the edge stays up', async () => {
  const t3 = await fakeT3();
  const deadPort = t3.port;
  await close(t3.server);
  const proxy = createProxy({ upstream: `127.0.0.1:${deadPort}` });
  const edge = http.createServer((req, res) => proxy.handleRequest(req, res));
  edge.on('upgrade', (req, socket, head) => proxy.handleUpgrade(req, socket, head));
  const port = await listen(edge);
  try {
    const ws = await wsHandshake(port);
    assert.match(ws.head, /^HTTP\/1\.1 502 /);
    const again = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(again.status, 502);
  } finally {
    await close(edge);
  }
});

test('the allow gate refuses WebSocket upgrades before anything reaches T3', async () => {
  const s = await setup({ allow: () => false });
  try {
    const ws = await wsHandshake(s.port);
    assert.match(ws.head, /^HTTP\/1\.1 403 /);
    assert.equal(s.t3.seen.upgrade.length, 0);
  } finally {
    await s.stop();
  }
});
