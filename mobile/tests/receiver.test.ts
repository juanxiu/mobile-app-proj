/// <reference types="node" />
import assert from 'node:assert/strict';
import test from 'node:test';
import { pair, PairingExpired, receiveClips, receiverOrigin, type Clip } from '../receiver.ts';

const origin = 'https://192.168.20.7:3000';
const signal = new AbortController().signal;
const filename = 'impact-2026-12-11T01-02-03.000Z-abcdef.mp4';
const clip = { filename, url: '/clips/' + filename, savedAt: 123456 };

function eventStream(chunks: string[]) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
}

test('derives the HTTPS receiver from the Expo LAN host and receiver port', () => {
  assert.equal(receiverOrigin('192.168.20.7:8081'), origin);
  assert.equal(receiverOrigin('exp://[fd00::a]:8081/--/', '3443'), 'https://[fd00::a]:3443');
  assert.throws(() => receiverOrigin(undefined));
  for (const port of ['0', '65536', '3.5', '3000/path']) {
    assert.throws(() => receiverOrigin('mac.local:8081', port));
  }
});

test('pairs with a code header over POST and returns the issued token', async () => {
  const token = await pair(async (url, options) => {
    assert.equal(url, origin + '/pair');
    assert.deepEqual(options, {
      method: 'POST', headers: { 'X-Impact-Pair-Code': '004271' },
      redirect: 'error', credentials: 'omit', signal,
    });
    return Response.json({ token: 'test-session' });
  }, origin, '004271', signal);
  assert.equal(token, 'test-session');
});

test('reports refused, timed-out, conflicting, failed and malformed pairing responses', async () => {
  for (const [status, message] of [[403, /허용/], [408, /시간/], [409, /먼저/], [503, /서버/]] as const) {
    await assert.rejects(pair(async () => new Response(null, { status }), origin, '004271', signal), message);
  }
  for (const token of [null, 123, '']) {
    await assert.rejects(pair(async () => Response.json({ token }), origin, '004271', signal), /응답/);
  }
});

test('streams an initial empty state and a complete clip across chunk boundaries', async () => {
  const events: Array<'connected' | Clip | null> = [];
  const data = JSON.stringify(clip);
  await receiveClips(async (url, options) => {
    assert.equal(url, origin + '/events');
    assert.deepEqual(options, {
      headers: { Authorization: 'Bearer test-session', Accept: 'text/event-stream' },
      redirect: 'error', credentials: 'omit', signal,
    });
    return eventStream([': heartbeat\r\n\r\nda', 'ta: null\n\n', 'data: ' + data.slice(0, 12), data.slice(12) + '\n', '\n']);
  }, origin, 'test-session', signal, () => events.push('connected'), value => events.push(value));
  assert.deepEqual(events, ['connected', null, { filename, uri: origin + clip.url, savedAt: clip.savedAt }]);
});

test('rejects a foreign media URL before passing it to the authenticated player', async () => {
  const delivered: Array<Clip | null> = [];
  for (const url of ['https://example.org' + clip.url, '//example.org' + clip.url]) {
    const stream = eventStream(['data: ' + JSON.stringify({ ...clip, url }) + '\n\n']);
    await assert.rejects(receiveClips(async () => stream, origin, 'test-session', signal,
      () => {}, value => delivered.push(value)), /영상 정보/);
  }
  assert.deepEqual(delivered, []);
});

test('distinguishes expired session from invalid event streams before reporting a connection', async () => {
  const onUnexpectedEvent = () => assert.fail('no connection or clip was expected');
  const read = (response: Response) => receiveClips(async () => response, origin, 'test-session',
    signal, onUnexpectedEvent, onUnexpectedEvent);
  await assert.rejects(read(new Response(null, { status: 403 })), PairingExpired);
  await assert.rejects(read(Response.json({})), /알림/);
});
