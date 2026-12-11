import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

export function createAppPairing(onRequest?: (code: string) => void) {
  const readToken = randomBytes(32).toString('hex');
  let pending: ServerResponse | undefined;

  function finish(status: number) {
    const response = pending;
    pending = undefined;
    if (!response || response.destroyed) return;
    if (status === 200) {
      response.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ token: readToken }));
    } else {
      response.writeHead(status).end();
    }
  }

  function request(req: IncomingMessage, res: ServerResponse) {
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' }).end();
      return;
    }
    if (req.headers.origin !== undefined || !onRequest) {
      res.writeHead(403).end();
      return;
    }
    const code = req.headers['x-impact-pair-code'];
    if (typeof code !== 'string' || !/^\d{6}$/.test(code) ||
        req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) !== 0) {
      res.writeHead(400).end();
      return;
    }
    if (pending) {
      res.writeHead(409).end();
      return;
    }
    pending = res;
    const timeout = setTimeout(() => {
      if (pending === res) finish(408);
    }, 60_000);
    res.once('close', () => {
      clearTimeout(timeout);
      if (pending === res) pending = undefined;
    });
    onRequest(code);
  }

  return {
    request,
    get waiting() { return Boolean(pending); },
    authorize: (bearer: string | undefined) => bearer === readToken,
    confirm: (approved: boolean) => finish(approved ? 200 : 403),
  };
}
