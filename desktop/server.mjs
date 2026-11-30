import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { once } from 'node:events';

export const PORT = 47831;
export const ORIGIN = `http://127.0.0.1:${PORT}`;
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
  '.csv': 'text/csv', '.ico': 'image/x-icon', '.md': 'text/markdown; charset=utf-8',
};

/**
 * The one place sample-site downloads may come from: the lab's public release
 * (spline-only daily EVI and annual phenometrics). The dev server imports
 * this too, and scripts/publish-samples.mjs refuses to publish anywhere else.
 */
export const SAMPLE_RELEASE = 'https://github.com/McNicol-Lab/wetlsp-sample-data/releases/download/v3/';
const SAMPLE_ASSET = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * GitHub release files carry no CORS headers, so the page cannot fetch them
 * itself. This streams one named asset of the fixed sample release through
 * to the page, which writes it straight into offline storage. Nothing is
 * stored here, and no other host or path can be reached.
 *
 * Speed: Node's built-in fetch read these files at about 1 MB/s on a line
 * where curl reached 10-13 MB/s. node:https gets several times that on one
 * connection, and a few parallel byte ranges written back in order reach the
 * line's speed. Memory stays bounded: at most PARALLEL segments are held.
 */
const SEGMENT = 8 * 1024 * 1024;
const PARALLEL = 4;

/** GET or HEAD `url`, following redirects; resolves with the final response. */
function request(url, { headers = {}, signal, method = 'GET' } = {}, hops = 5) {
  return new Promise((resolvePromise, reject) => {
    const mod = url.startsWith('https:') ? https : http;
    const req = mod.request(url, { method, headers, signal }, (res) => {
      const location = res.headers.location;
      if (res.statusCode >= 300 && res.statusCode < 400 && location && hops > 0) {
        res.resume();
        resolvePromise(request(new URL(location, url).href, { headers, signal, method }, hops - 1));
      } else {
        res.finalUrl = url;
        resolvePromise(res);
      }
    });
    req.on('error', reject);
    req.end();
  });
}

/** Write a chunk, waiting while the client's socket buffer is full. */
async function send(res, chunk, signal) {
  if (!res.write(chunk)) await once(res, 'drain', { signal });
}

/**
 * GitHub's redirect target is a signed URL that expires after about an hour.
 * A slow line can outlive it mid-file, so a refused range re-resolves the
 * redirect once and carries on instead of failing the whole download.
 */
async function readRange(src, start, end, signal) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await request(src.url, { headers: { Range: `bytes=${start}-${end}` }, signal });
      if (r.statusCode === 401 || r.statusCode === 403) {
        r.resume();
        await src.refresh();
        throw new Error(`HTTP ${r.statusCode}`);
      }
      if (r.statusCode !== 206) {
        r.resume();
        throw new Error(`HTTP ${r.statusCode}`);
      }
      const buf = await collect(r);
      if (buf.length !== end - start + 1) throw new Error('short range');
      return buf;
    } catch (err) {
      if (signal.aborted || attempt >= 2) throw err;
    }
  }
}

async function collect(stream) {
  const parts = [];
  for await (const c of stream) parts.push(c);
  return Buffer.concat(parts);
}

/**
 * Write `total` bytes to `res` in order: segment 0 from the response already
 * open, the rest as parallel ranges.
 */
async function sendRanges(src, total, res, signal, head) {
  const count = Math.ceil(total / SEGMENT);
  const inFlight = new Map([[0, head]]);
  let next = 1;
  const fill = () => {
    while (next < count && inFlight.size < PARALLEL) {
      const start = next * SEGMENT;
      const p = readRange(src, start, Math.min(total, start + SEGMENT) - 1, signal);
      p.catch(() => {}); // awaited in order below; avoid unhandled rejections meanwhile
      inFlight.set(next++, p);
    }
  };
  for (let i = 0; i < count; i++) {
    fill();
    const buf = await inFlight.get(i);
    inFlight.delete(i);
    fill();
    await send(res, buf, signal);
  }
}

export async function proxySample(asset, req, res, releaseBase = SAMPLE_RELEASE) {
  if (!SAMPLE_ASSET.test(asset)) { res.writeHead(403).end(); return; }
  const abort = new AbortController();
  res.on('close', () => abort.abort());
  const { signal } = abort;
  let first;
  try {
    // The first segment's request also resolves the redirect and the size;
    // a file smaller than one segment arrives whole in this one request.
    first = await request(releaseBase + asset, { headers: { Range: `bytes=0-${SEGMENT - 1}` }, signal });
  } catch {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' }).end('offline');
    return;
  }
  const status = first.statusCode;
  if (status !== 200 && status !== 206) {
    first.resume();
    res.writeHead(status === 404 ? 404 : 502).end(); return;
  }
  const total = status === 206
    ? Number(/\/(\d+)$/.exec(first.headers['content-range'] ?? '')?.[1])
    : Number(first.headers['content-length']);
  const headers = { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if (Number.isFinite(total)) headers['Content-Length'] = total;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') { first.destroy(); res.end(); abort.abort(); return; }
  try {
    if (status === 200) {
      // The host ignored Range: this response is already the whole file.
      for await (const c of first) await send(res, c, signal);
    } else if (total <= SEGMENT) {
      for await (const c of first) await send(res, c, signal);
    } else {
      if (!Number.isFinite(total)) throw new Error('unknown size');
      const head = collect(first);
      head.catch(() => {});
      // One refresh in flight at a time, shared by every range that needs it.
      let refreshing = null;
      const src = {
        url: first.finalUrl,
        refresh: () =>
          (refreshing ??= request(releaseBase + asset, { method: 'HEAD', signal })
            .then((r) => { r.resume(); if (r.statusCode < 400) src.url = r.finalUrl; })
            .finally(() => { refreshing = null; })),
      };
      await sendRanges(src, total, res, signal, head);
    }
    res.end();
  } catch {
    res.destroy();
  }
}

// Only the bundled web files are exposed, on loopback, plus read-only
// downloads of the fixed sample release under /remote-samples/. No filesystem
// API or writable endpoint. A fixed origin preserves IndexedDB / OPFS across
// releases.
export async function startServer(root, port = PORT, { releaseBase = SAMPLE_RELEASE } = {}) {
  root = resolve(root);
  const server = createServer(async (req, res) => {
    if (req.headers.host !== `127.0.0.1:${server.address().port}`) {
      res.writeHead(403).end(); return;
    }
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
    try {
      const pathname = decodeURIComponent(new URL(req.url, ORIGIN).pathname);
      if (pathname.startsWith('/remote-samples/')) {
        await proxySample(pathname.slice('/remote-samples/'.length), req, res, releaseBase);
        return;
      }
      const path = resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`);
      if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
      const info = await stat(path);
      if (!info.isFile()) { res.writeHead(404).end(); return; }
      res.writeHead(200, {
        'Content-Type': mime[extname(path)] ?? 'application/octet-stream',
        'Content-Length': info.size,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "frame-ancestors 'none'",
      });
      if (req.method === 'HEAD') res.end();
      else createReadStream(path).on('error', () => res.destroy()).pipe(res);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return server;
}
