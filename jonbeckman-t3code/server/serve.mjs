// Wraps `t3 serve` and drops pairing secrets before they reach stdout.
//
// v0.1.15 `t3 serve` prints, once it is listening:
//   Connection string: http://<host>:<port>   (no token; this line is kept)
//   Token: <one-time credential>
//   Pairing URL: http://<host>:3773/pair#token=<credential>
//   App link: t3code://...
//   a QR code of that URL
// Docker json-file logs are that stdout. Those lines are discarded here.
// The setup page mints a later link with `t3 auth pairing create` and
// returns it only on the HTTP response.
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const SECRET_LINE =
  /pairing url|pair url|pairingurl|^token:|app link:|#token=|t3code:\/\/|\btoken=/i;
const QR = /[█▀▄▌▐]/;

export function secretLine(line) {
  if (SECRET_LINE.test(line)) return true;
  const trimmed = line.trim();
  if (!trimmed) return false;
  let blocks = 0;
  for (const ch of trimmed) {
    if (ch === ' ') continue;
    if (!QR.test(ch)) return false;
    blocks += 1;
  }
  return blocks >= 4;
}

function bind(stream, write) {
  let pending = '';
  stream.on('data', (chunk) => {
    pending += chunk.toString('utf8');
    const lines = pending.split('\n');
    pending = lines.pop() ?? '';
    for (const line of lines) write(line.replace(/\r$/, ''));
  });
  stream.on('end', () => {
    if (pending.length) write(pending.replace(/\r$/, ''));
  });
}

function main() {
  let suppressed = false;
  const emit = (line) => {
    if (secretLine(line)) {
      if (!suppressed) {
        process.stdout.write('suppressed pairing details\n');
        suppressed = true;
      }
      return;
    }
    process.stdout.write(`${line}\n`);
  };

  const child = spawn(
    't3',
    ['serve', '--host', '0.0.0.0', '--port', '3773', '--base-dir', '/data'],
    { stdio: ['ignore', 'pipe', 'pipe'], env: process.env },
  );
  bind(child.stdout, emit);
  bind(child.stderr, emit);

  const stop = (signal) => {
    if (!child.killed) child.kill(signal);
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
  child.on('error', () => {
    process.stderr.write('t3 serve failed to start\n');
    process.exit(1);
  });
  child.on('exit', (code, signal) => {
    if (signal) process.exit(1);
    process.exit(code ?? 1);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
