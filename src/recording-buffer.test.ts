import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectClipRange } from './recording-buffer.ts';

test('요청 구간과 겹치는 조각만 골라 인코더의 시작점과 길이를 초로 계산한다', () => {
  const segments = [
    { name: 'first.ts', startMs: 0, endMs: 1_000 },
    { name: 'second.ts', startMs: 1_000, endMs: 2_000 },
    { name: 'third.ts', startMs: 2_000, endMs: 3_000 },
  ];
  assert.deepEqual(selectClipRange(segments, 1_000, 2_000), {
    segments: [segments[1]], offsetSeconds: 0, durationSeconds: 1,
  });
  assert.deepEqual(selectClipRange(segments, 750, 2_000), {
    segments: segments.slice(0, 2), offsetSeconds: 0.75, durationSeconds: 1.25,
  });
});

test('충격 직전 장면이 이미 버퍼에서 지워졌으면 저장을 거부한다', () => {
  const segments = [{ name: 'frame.ts', startMs: 1_000, endMs: 2_000 }];
  assert.throws(() => selectClipRange(segments, 500, 1_500), /임시 보관 구간/);
});
