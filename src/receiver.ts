import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { open, readFile, readdir, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild-wasm';
import { createAppPairing } from './app-pairing.ts';

type ReceiverOptions = {
  directory: string; host: string; port: number; token: string; tls: { cert: Buffer; key: Buffer };
  onPairRequest?: (code: string) => void;
};
type Clip = { filename: string; url: string; savedAt: number };

const CLIP_FILENAME_PATTERN = /^impact-[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*\.mp4$/;

async function latestOnDisk(directory: string): Promise<Clip | null> {
  const entries = await readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  let latest: Clip | null = null;
  for (const entry of entries) {
    if (!entry.isFile() || !CLIP_FILENAME_PATTERN.test(entry.name)) continue;
    const file = await stat(join(directory, entry.name)).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (file && file.size > 0 && (!latest || file.mtimeMs > latest.savedAt)) {
      latest = { filename: entry.name, url: '/clips/' + entry.name, savedAt: file.mtimeMs };
    }
  }
  return latest;
}

// iOS players probe small byte ranges, then request more while playing or seeking.
function byteRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end && start < size ? { start, end } : null;
}

async function sendClip(req: IncomingMessage, res: ServerResponse, path: string) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const file = await handle.stat();
    if (!file.isFile() || file.size === 0) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Accept-Ranges', 'bytes');
    let start = 0;
    let end = file.size - 1;
    let status = 200;
    const header = req.headers.range;
    if (header && !header.includes(',')) {
      const range = byteRange(header, file.size);
      if (!range) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + file.size }).end();
        return;
      }
      ({ start, end } = range);
      status = 206;
      res.setHeader('Content-Range', `bytes ${start}-${end}/${file.size}`);
    }
    res.writeHead(status, { 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD') {
      res.end();
    } else {
      await pipeline(handle.createReadStream({ start, end }), res);
    }
  } finally {
    await handle.close();
  }
}

async function loadReceiverAssets() {
  const assets = new Map<string, { data: Buffer; type: string }>();
  for (const [route, name, type] of [
    ['/', 'index.html', 'text/html; charset=utf-8'],
    ['/receiver.css', 'receiver.css', 'text/css; charset=utf-8'],
    ['/receiver.js', 'receiver.js', 'text/javascript; charset=utf-8'],
    ['/playback-position.js', 'playback-position.js', 'text/javascript; charset=utf-8'],
  ]) {
    const data = await readFile(new URL('../public/' + name, import.meta.url));
    assets.set(route, { data, type });
  }
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('../public/playback-start.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    target: 'safari15',
    write: false,
  });
  assets.set('/playback-start.js', { data: Buffer.from(outputFiles[0].contents), type: 'text/javascript; charset=utf-8' });
  return assets;
}

export async function startReceiver({ directory, host, port, token, tls, onPairRequest }: ReceiverOptions) {
  if (!token) throw new Error('수신 주소에 연결 키가 필요합니다.');
  const assets = await loadReceiverAssets();
  let latest = await latestOnDisk(directory);
  const published = new Set(latest ? [latest.filename] : []);
  const clients = new Set<ServerResponse>();
  const cookie = 'impact_session=' + randomBytes(32).toString('hex');
  const pairing = createAppPairing(onPairRequest);

  function sendEvent(client: ServerResponse, payload: string) {
    if (client.destroyed || !client.write(payload)) {
      clients.delete(client);
      client.destroy();
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    const url = new URL(req.url ?? '/', 'https://localhost');
    if (url.pathname === '/pair') {
      pairing.request(req, res);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    if (url.pathname === '/' && url.searchParams.get('key') === token) {
      res.writeHead(303, { 'Set-Cookie': cookie + '; Path=/; Secure; HttpOnly; SameSite=Strict', Location: '/' }).end();
      return;
    }
    const filename = url.pathname.slice('/clips/'.length);
    const isPublishedClip = url.pathname.startsWith('/clips/') && published.has(filename);
    const hasSession = req.headers.cookie?.split(';').some(part => part.trim() === cookie);
    const appToken = req.headers.authorization?.match(/^Bearer +([^ ]+)$/i)?.[1];
    const hasAppAccess = (url.pathname === '/events' || isPublishedClip) &&
      (appToken === token || pairing.authorize(appToken));
    if (!hasSession && !hasAppAccess) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
        .end('맥북 터미널에 표시된 수신 주소를 열어 주세요.');
      return;
    }
    const asset = assets.get(url.pathname);
    if (asset) {
      res.writeHead(200, { 'Content-Type': asset.type, 'Content-Length': asset.data.length });
      res.end(req.method === 'HEAD' ? undefined : asset.data);
      return;
    }
    if (url.pathname === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      clients.add(res);
      res.once('close', () => clients.delete(res));
      sendEvent(res, 'data: ' + JSON.stringify(latest) + '\n\n');
      return;
    }
    if (isPublishedClip) {
      await sendClip(req, res, join(directory, filename));
      return;
    }
    res.writeHead(404).end();
  }

  const server = createServer(tls, (req, res) => {
    void handle(req, res).catch((error: NodeJS.ErrnoException) => {
      if (res.headersSent || res.destroyed) return res.destroy();
      res.writeHead(['ENOENT', 'ELOOP'].includes(error.code ?? '') ? 404 : 500).end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('수신 서버 주소를 확인할 수 없습니다.');
  const heartbeat = setInterval(() => {
    for (const client of clients) sendEvent(client, ': keep-alive\n\n');
  }, 15_000);
  heartbeat.unref();
  return {
    port: address.port,
    get awaitingPairing() { return pairing.waiting; },
    confirmPairing: pairing.confirm,
    // The recorder calls this only after atomically moving the finished MP4 into place.
    publish(filename: string) {
      if (!CLIP_FILENAME_PATTERN.test(filename)) throw new Error('지원하지 않는 사건 영상 파일명입니다.');
      if (latest?.filename === filename) return;
      latest = { filename, url: '/clips/' + filename, savedAt: Date.now() };
      published.add(filename);
      for (const client of clients) sendEvent(client, 'data: ' + JSON.stringify(latest) + '\n\n');
    },
    async close() {
      pairing.confirm(false);
      clearInterval(heartbeat);
      for (const client of clients) client.end();
      await new Promise<void>((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    },
  };
}
