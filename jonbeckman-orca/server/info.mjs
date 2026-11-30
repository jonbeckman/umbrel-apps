// Tile page. Orca itself has no web UI. This listens on the Umbrel
// network only; compose does not publish this port on the host.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';

const port = Number(process.argv[2] || process.env.PORT || 3505);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  process.stderr.write('info port is invalid\n');
  process.exit(1);
}
const html = readFileSync(new URL('./info.html', import.meta.url), 'utf8');

const server = createServer((req, res) => {
  const path = (req.url || '/').split('?')[0];
  if (path === '/healthz') {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('ok\n');
    return;
  }
  if (path !== '/' && path !== '/index.html') {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found\n');
    return;
  }
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    'x-content-type-options': 'nosniff',
  });
  res.end(html);
});

server.listen(port, '0.0.0.0');
