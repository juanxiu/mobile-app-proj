import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, OutgoingHttpHeaders } from 'node:http';
import { get } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startReceiver } from './receiver.ts';
import { loadReceiverTls } from './receiver-tls.ts';

test('HTTPS 수신 서버가 Safari 세션과 앱의 영상 접근을 인증한다', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'receiver-tls-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const host = '127.0.0.1';
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:' + host,
    '-out', 'server.pem', '-keyout', 'server-key.pem',
  ], { cwd: directory, stdio: 'pipe' });
  await assert.rejects(loadReceiverTls(directory, '127.0.0.2'), /접속 주소/);
  const { cert, key, addresses } = await loadReceiverTls(directory, host);
  assert.deepEqual(addresses, [host]);
  const prompts = new EventEmitter();
  const receiver = await startReceiver({
    directory, host, port: 0, token: 'test', tls: { cert, key },
    onPairRequest: code => { prompts.emit('code', code); },
  });
  t.after(() => receiver.close());
  function request(path: string, headers: OutgoingHttpHeaders = {}, method = 'GET') {
    return new Promise<IncomingMessage>((resolve, reject) => {
      get(`https://${host}:${receiver.port}${path}`, { ca: cert, headers, method }, resolve).on('error', reject);
    });
  }
  const response = await request('/?key=test');
  response.resume();
  assert.equal(response.statusCode, 303);
  assert.equal(response.headers.location, '/');
  const cookie = response.headers['set-cookie']?.[0] ?? '';
  for (const attribute of ['Secure', 'HttpOnly', 'SameSite=Strict']) {
    assert.ok(cookie.split('; ').includes(attribute), attribute);
  }
  const filename = 'impact-test.mp4';
  await writeFile(join(directory, filename), Buffer.from([1, 2, 3]));
  receiver.publish(filename);
  const videoPath = '/clips/' + filename;
  const safariKeyAsBearer = { Authorization: 'Bearer test' };
  const safari = { Cookie: cookie.split(';')[0] };
  const pairedToken = await checkMacApproval();
  const pairedApp = { Authorization: 'Bearer ' + pairedToken };
  for (const headers of [safari, pairedApp]) {
    const event = await request('/events', headers);
    try {
      assert.equal(event.statusCode, 200);
      assert.equal(event.headers['content-type'], 'text/event-stream');
      for await (const chunk of event) {
        assert.ok(chunk.toString().includes(videoPath));
        break;
      }
    } finally {
      event.destroy();
    }
    const clip = await request(videoPath, { ...headers, Range: 'bytes=1-2' });
    assert.equal(clip.statusCode, 206);
    const chunks: Buffer[] = [];
    for await (const chunk of clip) chunks.push(chunk);
    assert.deepEqual(Buffer.concat(chunks), Buffer.from([2, 3]));
  }
  for (const [path, headers] of [
    ['/events', {}], [videoPath, { Authorization: 'Bearer incorrect' }],
    ['/events', safariKeyAsBearer], [videoPath, safariKeyAsBearer],
    ['/', pairedApp], ['/receiver.js', pairedApp], ['/?key=' + pairedToken, {}],
  ] as const) {
    const denied = await request(path, headers, 'HEAD');
    denied.resume();
    assert.equal(denied.statusCode, 403);
  }

  async function checkMacApproval(): Promise<string> {
    async function startPair() {
      const prompt = once(prompts, 'code');
      const response = request('/pair', { 'X-Impact-Pair-Code': '012345' }, 'POST');
      assert.deepEqual(await prompt, ['012345']);
      return { response };
    }
    const malformed = await request('/pair', { 'X-Impact-Pair-Code': 'invalid' }, 'POST');
    malformed.resume();
    assert.equal(malformed.statusCode, 400);
    const denied = await startPair();
    assert.equal(receiver.awaitingPairing, true);
    const busy = await request('/pair', { 'X-Impact-Pair-Code': '999999' }, 'POST');
    busy.resume();
    assert.equal(busy.statusCode, 409);
    receiver.confirmPairing(false);
    const rejection = await denied.response;
    rejection.resume();
    assert.equal(rejection.statusCode, 403);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const expired = await startPair();
      t.mock.timers.tick(60_000);
      const timeout = await expired.response;
      timeout.resume();
      assert.equal(timeout.statusCode, 408);
      assert.equal(receiver.awaitingPairing, false);
    } finally {
      t.mock.timers.reset();
    }
    const accepted = await startPair();
    receiver.confirmPairing(true);
    assert.equal(receiver.awaitingPairing, false);
    const result = await accepted.response;
    assert.equal(result.statusCode, 200);
    let body = '';
    for await (const chunk of result) body += chunk;
    const { token } = JSON.parse(body);
    assert.match(token, /^[a-f0-9]{64}$/);
    return token;
  }
});
