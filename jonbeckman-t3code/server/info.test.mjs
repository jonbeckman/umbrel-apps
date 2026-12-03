import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { planApp } from '../../scripts/bump-for-image-updates.mjs';
import {
  DEFAULT_BASE_HOST,
  advertisedOrigin,
  baseHostProblem,
  ipv4Problem,
  pairingFromJson,
  renderPage,
} from './info.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const appDir = path.join(root, 'jonbeckman-t3code');
const expiresAt = '2026-12-03T20:00:00.000Z';

function pairJson(pairUrl) {
  return JSON.stringify({ pairUrl, expiresAt });
}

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
  assert.match(src, /'--base-url',\s*\n\s*baseUrl/);
});

test('compose binds 3773 to T3_ADDRESS and advertises T3_BASE_HOST on the 0.1.2 tag', () => {
  const compose = readFileSync(path.join(appDir, 'docker-compose.yml'), 'utf8');
  const manifest = readFileSync(path.join(appDir, 'umbrel-app.yml'), 'utf8');
  const exportsSh = readFileSync(path.join(appDir, 'exports.sh'), 'utf8');
  const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.match(manifest, /^version:\s*"0\.1\.2"/m);
  assert.match(exportsSh, /export T3_ADDRESS="\$\{T3_ADDRESS:-100\.114\.244\.65\}"/);
  assert.match(exportsSh, /export T3_BASE_HOST="\$\{T3_BASE_HOST:-umbrel\.skate-pence\.ts\.net\}"/);
  assert.match(compose, /T3_BASE_HOST: \$\{T3_BASE_HOST:-umbrel\.skate-pence\.ts\.net\}/);
  assert.match(compose, /"\$\{T3_ADDRESS:-100\.114\.244\.65\}:3773:3773"/);
  assert.doesNotMatch(compose, /0\.0\.0\.0:3773/);
  assert.equal(compose.match(/image: ghcr\.io\/jonbeckman\/t3code:0\.1\.2\s*$/gm)?.length, 2);
  assert.doesNotMatch(compose, /t3code:0\.1\.1/);
  assert.doesNotMatch(compose, /t3code:0\.1\.2@sha256:/);
  assert.match(readme, /\| T3 Code \| `jonbeckman-t3code` \| 0\.1\.2 \|/);

  const version = '0.1.2';
  const ref = `ghcr.io/jonbeckman/t3code:${version}`;
  const pin = new RegExp(`${ref.replaceAll('/', '\\/')}(?:@sha256:[a-f0-9]{64})?`, 'g');
  assert.equal(compose.match(pin)?.length, 2);

  const digest = `sha256:${'a'.repeat(64)}`;
  const pinned = compose.replaceAll(ref, `${ref}@${digest}`);
  const planned = planApp({
    appId: 'jonbeckman-t3code',
    baseCompose: compose,
    baseVersion: version,
    headCompose: pinned,
    headManifest: manifest,
    readme,
  });
  assert.equal(planned.changed, true);
  assert.equal(planned.version, '0.1.3');
  assert.equal(pinned.match(new RegExp(`${ref.replaceAll('/', '\\/')}@${digest}`, 'g'))?.length, 2);
  assert.match(planned.compose, new RegExp(`ghcr\\.io/jonbeckman/t3code:0\\.1\\.3@${digest}`));
  assert.match(planned.readme, /\| T3 Code \| `jonbeckman-t3code` \| 0\.1\.3 \|/);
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
        health = (await fetch(`http://127.0.0.1:${port}/healthz`)).status;
      } catch {
        health = 0;
      }
    }
    assert.equal(health, 200);
    const page = await fetch(`http://127.0.0.1:${port}/`);
    const html = await page.text();
    assert.match(html, /http:\/\/umbrel\.skate-pence\.ts\.net:3773/);
    assert.match(html, /100\.114\.244\.65/);
    assert.doesNotMatch(html, new RegExp(token));

    const res = await fetch(`http://127.0.0.1:${port}/api/pair`, { method: 'POST' });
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
        health = (await fetch(`http://127.0.0.1:${port}/healthz`)).status;
      } catch {
        health = 0;
      }
    }
    assert.equal(health, 200);
    const res = await fetch(`http://127.0.0.1:${port}/api/pair`, { method: 'POST' });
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
