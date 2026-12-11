import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { loadChanges } from './changes.ts';

const head = '1'.repeat(40), base = '2'.repeat(40);
const oldTree = '3'.repeat(40), rootTree = '4'.repeat(40), mobileTree = '5'.repeat(40);
const filename = 'mobile/package-lock.json';

function fixture(text: string | Buffer, additions: number) {
  const bytes = Buffer.from(text);
  const sha = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  const entry = { path: 'package-lock.json', mode: '100644', size: bytes.length, sha };
  const file = { filename, status: 'added', additions, changes: additions, deletions: 0, sha, truncated: true };
  const blob = { sha, size: bytes.length, encoding: 'base64', content: bytes.toString('base64') };
  const routes = new Map<string, unknown>([
    ['/pulls/9', { changed_files: 1, head: { sha: head }, base: { sha: base } }],
    ['/pulls/9/files?per_page=100&page=1', [file]],
    [`/compare/${base}...${head}?per_page=1`, { merge_base_commit: { commit: { tree: { sha: oldTree } } } }],
    ['/git/commits/' + head, { tree: { sha: rootTree } }],
    ['/git/trees/' + oldTree, { truncated: false, tree: [] }],
    ['/git/trees/' + rootTree, { truncated: false, tree: [{ path: 'mobile', mode: '040000', sha: mobileTree }] }],
    ['/git/trees/' + mobileTree, { truncated: false, tree: [entry] }],
    ['/git/blobs/' + sha, blob],
  ]);
  const read = () => loadChanges(async path => {
    assert.ok(routes.has(path), 'Unexpected route ' + path);
    return routes.get(path);
  }, 9, 1);
  return { read, file, blob, routes, entry };
}

test('reads omitted and truncated added lock patches from the exact head tree and bytes', async () => {
  const text = '\uFEFF{\r\n  "name": "@scope/충격"\r\n}';
  const { file, routes, read } = fixture(text, 3);
  const expected = '@@ -0,0 +1,3 @@\n+\uFEFF{\r\n+  "name": "@scope/충격"\r\n+}\n\\ No newline at end of file';
  for (const metadata of [file, { ...file, truncated: false }, { ...file, patch: '@@ -0,0 +1,3 @@\n+{' }]) {
    routes.set('/pulls/9/files?per_page=100&page=1', [metadata]);
    assert.deepEqual(await read(), [{ filename, status: 'added', patch: expected }]);
  }
  const [withNewline] = await fixture('one\n\n', 2).read();
  assert.equal(withNewline.patch, '@@ -0,0 +1,2 @@\n+one\n+');
});

test('refuses mismatched metadata, blob bytes, line counts, or incomplete trees', async () => {
  for (const change of [
    (f: ReturnType<typeof fixture>) => { f.blob.content = Buffer.from('alt\n').toString('base64'); },
    (f: ReturnType<typeof fixture>) => { f.file.sha = base; },
    (f: ReturnType<typeof fixture>) => { f.file.additions = f.file.changes = 2; },
    (f: ReturnType<typeof fixture>) => { f.routes.set('/git/trees/' + mobileTree, { truncated: true, tree: [f.entry] }); },
    (f: ReturnType<typeof fixture>) => { f.routes.set('/git/trees/' + oldTree, f.routes.get('/git/trees/' + rootTree)); },
    (f: ReturnType<typeof fixture>) => { f.entry.path = 'elsewhere'; },
    (f: ReturnType<typeof fixture>) => { f.entry.mode = '120000'; },
  ]) {
    const f = fixture('new\n', 1);
    change(f);
    await assert.rejects(f.read);
  }
  await assert.rejects(fixture(Buffer.from([0xff, 10]), 1).read);
  await assert.rejects(fixture(Buffer.from([0, 10]), 1).read);
});

test('continues to reject truncated patches for ordinary files or modified lockfiles', async () => {
  for (const change of [{ filename: 'mobile/App.tsx' }, { status: 'modified' }]) {
    const f = fixture('x\n', 1);
    Object.assign(f.file, change);
    await assert.rejects(f.read, /불완전한 diff/);
  }
});
