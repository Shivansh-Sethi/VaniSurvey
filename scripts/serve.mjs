
import { createServer as createHttpServer, request as httpRequest } from 'node:http';
import { createServer as createHttpsServer, request as httpsRequest } from 'node:https';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const CERT_DIR = join(ROOT, '.cert');
const PUBLIC_PATHS = ['index.html', 'sw.js', 'styles', 'src'];
// Sarvam extraction service (backend/); /api/* and /health are proxied to it so the browser stays same-origin.
const BACKEND_URL = process.env.BACKEND_URL || 'http://127.0.0.1:8000';
const PROXY_MAX_BODY = 64 * 1024;
const PROXY_TIMEOUT_MS = 60000;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

function parseArgs(args) {
  const out = { port: Number(process.env.PORT) || 8080, host: process.env.HOST || '0.0.0.0', https: false };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--port') out.port = Number(args[++i]);
    else if (args[i] === '--host') out.host = args[++i];
    else if (args[i] === '--https') out.https = true;
  }
  if (!Number.isInteger(out.port) || out.port < 1 || out.port > 65535) throw new Error(`Invalid --port ${args.port}`);
  return out;
}

function lanAddress() {
  for (const list of Object.values(networkInterfaces())) {
    for (const item of list || []) if (item.family === 'IPv4' && !item.internal) return item.address;
  }
  return '127.0.0.1';
}

function ensureCertificate(ip) {
  const key = join(CERT_DIR, 'key.pem');
  const cert = join(CERT_DIR, 'cert.pem');
  if (!existsSync(key) || !existsSync(cert)) {
    mkdirSync(CERT_DIR, { recursive: true, mode: 0o700 });
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '30', '-keyout', key, '-out', cert,
      '-subj', '/CN=vanisurvey.local', '-addext', `subjectAltName=IP:${ip},IP:127.0.0.1,DNS:localhost`,
    ], { stdio: 'ignore' });
  }
  return { key: readFileSync(key), cert: readFileSync(cert) };
}

/** Resolves a URL path to a file inside ROOT, rejecting traversal and non-public paths. */
export function resolvePublicFile(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split('?')[0]);
  } catch {
    return null;
  }
  const rel = normalize(decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, ''));
  const full = resolve(ROOT, rel);
  if (!full.startsWith(ROOT + sep)) return null;
  const top = rel.split(sep)[0];
  return PUBLIC_PATHS.includes(top) ? full : null;
}

/** True for paths forwarded to the Sarvam backend rather than served from disk. */
export function isBackendPath(urlPath) {
  const path = (urlPath || '/').split('?')[0];
  return path === '/health' || path.startsWith('/api/');
}

/** Forwards a request to BACKEND_URL with a body cap and timeout; answers 502 JSON when the backend is down. */
function proxyToBackend(req, res) {
  const fail = (status, detail) => {
    if (res.headersSent) return res.destroy();
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS });
    res.end(JSON.stringify({ detail }));
  };
  if (!['GET', 'POST'].includes(req.method)) return fail(405, 'Method Not Allowed');
  const declared = Number(req.headers['content-length'] || 0);
  if (declared > PROXY_MAX_BODY) return fail(413, 'Request too large');

  const target = new URL(req.url, BACKEND_URL);
  const upstream = (target.protocol === 'https:' ? httpsRequest : httpRequest)(target, {
    method: req.method,
    headers: { 'content-type': req.headers['content-type'] || 'application/json', accept: 'application/json' },
    timeout: PROXY_TIMEOUT_MS,
  }, (up) => {
    res.writeHead(up.statusCode || 502, {
      'Content-Type': up.headers['content-type'] || 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS,
    });
    up.pipe(res);
  });
  upstream.on('timeout', () => upstream.destroy(new Error('backend timeout')));
  upstream.on('error', (err) => {
    console.error(JSON.stringify({ level: 'error', event: 'serve.proxy_failed', path: req.url, error: err.message }));
    fail(502, 'Extraction service unavailable');
  });

  let size = 0;
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > PROXY_MAX_BODY) {
      upstream.destroy();
      req.destroy();
      return;
    }
    upstream.write(chunk);
  });
  req.on('end', () => upstream.end());
}

async function handleRequest(req, res) {
  const send = (status, body, type = 'text/plain; charset=utf-8') => {
    res.writeHead(status, { 'Content-Type': type, ...SECURITY_HEADERS });
    res.end(body);
  };
  if (isBackendPath(req.url)) return proxyToBackend(req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'Method Not Allowed');
  const file = resolvePublicFile(req.url || '/');
  if (!file) return send(404, 'Not Found');
  try {
    const info = await stat(file);
    if (!info.isFile()) return send(404, 'Not Found');
    const body = await readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS,
    });
    return res.end(req.method === 'HEAD' ? undefined : body);
  } catch (err) {
    if (err.code === 'ENOENT') return send(404, 'Not Found');
    console.error(JSON.stringify({ level: 'error', event: 'serve.read_failed', path: req.url, error: err.message }));
    return send(500, 'Internal Server Error');
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const ip = lanAddress();
  const server = args.https ? createHttpsServer(ensureCertificate(ip), handleRequest) : createHttpServer(handleRequest);
  server.on('error', (err) => {
    console.error(JSON.stringify({ level: 'error', event: 'serve.listen_failed', error: err.message }));
    process.exit(1);
  });
  server.listen(args.port, args.host, () => {
    const scheme = args.https ? 'https' : 'http';
    console.log(`VaniSurvey web: ${scheme}://localhost:${args.port}`);
    if (args.https) console.log(`Phone (same Wi-Fi): https://${ip}:${args.port} (accept the certificate warning once)`);
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
