import { createHash } from 'node:crypto';

export type Change = { filename: string; previous?: string; status: string; patch: string };
type Get = (suffix: string) => Promise<unknown>;
type TreeEntry = { sha: string; mode: string; size?: number };

export function isAddedLockfile(filename: string, status: string) {
  return status === 'added' && filename.split('/').at(-1) === 'package-lock.json';
}

// Even before JSON escaping, anything larger cannot fit in 16 prompts of 48 KiB.
const maxLockBytes = 16 * 48 * 1024;

async function addedLockPatch(get: Get, entry: TreeEntry, fileSha: string, additions: number, filename: string) {
  const invalid = () => new Error(`추가된 npm 잠금 파일의 전체 내용을 확인할 수 없습니다. 파일 ${filename}`);
  if (entry.mode !== '100644' || entry.sha !== fileSha || !count(entry.size) || entry.size > maxLockBytes) throw invalid();
  const blob = record(await get('/git/blobs/' + entry.sha));
  if (blob.sha !== entry.sha || blob.size !== entry.size || blob.encoding !== 'base64' || typeof blob.content !== 'string') throw invalid();
  const bytes = Buffer.from(blob.content, 'base64');
  const objectSha = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  if (objectSha !== entry.sha || bytes.length !== entry.size || bytes.includes(0)) throw invalid();
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const lines = text.split('\n');
  if (text.endsWith('\n')) lines.pop();
  if (lines.length !== additions || !text.length) throw invalid();
  const patch = [`@@ -0,0 +1,${additions} @@`, ...lines.map(line => '+' + line)];
  if (!text.endsWith('\n')) patch.push('\\ No newline at end of file');
  return patch.join('\n');
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('GitHub 응답에 필요한 객체가 없습니다.');
  }
  return value as Record<string, unknown>;
}

function sha(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f\d]{40}$/i.test(value)) {
    throw new Error('GitHub 응답의 Git 객체 SHA를 확인할 수 없습니다.');
  }
  return value;
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function verifyPatch(patch: string, additions: number, deletions: number, filename: string) {
  const incomplete = () => new Error(`불완전한 diff이므로 검토를 완료할 수 없습니다. 파일 ${filename}`);
  let added = 0;
  let deleted = 0;
  let oldRemaining = 0;
  let newRemaining = 0;
  let hasHunk = false;
  // Only LF separates Git patch lines. CR may be part of the original content.
  for (const line of patch.replace(/\n$/, '').split('\n')) {
    if (line.startsWith('@@')) {
      const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@(?: [^\n]*)?\r?$/.exec(line);
      if (!hunk || oldRemaining || newRemaining) throw incomplete();
      oldRemaining = Number(hunk[1] ?? 1);
      newRemaining = Number(hunk[2] ?? 1);
      hasHunk = true;
      continue;
    }
    if (!hasHunk) throw incomplete();
    switch (line[0]) {
      case '+': added++; newRemaining--; break;
      case '-': deleted++; oldRemaining--; break;
      case ' ': oldRemaining--; newRemaining--; break;
      default:
        if (line !== '\\ No newline at end of file') throw incomplete();
    }
    if (oldRemaining < 0 || newRemaining < 0) throw incomplete();
  }
  if (!hasHunk || oldRemaining || newRemaining || added !== additions || deleted !== deletions) {
    throw incomplete();
  }
}

// Binary changes can also have zero line counts. Compare actual tree entries
// at the three-dot diff's merge base and head before accepting an empty patch.
async function treeLookup(get: Get, base: string, head: string) {
  const [comparison, headCommit] = await Promise.all([
    get(`/compare/${base}...${head}?per_page=1`), get(`/git/commits/${head}`),
  ]);
  const mergeBase = record(record(comparison).merge_base_commit);
  const oldRoot = sha(record(record(mergeBase.commit).tree).sha);
  const newRoot = sha(record(record(headCommit).tree).sha);
  const cache = new Map<string, Map<string, TreeEntry>>();

  async function lookup(path: string, side: 'old' | 'new'): Promise<TreeEntry>;
  async function lookup(path: string, side: 'old' | 'new', allowMissing: true): Promise<TreeEntry | undefined>;
  async function lookup(path: string, side: 'old' | 'new', allowMissing = false): Promise<TreeEntry | undefined> {
    let entry: TreeEntry = { sha: side === 'old' ? oldRoot : newRoot, mode: '040000' };
    for (const part of path.split('/')) {
      if (entry.mode !== '040000') {
        if (allowMissing) return undefined;
        throw new Error(`파일의 Git 경로를 확인할 수 없습니다. 파일 ${path}`);
      }
      let entries = cache.get(entry.sha);
      if (!entries) {
        const tree = record(await get(`/git/trees/${entry.sha}`));
        if (tree.truncated !== false || !Array.isArray(tree.tree)) {
          throw new Error(`파일 메타데이터를 검증할 Git 트리가 불완전합니다. 파일 ${path}`);
        }
        entries = new Map();
        for (const raw of tree.tree) {
          const item = record(raw);
          if (typeof item.path !== 'string' || typeof item.mode !== 'string') {
            throw new Error('Git 트리 엔트리의 경로 또는 모드가 없습니다.');
          }
          entries.set(item.path, { sha: sha(item.sha), mode: item.mode, size: count(item.size) ? item.size : undefined });
        }
        cache.set(entry.sha, entries);
      }
      const child = entries.get(part);
      if (!child) {
        if (allowMissing) return undefined;
        throw new Error(`파일의 Git 객체를 확인할 수 없습니다. 파일 ${path}`);
      }
      entry = child;
    }
    return entry;
  }
  return lookup;
}

export async function loadChanges(get: Get, number: number, expectedFiles: number): Promise<Change[]> {
  if (!count(number) || !number || !count(expectedFiles) || expectedFiles > 3000) {
    throw new Error('PR 번호 또는 변경 파일 수가 GitHub 파일 API의 조회 범위를 벗어났습니다.');
  }
  const endpoint = `/pulls/${number}`;
  async function snapshot() {
    const pr = record(await get(endpoint));
    if (pr.changed_files !== expectedFiles) throw new Error('조회한 PR의 변경 파일 수가 달라졌습니다.');
    return { head: sha(record(pr.head).sha), base: sha(record(pr.base).sha) };
  }
  const initial = await snapshot();
  let lookup: Awaited<ReturnType<typeof treeLookup>> | undefined;
  const result: Change[] = [];
  const seen = new Set<string>();
  const statuses = new Set(['added', 'removed', 'modified', 'renamed', 'copied', 'changed', 'unchanged']);
  for (let page = 1; page <= 30; page++) {
    const files = await get(`${endpoint}/files?per_page=100&page=${page}`);
    if (!Array.isArray(files) || files.length > 100) throw new Error('변경 파일 페이지가 올바르지 않습니다.');
    for (const raw of files) {
      const file = record(raw);
      const { filename, status, additions, deletions, previous_filename: previous } = file;
      if (typeof filename !== 'string' || !filename || seen.has(filename) ||
          typeof status !== 'string' || !statuses.has(status) || !count(additions) || !count(deletions) ||
          (file.changes !== undefined && file.changes !== additions + deletions)) {
        throw new Error(`누락, 중복 또는 손상된 PR 파일 정보입니다. 파일 ${String(filename)}`);
      }
      if ((status === 'renamed' || status === 'copied') && (typeof previous !== 'string' || !previous)) {
        throw new Error(`원래 파일 경로가 없습니다. 파일 ${filename}`);
      }
      seen.add(filename);
      let patch: string;
      // REST may return a missing or partial patch for large generated files.
      // Derive every added line from the verified head blob instead of trusting that patch.
      if (isAddedLockfile(filename, status) && additions > 0) {
        lookup ??= await treeLookup(get, initial.base, initial.head);
        if (deletions || await lookup(filename, 'old', true)) {
          throw new Error(`추가 상태와 기준 트리가 일치하지 않습니다. 파일 ${filename}`);
        }
        patch = await addedLockPatch(get, await lookup(filename, 'new'), sha(file.sha), additions, filename);
      } else if (file.truncated === true) {
        throw new Error(`불완전한 diff이므로 검토를 완료할 수 없습니다. 파일 ${filename}`);
      } else if (additions || deletions) {
        if (typeof file.patch !== 'string') throw new Error(`변경 내용의 diff가 없습니다. 파일 ${filename}`);
        verifyPatch(file.patch, additions, deletions, filename);
        patch = file.patch;
      } else {
        if (file.patch != null && file.patch !== '') {
          if (typeof file.patch !== 'string') throw new Error(`올바르지 않은 diff입니다. 파일 ${filename}`);
          verifyPatch(file.patch, 0, 0, filename);
        }
        lookup ??= await treeLookup(get, initial.base, initial.head);
        const old = status === 'added' ? undefined : await lookup(typeof previous === 'string' ? previous : filename, 'old');
        const next = status === 'removed' ? undefined : await lookup(filename, 'new');
        // Git's SHA-1 for an empty blob proves a zero-byte addition/removal.
        const empty = 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391';
        if ((old?.sha ?? empty) !== (next?.sha ?? empty)) {
          throw new Error(`바이너리이거나 diff가 누락된 콘텐츠 변경입니다. 파일 ${filename}`);
        }
        patch = `Git metadata: ${old?.mode ?? 'absent'} -> ${next?.mode ?? 'absent'}; blob ${old?.sha ?? next?.sha}`;
      }
      result.push({ filename, status, ...(typeof previous === 'string' && { previous }), patch });
    }
    if (files.length < 100) break;
  }
  if (result.length !== expectedFiles) throw new Error('변경 파일 목록과 PR의 전체 파일 수가 일치하지 않습니다.');
  const final = await snapshot();
  if (initial.head !== final.head || initial.base !== final.base) throw new Error('파일을 읽는 동안 PR의 기준 또는 변경 커밋이 바뀌었습니다.');
  return result;
}
