import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
// CI runs info.test.mjs and settings.test.mjs by name. Importing the proxy
// tests here keeps them in that run.
import './proxy.test.mjs';
import { planApp } from '../../scripts/bump-for-image-updates.mjs';
import {
  DEFAULT_BASE_HOST,
  advertisedOrigin,
  baseHostProblem,
  ipv4Problem,
  originProblem,
  pairingFromJson,
  renderPage,
  routeReserved,
  sameOriginPost,
  allowRequest,
  bridgeGatewayIps,
} from './info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const appDir = path.join(root, 'jonbeckman-t3code');
const expiresAt = '2026-12-03T20:00:00.000Z';

function pairJson(pairUrl) {
  return JSON.stringify({ pairUrl, expiresAt });
}

test('connected-network gateways stay allowed when the default route is the private network', () => {
  // eth0 is t3_private and owns the default route (172.18.0.1).
  // eth1 is umbrel_main_network, 10.21.0.0/16, with no gateway column.
  // eth2 is 10.21.1.128/25 so the first host is not "last octet = 1" of a /24.
  // lo is ignored. Addresses are little-endian, as in /proc/net/route.
  const routeText = [
    'Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT',
    'eth0\t00000000\t010012AC\t0003\t0\t0\t0\t00000000\t0\t0\t0',
    'eth0\t000012AC\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0',
    'eth1\t0000150A\t00000000\t0001\t0\t0\t0\t0000FFFF\t0\t0\t0',
    'eth2\t8001150A\t00000000\t0001\t0\t0\t0\t80FFFFFF\t0\t0\t0',
    'lo\t0000007F\t00000000\t0001\t0\t0\t0\t000000FF\t0\t0\t0',
  ].join('\n');
  const gateways = bridgeGatewayIps(routeText);
  const proxyIps = new Set();
  assert.equal(allowRequest('10.21.0.1', { gateways, proxyIps }), true);
  assert.equal(allowRequest('::ffff:10.21.0.1', { gateways, proxyIps }), true);
  assert.equal(allowRequest('172.18.0.1', { gateways, proxyIps }), true);
  assert.equal(allowRequest('10.21.1.129', { gateways, proxyIps }), true);
  assert.equal(allowRequest('127.0.0.1', { gateways, proxyIps }), true);
  assert.equal(allowRequest('::1', { gateways, proxyIps }), true);
  assert.equal(allowRequest('10.21.0.50', { gateways, proxyIps }), false);
  assert.equal(allowRequest('10.21.5.1', { gateways, proxyIps }), false);
  assert.equal(allowRequest('10.21.1.1', { gateways, proxyIps }), false);
  assert.equal(allowRequest('8.8.8.8', { gateways, proxyIps }), false);
  assert.equal(allowRequest('203.0.113.10', { gateways, proxyIps }), false);
});

test('T3_ADDRESS stays a specific IPv4 and rejects wildcards', () => {
  assert.equal(ipv4Problem('100.114.244.65'), '');
  assert.equal(ipv4Problem('0.0.0.0'), 'wildcard');
  assert.equal(ipv4Problem('::'), 'wildcard');
  assert.equal(ipv4Problem('*'), 'wildcard');
  assert.equal(ipv4Problem('umbrel.skate-pence.ts.net'), 'not-ipv4');
  assert.equal(ipv4Problem(''), 'not-ipv4');
});

test('T3_BASE_HOST accepts a DNS hostname or IPv6 and rejects URLs and IPv4', () => {
  assert.equal(DEFAULT_BASE_HOST, 'umbrel.skate-pence.ts.net');
  assert.equal(baseHostProblem('umbrel.skate-pence.ts.net'), '');
  assert.equal(baseHostProblem('Umbrel.Skate-Pence.ts.net'), '');
  assert.equal(baseHostProblem('a.ts.net'), '');
  assert.equal(baseHostProblem('fd7a:115c:a1e0::1'), '');
  assert.equal(baseHostProblem('[fd7a:115c:a1e0::1]'), '');
  assert.equal(baseHostProblem('FD7A:115C:A1E0::AB'), '');

  assert.equal(baseHostProblem('100.114.244.65'), 'ipv4');
  assert.equal(baseHostProblem('0.0.0.0'), 'ipv4');
  assert.equal(baseHostProblem('010.0.0.1'), 'ipv4');
  assert.equal(baseHostProblem('::ffff:100.114.244.65'), 'ipv4');
  assert.equal(baseHostProblem('::ffff:6472:f441'), 'ipv4');

  assert.equal(baseHostProblem(''), 'empty');
  assert.equal(baseHostProblem('umbrel.skate-pence.ts.net '), 'illegal-char');
  assert.equal(baseHostProblem('umbrel.skate-pence.ts.net\n'), 'illegal-char');
  assert.equal(baseHostProblem('umbrel\u0000.skate-pence.ts.net'), 'illegal-char');
  assert.equal(baseHostProblem('fe80::1%eth0'), 'illegal-char');

  assert.equal(baseHostProblem('http://umbrel.skate-pence.ts.net'), 'url');
  assert.equal(baseHostProblem('http://umbrel.skate-pence.ts.net:3773'), 'url');
  assert.equal(baseHostProblem('umbrel.skate-pence.ts.net/pair'), 'url');
  assert.equal(baseHostProblem('user@umbrel.skate-pence.ts.net'), 'url');
  assert.equal(baseHostProblem('umbrel.skate-pence.ts.net?x=1'), 'url');

  assert.equal(baseHostProblem('umbrel.skate-pence.ts.net:3773'), 'not-host');
  assert.equal(baseHostProblem('*.ts.net'), 'not-host');
  assert.equal(baseHostProblem('::'), 'not-host');
  assert.equal(baseHostProblem('[::]'), 'not-host');
  assert.equal(baseHostProblem('[fd7a:115c:a1e0::1'), 'not-host');
});

test('advertised origin is the MagicDNS URL and brackets IPv6', () => {
  assert.equal(advertisedOrigin('umbrel.skate-pence.ts.net'), 'http://umbrel.skate-pence.ts.net:3773');
  assert.equal(advertisedOrigin('Umbrel.Skate-Pence.ts.net'), 'http://umbrel.skate-pence.ts.net:3773');
  assert.equal(advertisedOrigin('fd7a:115c:a1e0::1'), 'http://[fd7a:115c:a1e0::1]:3773');
  assert.equal(advertisedOrigin('[FD7A:115C:A1E0::1]'), 'http://[fd7a:115c:a1e0::1]:3773');
  assert.equal(advertisedOrigin('umbrel.skate-pence.ts.net', ''), 'http://umbrel.skate-pence.ts.net:3773');
  assert.equal(advertisedOrigin('umbrel.skate-pence.ts.net', '   '), 'http://umbrel.skate-pence.ts.net:3773');
});

test('T3_BASE_URL replaces the origin and an empty value does not', () => {
  const serve = 'https://umbrel.skate-pence.ts.net:8443';
  assert.equal(originProblem(serve), '');
  assert.equal(originProblem('https://umbrel.skate-pence.ts.net:8443/'), '');
  assert.equal(advertisedOrigin('ignored.example', serve), serve);
  assert.equal(advertisedOrigin('ignored.example', `${serve}/`), serve);
  assert.equal(advertisedOrigin('umbrel.skate-pence.ts.net', 'http://umbrel.skate-pence.ts.net:3773'), 'http://umbrel.skate-pence.ts.net:3773');

  assert.equal(originProblem(''), 'empty');
  assert.equal(originProblem('umbrel.skate-pence.ts.net:8443'), 'scheme');
  assert.equal(originProblem('ftp://umbrel.skate-pence.ts.net:8443'), 'scheme');
  assert.equal(originProblem('https://user:secret@umbrel.skate-pence.ts.net:8443'), 'userinfo');
  assert.equal(originProblem('https://umbrel.skate-pence.ts.net:8443/pair'), 'path');
  assert.equal(originProblem('https://umbrel.skate-pence.ts.net:8443?x=1'), 'path');
  assert.equal(originProblem('https://umbrel.skate-pence.ts.net:8443#token'), 'path');
  assert.equal(originProblem('https://umbrel.skate-pence.ts.net:8443\n'), 'illegal-char');

  const host = 'umbrel.skate-pence.ts.net';
  const issued = pairingFromJson(pairJson(`${serve}/pair#token=abcd`), host, serve);
  assert.deepEqual(issued, { url: `${serve}/pair#token=abcd`, expiresAt });
  assert.equal(pairingFromJson(pairJson('http://umbrel.skate-pence.ts.net:3773/pair#token=abcd'), host, serve), null);
  assert.equal(pairingFromJson(pairJson(`${serve}/pair#token=abcd`), host, ''), null);
  assert.equal(pairingFromJson(pairJson(`${serve}/pair#token=abcd`), host), null);

  const page = renderPage('<p>__T3_BASE_URL__</p>', {
    baseHost: host,
    bindAddress: '100.114.244.65',
    baseUrl: serve,
  });
  assert.equal(page, `<p>${serve}</p>`);
  const empty = renderPage('<p>__T3_BASE_URL__</p>', {
    baseHost: host,
    bindAddress: '100.114.244.65',
    baseUrl: '',
  });
  assert.equal(empty, '<p>http://umbrel.skate-pence.ts.net:3773</p>');
  const bad = renderPage('<p>__T3_BASE_URL__</p>', {
    baseHost: host,
    bindAddress: '100.114.244.65',
    baseUrl: 'https://user:secret@umbrel.skate-pence.ts.net/pair',
  });
  assert.match(bad, /T3_BASE_URL is not an http\(s\) origin/);
  assert.doesNotMatch(bad, /secret/);
});

test('pairingFromJson expects the MagicDNS origin and drops every other URL', () => {
  const host = 'umbrel.skate-pence.ts.net';
  const issued = pairingFromJson(
    pairJson('http://umbrel.skate-pence.ts.net:3773/pair#token=abcd'),
    host,
  );
  assert.deepEqual(issued, {
    url: 'http://umbrel.skate-pence.ts.net:3773/pair#token=abcd',
    expiresAt,
  });

  assert.equal(pairingFromJson(pairJson('http://100.114.244.65:3773/pair#token=abcd'), host), null);
  assert.equal(pairingFromJson(pairJson('http://umbrel.skate-pence.ts.net:3773/pair#token=ab'), host), null);
  assert.equal(pairingFromJson(pairJson('http://umbrel.skate-pence.ts.net:3774/pair#token=abcd'), host), null);
  assert.equal(pairingFromJson(pairJson('https://umbrel.skate-pence.ts.net:3773/pair#token=abcd'), host), null);
  assert.equal(pairingFromJson(pairJson('http://umbrel.skate-pence.ts.net:3773/other#token=abcd'), host), null);
  assert.equal(pairingFromJson(pairJson('http://umbrel.skate-pence.ts.net:3773/pair?x=1#token=abcd'), host), null);
  assert.equal(
    pairingFromJson(pairJson('http://user:secret@umbrel.skate-pence.ts.net:3773/pair#token=abcd'), host),
    null,
  );
  assert.equal(pairingFromJson('not json', host), null);
  assert.equal(pairingFromJson(pairJson('http://umbrel.skate-pence.ts.net:3773/pair#token=abcd'), '100.114.244.65'), null);

  const v6 = pairingFromJson(pairJson('http://[fd7a:115c:a1e0::1]:3773/pair#token=abcd'), 'fd7a:115c:a1e0::1');
  assert.equal(v6.url, 'http://[fd7a:115c:a1e0::1]:3773/pair#token=abcd');
});

test('the tile shows the advertised URL and the bind address, not a token', () => {
  const page = renderPage(
    '<p>__T3_BASE_URL__</p><p>__T3_BIND__</p>',
    { baseHost: 'umbrel.skate-pence.ts.net', bindAddress: '100.114.244.65' },
  );
  assert.equal(page, '<p>http://umbrel.skate-pence.ts.net:3773</p><p>100.114.244.65</p>');

  const html = readFileSync(new URL('./info.html', import.meta.url), 'utf8');
  const rendered = renderPage(html, {
    baseHost: DEFAULT_BASE_HOST,
    bindAddress: '100.114.244.65',
  });
  assert.match(rendered, /http:\/\/umbrel\.skate-pence\.ts\.net:3773/);
  assert.match(rendered, /100\.114\.244\.65/);
  assert.doesNotMatch(rendered, /__T3_/);
  assert.doesNotMatch(rendered, /#token=/);

  const rejected = renderPage(html, { baseHost: 'http://evil.example', bindAddress: '0.0.0.0' });
  assert.match(rejected, /T3_BASE_HOST is not a DNS hostname or an IPv6 address/);
  assert.match(rejected, /T3_ADDRESS is not a specific IPv4 address/);
  assert.doesNotMatch(rejected, /evil\.example/);
});

test('success logs the expiry only', () => {
  const src = readFileSync(new URL('./info.mjs', import.meta.url), 'utf8');
  assert.match(src, /log\('info', 'issued a pairing link', \{ expiresAt: issued\.expiresAt \}\)/);
  assert.match(src, /log\('error', 'pairing create failed', \{ exit: code \?\? 1, stderrBytes: Buffer\.byteLength\(stderr\) \}\)/);
  assert.doesNotMatch(src, /log\([^\n]*issued\.url/);
  assert.doesNotMatch(src, /log\([^\n]*(stdout|pairUrl|token)/);
  assert.match(src, /'--base-url',\s*\n\s*origin/);
});

test('compose binds 3773 to T3_ADDRESS, advertises T3_BASE_HOST, and the pin flow still bumps', () => {
  const compose = readFileSync(path.join(appDir, 'docker-compose.yml'), 'utf8');
  const manifest = readFileSync(path.join(appDir, 'umbrel-app.yml'), 'utf8');
  const exportsSh = readFileSync(path.join(appDir, 'exports.sh'), 'utf8');
  const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
  const version = manifest.match(/^version:\s*"(\d+\.\d+\.\d+)"/m)[1];
  const [major, minor, patch] = version.split('.').map(Number);
  const nextVersion = `${major}.${minor}.${patch + 1}`;
  assert.match(exportsSh, /export T3_ADDRESS="\$\{T3_ADDRESS:-100\.114\.244\.65\}"/);
  assert.match(exportsSh, /export T3_BASE_HOST="\$\{T3_BASE_HOST:-umbrel\.skate-pence\.ts\.net\}"/);
  assert.match(exportsSh, /export T3_BASE_URL="\$\{T3_BASE_URL:-https:\/\/umbrel\.skate-pence\.ts\.net:8443\}"/);
  assert.match(compose, /T3_BASE_HOST: \$\{T3_BASE_HOST:-umbrel\.skate-pence\.ts\.net\}/);
  assert.match(compose, /T3_BASE_URL: \$\{T3_BASE_URL:-https:\/\/umbrel\.skate-pence\.ts\.net:8443\}/);
  assert.match(compose, /hostname: umbrel/);
  assert.match(compose, /T3CODE_ENVIRONMENT_LABEL: umbrel/);
  assert.match(compose, /mayflower\.skate-pence\.ts\.net:\$\{MAYFLOWER_TS_IP:-100\.103\.226\.18\}/);
  assert.match(compose, /umbrel\.skate-pence\.ts\.net:\$\{T3_ADDRESS:-100\.114\.244\.65\}/);
  assert.match(compose, /"\$\{T3_ADDRESS:-100\.114\.244\.65\}:3773:3773"/);
  assert.doesNotMatch(compose, /0\.0\.0\.0:3773/);
  assert.match(readme, new RegExp(`\\| T3 Code \\| \`jonbeckman-t3code\` \\| ${version.replaceAll('.', '\\.')} \\|`));

  // Master carries the digest. A PR carries the bare tag. Both must name this version twice.
  const ref = `ghcr.io/jonbeckman/t3code:${version}`;
  const pin = new RegExp(`${ref.replaceAll('/', '\\/')}(?:@sha256:[a-f0-9]{64})?(?=\\s*$)`, 'gm');
  assert.equal(compose.match(pin)?.length, 2);
  const bare = compose.replace(/(ghcr\.io\/jonbeckman\/t3code:\d+\.\d+\.\d+)@sha256:[a-f0-9]{64}/g, '$1');

  const digest = `sha256:${'a'.repeat(64)}`;
  const pinned = bare.replaceAll(ref, `${ref}@${digest}`);
  const planned = planApp({
    appId: 'jonbeckman-t3code',
    baseCompose: bare,
    baseVersion: version,
    headCompose: pinned,
    headManifest: manifest,
    readme,
  });
  assert.equal(planned.changed, true);
  assert.equal(planned.version, nextVersion);
  assert.equal(pinned.match(new RegExp(`${ref.replaceAll('/', '\\/')}@${digest}`, 'g'))?.length, 2);
  assert.match(planned.compose, new RegExp(`ghcr\\.io/jonbeckman/t3code:${nextVersion.replaceAll('.', '\\.')}@${digest}`));
  assert.match(planned.readme, new RegExp(`\\| T3 Code \\| \`jonbeckman-t3code\` \\| ${nextVersion.replaceAll('.', '\\.')} \\|`));
});

test('compose: info reaches the server privately and nothing new is published', () => {
  const compose = readFileSync(path.join(appDir, 'docker-compose.yml'), 'utf8');
  const manifest = readFileSync(path.join(appDir, 'umbrel-app.yml'), 'utf8');
  const dockerfile = readFileSync(path.join(appDir, 'server', 'Dockerfile'), 'utf8');
  const infoBlock = compose.slice(compose.indexOf('\n  info:'), compose.indexOf('\n  server:'));
  const serverBlock = compose.slice(compose.indexOf('\n  server:'));
  assert.match(infoBlock, /networks:\n\s+default:\n\s+gw_priority: 1\n\s+t3_private: \{\}/);
  assert.match(infoBlock, /_umbrel\/healthz/);
  assert.doesNotMatch(infoBlock, /^\s+ports:/m);
  assert.match(serverBlock, /networks:\s*\n\s*- t3_private/);
  assert.doesNotMatch(serverBlock, /- default/);
  assert.equal(compose.match(/^\s+ports:/gm)?.length, 1);
  assert.match(compose, /APP_HOST: jonbeckman-t3code_info_1/);
  assert.match(compose, /APP_PORT: "3506"/);
  assert.match(compose, /PROXY_AUTH_ADD: "true"/);
  assert.match(manifest, /^port: 3506$/m);
  assert.match(dockerfile, /COPY serve\.mjs info\.mjs proxy\.mjs /);
  assert.match(dockerfile, /\/opt\/jonbeckman-t3code\/proxy\.mjs/);
});

test('every file the Dockerfile copies is allowed through .dockerignore', () => {
  const dockerfile = readFileSync(path.join(appDir, 'server', 'Dockerfile'), 'utf8');
  const ignore = readFileSync(path.join(appDir, 'server', '.dockerignore'), 'utf8').split('\n');
  const copied = [...dockerfile.matchAll(/^COPY (?!--from)(.+) \/(?:opt\/jonbeckman-t3code\/|usr\/local\/bin\/[^ ]+)$/gm)]
    .flatMap((match) => match[1].split(' '));
  assert.ok(copied.includes('proxy.mjs') && copied.includes('entrypoint.sh'));
  for (const file of copied) assert.ok(ignore.includes(`!${file}`), `${file} is missing from .dockerignore`);
});

test('sameOriginPost refuses a cross-site Origin and allows none or a matching one', () => {
  assert.equal(sameOriginPost({ host: 'umbrel.local:3506' }), true);
  assert.equal(sameOriginPost({ host: 'umbrel.local:3506', origin: 'http://umbrel.local:3506' }), true);
  assert.equal(sameOriginPost({ host: 'umbrel.local:3506', origin: 'http://evil.example' }), false);
  assert.equal(sameOriginPost({ host: 'umbrel.local:3506', origin: 'null' }), false);
  assert.equal(
    sameOriginPost({ host: 'umbrel.local:3506', origin: 'http://evil.example', 'sec-fetch-site': 'same-origin' }),
    true,
  );
});

test('only the reserved routes are handled here', () => {
  assert.equal(typeof routeReserved('GET', '/_umbrel/healthz'), 'function');
  assert.equal(typeof routeReserved('GET', '/_umbrel/pair'), 'function');
  assert.equal(typeof routeReserved('GET', '/_umbrel/page.js'), 'function');
  assert.equal(typeof routeReserved('POST', '/_umbrel/api/pair'), 'function');
  assert.equal(routeReserved('GET', '/_umbrel/api/pair'), null);
  assert.equal(routeReserved('GET', '/_umbrel/other'), null);
  assert.equal(routeReserved('GET', '/pair'), null);
  assert.equal(routeReserved('POST', '/api/pair'), null);
});

test('the tile receives the pairing link and the process log does not', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 't3-info-'));
  const bin = path.join(dir, 'bin');
  mkdirSync(bin);
  const token = 'sekret12';
  writeFileSync(
    path.join(bin, 't3'),
    `#!/bin/sh\nprintf '%s\\n' '{"pairUrl":"http://umbrel.skate-pence.ts.net:3773/pair#token=${token}","expiresAt":"2026-12-03T20:00:00.000Z"}'\n`,
  );
  chmodSync(path.join(bin, 't3'), 0o755);
  const port = 38173;
  const child = spawn(process.execPath, [fileURLToPath(new URL('./info.mjs', import.meta.url)), String(port)], {
    env: {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      T3_ADDRESS: '100.114.244.65',
      T3_BASE_HOST: 'umbrel.skate-pence.ts.net',
      APP_PROXY_HOST: '',
    },
  });
  let logs = '';
  child.stdout.on('data', (chunk) => {
    logs += chunk;
  });
  child.stderr.on('data', (chunk) => {
    logs += chunk;
  });
  try {
    let health = 0;
    for (let i = 0; i < 50 && health !== 200; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      try {
        health = (await fetch(`http://127.0.0.1:${port}/_umbrel/healthz`)).status;
      } catch {
        health = 0;
      }
    }
    assert.equal(health, 200);
    const page = await fetch(`http://127.0.0.1:${port}/_umbrel/pair`);
    const html = await page.text();
    assert.match(html, /http:\/\/umbrel\.skate-pence\.ts\.net:3773/);
    assert.match(html, /100\.114\.244\.65/);
    assert.doesNotMatch(html, new RegExp(token));

    const res = await fetch(`http://127.0.0.1:${port}/_umbrel/api/pair`, { method: 'POST' });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.url, `http://umbrel.skate-pence.ts.net:3773/pair#token=${token}`);
    assert.match(logs, /issued a pairing link/);
    assert.doesNotMatch(logs, new RegExp(token));
    assert.doesNotMatch(logs, /pair#token/);
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) resolve();
      else child.once('exit', resolve);
    });
  }
});

test('a bad advertised host is refused without echoing it', async () => {
  const port = 38174;
  const child = spawn(process.execPath, [fileURLToPath(new URL('./info.mjs', import.meta.url)), String(port)], {
    env: {
      ...process.env,
      T3_ADDRESS: '100.114.244.65',
      T3_BASE_HOST: 'http://evil.example/sekret99',
      APP_PROXY_HOST: '',
    },
  });
  try {
    let health = 0;
    for (let i = 0; i < 50 && health !== 200; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      try {
        health = (await fetch(`http://127.0.0.1:${port}/_umbrel/healthz`)).status;
      } catch {
        health = 0;
      }
    }
    assert.equal(health, 200);
    const res = await fetch(`http://127.0.0.1:${port}/_umbrel/api/pair`, { method: 'POST' });
    const text = await res.text();
    assert.equal(res.status, 500);
    assert.match(text, /T3_BASE_HOST must be a DNS hostname or an IPv6 address/);
    assert.doesNotMatch(text, /sekret99/);
    assert.doesNotMatch(text, /evil\.example/);
  } finally {
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) resolve();
      else child.once('exit', resolve);
    });
  }
});
