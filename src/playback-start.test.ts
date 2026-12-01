import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPlaybackStarter } from '../public/playback-start.ts';

test('첫 탭에서 즉시 재생하고 같은 영상의 진행 중인 요청만 공유한다', async () => {
  const attempts: PromiseWithResolvers<void>[] = [];
  const start = createPlaybackStarter({
    error: null,
    load() {},
    play() {
      const attempt = Promise.withResolvers<void>();
      attempts.push(attempt);
      return attempt.promise;
    },
  });

  const first = start('A');
  assert.equal(attempts.length, 1);
  assert.equal(start('A'), first);
  const other = start('B');
  assert.equal(attempts.length, 2);

  attempts[0].reject(new Error('재생 실패'));
  await assert.rejects(first, /재생 실패/);
  const retry = start('A');
  assert.equal(attempts.length, 3);
  assert.equal(start('B'), other);
  attempts[1].resolve();
  attempts[2].resolve();
  await Promise.all([other, retry]);

  const replay = start('A');
  assert.equal(attempts.length, 4);
  attempts[3].resolve();
  await replay;
});
