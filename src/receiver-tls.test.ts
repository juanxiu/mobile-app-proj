import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { get } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { startReceiver } from './receiver.ts';
import { loadReceiverTls } from './receiver-tls.ts';

test('인증서와 일치하는 HTTPS 주소에서 Secure 세션 쿠키를 발급한다', async (t) => {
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
  const receiver = await startReceiver({ directory, host, port: 0, token: 'test', tls: { cert, key } });
  t.after(() => receiver.close());
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    get(`https://${host}:${receiver.port}/?key=test`, { ca: cert }, resolve).on('error', reject);
  });
  response.resume();
  assert.equal(response.statusCode, 303);
  assert.equal(response.headers.location, '/');
  const cookie = response.headers['set-cookie']?.[0] ?? '';
  for (const attribute of ['Secure', 'HttpOnly', 'SameSite=Strict']) {
    assert.ok(cookie.split('; ').includes(attribute), attribute);
  }
});
