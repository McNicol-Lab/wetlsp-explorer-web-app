import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { get } from 'node:http';
import { startServer } from './server.mjs';

test('desktop file server confines requests to bundled files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wetlsp-server-'));
  await writeFile(join(root, 'index.html'), '<h1>WetLSP</h1>');
  await writeFile(join(root, 'reader.wasm'), 'wasm');
  const server = await startServer(root, 0);
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal(await (await fetch(origin)).text(), '<h1>WetLSP</h1>');
    assert.equal((await fetch(origin + '/reader.wasm')).headers.get('Content-Type'), 'application/wasm');
    assert.equal((await fetch(origin, {method: 'POST'})).status, 405);
    const wrongHostStatus = await new Promise((resolve, reject) => {
      get(origin, { headers: { Host: 'example.com' } }, response => {
        response.resume(); resolve(response.statusCode);
      }).on('error', reject);
    });
    assert.equal(wrongHostStatus, 403);
    assert.equal((await fetch(origin + '/..%2fsecret')).status, 403);
    assert.equal((await fetch(origin + '/missing.js')).status, 404);
    assert.equal((await fetch(origin, {method: 'HEAD'})).headers.get('Content-Length'), '15');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, {recursive: true, force: true});
  }
});

test('sample downloads proxy only named assets of the fixed release', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wetlsp-server-'));
  await writeFile(join(root, 'index.html'), '<h1>WetLSP</h1>');
  // A stand-in for GitHub: one redirect, then the file, like release downloads.
  const { createServer } = await import('node:http');
  const seen = [];
  const upstream = createServer((req, res) => {
    seen.push(req.url);
    if (req.url === '/rel/CA-DSM--README.md') { res.writeHead(302, { Location: '/blob/readme' }).end(); return; }
    if (req.url === '/blob/readme') { res.writeHead(200, { 'Content-Length': 5 }).end('hello'); return; }
    res.writeHead(404).end();
  });
  await new Promise(r => upstream.listen(0, '127.0.0.1', r));
  const releaseBase = `http://127.0.0.1:${upstream.address().port}/rel/`;
  const server = await startServer(root, 0, { releaseBase });
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const ok = await fetch(origin + '/remote-samples/CA-DSM--README.md');
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), 'hello');
    assert.equal((await fetch(origin + '/remote-samples/missing.parquet')).status, 404);
    assert.equal((await fetch(origin + '/remote-samples/..%2f..%2fetc%2fpasswd')).status, 403);
    assert.equal((await fetch(origin + '/remote-samples/https:%2f%2fevil.example%2fx')).status, 403);
    assert.equal((await fetch(origin + '/remote-samples/a', { method: 'POST' })).status, 405);
    assert.ok(seen.every(u => u.startsWith('/rel/') || u.startsWith('/blob/')));
  } finally {
    await new Promise(resolve => server.close(resolve));
    await new Promise(resolve => upstream.close(resolve));
    await rm(root, {recursive: true, force: true});
  }
});

test('sample downloads report offline when the release cannot be reached', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wetlsp-server-'));
  const server = await startServer(root, 0, { releaseBase: 'http://127.0.0.1:1/' });
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(origin + '/remote-samples/CA-DSM--README.md')).status, 502);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(root, {recursive: true, force: true});
  }
});

/** A stand-in release host: a redirect, then a blob that honours Range (or not). */
async function rangeHost(body, { ranges = true } = {}) {
  const { createServer } = await import('node:http');
  const seen = [];
  const host = createServer((req, res) => {
    seen.push(req.headers.range ?? 'whole');
    if (req.url === '/rel/US-Uaf--big.parquet') { res.writeHead(302, { Location: '/blob/big' }).end(); return; }
    if (req.url !== '/blob/big') { res.writeHead(404).end(); return; }
    const m = ranges && /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
    if (m) {
      const [a, b] = [Number(m[1]), Math.min(Number(m[2]), body.length - 1)];
      res.writeHead(206, { 'Content-Length': b - a + 1, 'Content-Range': `bytes ${a}-${b}/${body.length}` });
      // Later ranges answer first, so the proxy has to put them back in order.
      setTimeout(() => res.end(body.subarray(a, b + 1)), Math.max(0, 40 - a / 1e6));
      return;
    }
    res.writeHead(200, { 'Content-Length': body.length }).end(body);
  });
  await new Promise(r => host.listen(0, '127.0.0.1', r));
  return { host, seen, base: `http://127.0.0.1:${host.address().port}/rel/` };
}

test('large sample files download as parallel ranges, reassembled in order', async () => {
  const { randomBytes, createHash } = await import('node:crypto');
  const body = randomBytes(30 * 1024 * 1024 + 123);
  const root = await mkdtemp(join(tmpdir(), 'wetlsp-server-'));
  const { host, seen, base } = await rangeHost(body);
  const server = await startServer(root, 0, { releaseBase: base });
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await fetch(origin + '/remote-samples/US-Uaf--big.parquet');
    assert.equal(res.status, 200);
    assert.equal(Number(res.headers.get('content-length')), body.length);
    const got = Buffer.from(await res.arrayBuffer());
    assert.equal(createHash('sha256').update(got).digest('hex'), createHash('sha256').update(body).digest('hex'));
    assert.ok(seen.filter(r => r !== 'whole').length >= 4, 'fetched in several ranges');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await new Promise(resolve => host.close(resolve));
    await rm(root, {recursive: true, force: true});
  }
});

test('a release host that ignores Range still delivers the whole file', async () => {
  const body = Buffer.from('x'.repeat(100_000));
  const root = await mkdtemp(join(tmpdir(), 'wetlsp-server-'));
  const { host, base } = await rangeHost(body, { ranges: false });
  const server = await startServer(root, 0, { releaseBase: base });
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await fetch(origin + '/remote-samples/US-Uaf--big.parquet');
    assert.equal(Buffer.from(await res.arrayBuffer()).equals(body), true);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await new Promise(resolve => host.close(resolve));
    await rm(root, {recursive: true, force: true});
  }
});

test('cancelling a download mid-file leaves the server running', async () => {
  const { randomBytes } = await import('node:crypto');
  const body = randomBytes(40 * 1024 * 1024);
  const root = await mkdtemp(join(tmpdir(), 'wetlsp-server-'));
  await writeFile(join(root, 'index.html'), 'ok');
  const { host, base } = await rangeHost(body);
  const server = await startServer(root, 0, { releaseBase: base });
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const ac = new AbortController();
    const res = await fetch(origin + '/remote-samples/US-Uaf--big.parquet', { signal: ac.signal });
    const reader = res.body.getReader();
    await reader.read();
    ac.abort();
    await new Promise(r => setTimeout(r, 100));
    assert.equal((await fetch(origin + '/')).status, 200);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await new Promise(resolve => host.close(resolve));
    await rm(root, {recursive: true, force: true});
  }
});

test('an expired download link is renewed mid-file', async () => {
  const { randomBytes } = await import('node:crypto');
  const { createServer } = await import('node:http');
  const body = randomBytes(20 * 1024 * 1024);
  let generation = 1;
  let served = 0;
  const host = createServer((req, res) => {
    if (req.url === '/rel/US-Uaf--big.parquet') { res.writeHead(302, { Location: `/blob/${generation}` }).end(); return; }
    const g = Number(req.url.split('/')[2]);
    // The first link stops working after two ranges, like an expired signature.
    if (g !== generation) { res.writeHead(403).end(); return; }
    if (req.headers.range && ++served === 2) generation = 2;
    const m = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '');
    if (!m) { res.writeHead(200, { 'Content-Length': body.length }).end(); return; } // the renewal's HEAD
    const [a, b] = [Number(m[1]), Math.min(Number(m[2]), body.length - 1)];
    res.writeHead(206, { 'Content-Length': b - a + 1, 'Content-Range': `bytes ${a}-${b}/${body.length}` }).end(body.subarray(a, b + 1));
  });
  await new Promise(r => host.listen(0, '127.0.0.1', r));
  const root = await mkdtemp(join(tmpdir(), 'wetlsp-server-'));
  const server = await startServer(root, 0, { releaseBase: `http://127.0.0.1:${host.address().port}/rel/` });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/remote-samples/US-Uaf--big.parquet`);
    assert.equal(Buffer.from(await res.arrayBuffer()).equals(body), true);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await new Promise(resolve => host.close(resolve));
    await rm(root, {recursive: true, force: true});
  }
});
