'use strict';
/**
 * Tiny local dev server (no dependencies).
 * Serves /public and runs the /api functions the same way Vercel does.
 *   npm run dev   ->   http://localhost:3000
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

// Minimal .env loader so you don't need extra tooling.
(function loadEnv() {
  const file = path.join(__dirname, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    let value = m[2];
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    if (!(m[1] in process.env)) process.env[m[1]] = value;
  }
})();

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const API_DIR = path.join(__dirname, 'api');
const MAX_BODY = 8 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('Body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function shim(res) {
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (obj) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(obj));
    return res;
  };
  res.send = (body) => {
    if (Buffer.isBuffer(body) || typeof body === 'string') res.end(body);
    else res.json(body);
    return res;
  };
}

async function handleApi(req, res, pathname) {
  const name = pathname.slice('/api/'.length).replace(/\/$/, '');
  const file = path.join(API_DIR, `${name}.js`);
  if (!/^[a-z0-9-]+$/.test(name) || !fs.existsSync(file)) {
    shim(res);
    return res.status(404).json({ ok: false, error: 'Unknown API route.' });
  }

  // Reload API code on every request so edits show up without restarting.
  for (const key of Object.keys(require.cache)) {
    if (key.startsWith(API_DIR)) delete require.cache[key];
  }

  shim(res);
  try {
    const raw = await readBody(req);
    req.body = {};
    if (raw && /json/.test(req.headers['content-type'] || '')) {
      try {
        req.body = JSON.parse(raw);
      } catch (_) {
        return res.status(400).json({ ok: false, error: 'Invalid JSON.' });
      }
    }
    await require(file)(req, res);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.status(err.status || 500).json({ ok: false, error: err.message });
  }
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) {
    res.statusCode = 403;
    return res.end('Forbidden');
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.statusCode = 404;
      return res.end('Not found');
    }
    res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.end(data);
  });
}

http
  .createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname.startsWith('/api/')) return void handleApi(req, res, pathname);
    serveStatic(req, res, pathname);
  })
  .listen(PORT, () => {
    const keys = ['REMOVE_BG_API_KEY', 'STABILITY_API_KEY', 'ANTHROPIC_API_KEY'];
    console.log(`\n  MindHerbs AI Studio running at http://localhost:${PORT}\n`);
    for (const k of keys) console.log(`  ${process.env[k] ? 'ready ' : 'no key'}  ${k}`);
    console.log('');
  });
