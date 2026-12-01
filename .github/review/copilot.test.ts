import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findingsFrom } from './copilot.ts';

const CHANGES = [{ filename: 'src/clip.ts', status: 'modified', patch: '@@ -1 +1 @@\n-old\n+new' }];
const CRITICAL_FINDING = {
  severity: 'critical', path: 'src/clip.ts', line: 1,
  problem: '문제', impact: '영향', suggestion: '수정',
};
const REPORT = JSON.stringify({ complete: true, reviewedFiles: ['src/clip.ts'], findings: [CRITICAL_FINDING] });
const SUCCESS = { type: 'result', exitCode: 0 };
const message = (content: string) => ({ type: 'assistant.message', data: { content, toolRequests: [] } });
const stream = (...records: unknown[]) => records.map(record => JSON.stringify(record)).join('\n') + '\n';

test('중간 설명과 스트리밍 조각을 제외하고 최종 리뷰의 critical 항목을 보존한다', () => {
  const stdout = stream(
    message('변경을 확인합니다.'), { type: 'assistant.message_delta', data: { deltaContent: '{' } },
    message(REPORT), { type: 'assistant.turn_end' }, SUCCESS,
  );
  assert.deepEqual(findingsFrom(stdout, CHANGES), [CRITICAL_FINDING]);
  assert.deepEqual(findingsFrom(stream(message('```json\r\n' + REPORT + '\r\n```'), SUCCESS), CHANGES), [CRITICAL_FINDING]);
});

test('한 번의 모델 호출에 여러 메시지가 있으면 마지막 final_answer를 읽는다', () => {
  const chunk = (content: string, phase: string, chunkIndex: number) => ({
    type: 'assistant.message', data: { content, phase, chunkIndex, chunkCount: 2 },
  });
  const commentary = chunk('검토 중', 'commentary', 0);
  const final = chunk(REPORT, 'final_answer', 1);
  assert.deepEqual(findingsFrom(stream(commentary, final, SUCCESS), CHANGES), [CRITICAL_FINDING]);
  assert.throws(() => findingsFrom(stream(chunk(REPORT, 'commentary', 0), SUCCESS), CHANGES));
  assert.throws(() => findingsFrom(stream(chunk(REPORT, 'final_answer', 0), SUCCESS), CHANGES));
});

test('최종 답변이나 정상 종료가 없으면 앞선 리뷰를 채택하지 않는다', () => {
  const invalid = [
    stream(message(REPORT)), stream(message(REPORT), { type: 'result', exitCode: 1 }),
    stream(message(REPORT), { ...SUCCESS, outcome: 'blocked' }),
    stream(message(REPORT), message('검토를 끝내지 못했습니다.'), SUCCESS),
    stream(message(REPORT), { type: 'assistant.message', data: { content: '', toolRequests: [{}] } }, SUCCESS),
    stream({ ...message(REPORT), agentId: 'child' }, SUCCESS),
    stream(message(REPORT), SUCCESS) + 'truncated',
  ];
  for (const stdout of invalid) assert.throws(() => findingsFrom(stdout, CHANGES));
});

test('필수 파일이 빠진 보고서와 설명 속에 인용된 JSON은 리뷰로 인정하지 않는다', () => {
  for (const content of [
    JSON.stringify({ complete: true, reviewedFiles: [], findings: [] }),
    '예시 ' + REPORT, REPORT + '\n' + REPORT,
  ]) assert.throws(() => findingsFrom(stream(message(content), SUCCESS), CHANGES));
});
