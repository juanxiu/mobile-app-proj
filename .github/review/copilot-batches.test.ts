import assert from 'node:assert/strict';
import test from 'node:test';
import type { Change } from './changes.ts';
import { batchesFor, findingsFrom } from './copilot.ts';

const filename = 'mobile/package-lock.json';
const marker = '\\ No newline at end of file';
const lines = Array.from({ length: 1800 }, (_, i) => `+    "@expo/의존성${i}": "\\\"value\\\"${i}",\r`);
function lock(lines: string[]): Change {
  return { filename, status: 'added', patch: ['@@ -0,0 +1,' + lines.length + ' @@', ...lines, marker].join('\n') };
}

test('preserves every lockfile line and its absolute position within the UTF-8 prompt limit', () => {
  const batches = batchesFor([lock(lines)]);
  assert.ok(batches.length > 1);
  const reconstructed: string[] = [];
  for (const [index, { changes, prompt }] of batches.entries()) {
    assert.ok(Buffer.byteLength(prompt) <= 48 * 1024);
    assert.ok(!prompt.includes('@'));
    const manifest = JSON.parse(prompt.slice(prompt.indexOf('{')));
    assert.deepEqual(manifest.changes, changes);
    assert.equal(changes.length, 1);
    assert.equal(changes[0]!.filename, filename);
    const [header, ...payload] = changes[0]!.patch.split('\n');
    if (index === batches.length - 1) assert.equal(payload.pop(), marker);
    const first = reconstructed.length + 1;
    assert.equal(header, `@@ -0,0 +${first},${payload.length} @@`);
    assert.deepEqual(manifest.expectedFiles, [{ filename, headRange: [first, first + payload.length - 1] }]);
    reconstructed.push(...payload);
  }
  assert.deepEqual(reconstructed, lines);

  // A report must account for this batch and cite this fragment's line range.
  const report = { complete: true, reviewedFiles: [filename], findings: [{
    path: filename, line: 1, severity: 'low', problem: 'p', impact: 'i', suggestion: 's',
  }] };
  const output = JSON.stringify({ type: 'assistant.message', data: { content: JSON.stringify(report) } }) +
    '\n' + JSON.stringify({ type: 'result', exitCode: 0 });
  assert.equal(findingsFrom(output, batches[0]!.changes).length, 1);
  assert.throws(() => findingsFrom(output, batches[1]!.changes));
});

test('rejects unapproved file kinds, duplicate paths, incomplete hunks and oversized input', () => {
  const change = lock(lines);
  for (const invalid of [
    { ...change, status: 'modified' },
    { ...change, filename: 'foo-package-lock.json' },
    { ...change, patch: change.patch.replace('+1,1800', '+2,1800') },
    { ...change, patch: change.patch.replace('+1,1800', '+1,1799') },
    { ...change, patch: change.patch.replace('\n+ ', '\n- ') },
    lock(['+' + 'X'.repeat(48 * 1024)]),
  ]) assert.throws(() => batchesFor([invalid]));
  assert.throws(() => batchesFor([change, change]));
  // Each line fits individually, but 17 almost-full lines cannot fit into 16 batches.
  assert.throws(() => batchesFor([lock(Array(17).fill('+' + 'a'.repeat(44 * 1024)))]));
});
