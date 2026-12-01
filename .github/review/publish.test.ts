import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publishReview, type ReviewReport } from './publish.ts';

const head = 'a'.repeat(40);
const base = 'b'.repeat(40);
const run = 'https://github.com/example/repo/actions/runs/1';
const bot = { type: 'Bot', login: 'github-actions[bot]' };
const pull = { state: 'open', draft: false, head: { sha: head }, base: { sha: base, ref: 'main' }, mergeable: true };
const finding = { severity: 'high' as const, path: 'src/app.ts', line: 5, problem: '@reviewer\n\n## heading', impact: 'impact', suggestion: 'suggestion' };
const report: ReviewReport = { number: 7, head, base, baseRef: 'main', complete: true, findings: [finding] };

type Comment = { id: number; body: string; user: typeof bot };
type Status = { creator: typeof bot; state: string; description: string; target_url: string; context: string };
type Decision = { state: string; user: { login: string } };
type Options = {
  pulls?: typeof pull[];
  reviews?: Decision[];
  mergeResult?: boolean;
  mergeError?: number;
};

function github(options: Options = {}) {
  const pulls = options.pulls ?? [pull];
  const comments: Comment[] = [];
  const statuses: Status[] = [];
  const merges: unknown[] = [];
  let read = 0;
  const api = async (method: string, path: string, body?: any) => {
    if (method === 'GET' && path === '/pulls/7') return pulls[Math.min(read++, pulls.length - 1)];
    if (method === 'GET' && path === '/issues/7/comments?per_page=100&page=1') return comments;
    if (method === 'GET' && path === `/commits/${head}/statuses?per_page=100&page=1`) return statuses;
    if (method === 'GET' && path === '/pulls/7/reviews?per_page=100&page=1') return options.reviews ?? [];
    if (method === 'POST' && path === '/issues/7/comments') {
      comments.push({ id: comments.length + 1, user: bot, body: body.body });
      return {};
    }
    if (method === 'PATCH' && path.startsWith('/issues/comments/')) {
      const comment = comments.find(c => c.id === Number(path.split('/').pop()));
      assert.ok(comment);
      comment.body = body.body;
      return {};
    }
    if (method === 'POST' && path === `/statuses/${head}`) {
      statuses.unshift({ creator: bot, ...body });
      return {};
    }
    if (method === 'PUT' && path === '/pulls/7/merge') {
      merges.push(body);
      if (options.mergeError) throw Object.assign(new Error('merge rejected'), { status: options.mergeError });
      return { merged: options.mergeResult ?? true };
    }
    assert.fail(`Unexpected request ${method} ${path}`);
  };
  return { api, comments, statuses, merges };
}

test('reports advisory findings literally and merges the exact reviewed head by squash', async () => {
  const g = github();
  assert.equal(await publishReview(report, g.api, run), 'merged');
  assert.deepEqual(g.merges, [{ sha: head, merge_method: 'squash' }]);
  assert.equal(g.statuses[0]?.state, 'success');
  const body = g.comments[0]!.body;
  assert.match(body, /## GitHub Copilot 코드 리뷰/);
  assert.ok(body.includes('    [HIGH] src/app.ts:5'));
  assert.ok(body.includes('\n    ## heading'));
  assert.ok(!body.includes('@reviewer'));
});

test('critical and incomplete reviews set failure/error and never request a merge', async () => {
  const cases: [ReviewReport, string][] = [
    [{ ...report, findings: [{ ...finding, severity: 'critical' }] }, 'failure'],
    [{ ...report, complete: false, reason: 'missing patch' }, 'error'],
  ];
  for (const [input, state] of cases) {
    const g = github();
    assert.equal(await publishReview(input, g.api, run), 'blocked');
    assert.equal(g.statuses[0]?.state, state);
    assert.equal(g.merges.length, 0);
  }
});

test('blocks drafts, closed pulls, changed revisions, and retargets even to an identical SHA', async () => {
  const draft = github({ pulls: [{ ...pull, draft: true }] });
  assert.equal(await publishReview(report, draft.api, run), 'draft');
  assert.equal(draft.merges.length, 0);
  for (const updated of [
    { ...pull, state: 'closed' }, { ...pull, head: { sha: 'c'.repeat(40) } },
    { ...pull, base: { ...pull.base, sha: 'c'.repeat(40) } },
    { ...pull, base: { ...pull.base, ref: 'release' } },
  ]) {
    const g = github({ pulls: [updated] });
    assert.equal(await publishReview(report, g.api, run), 'stale');
    assert.equal(g.statuses.length, 0);
    assert.equal(g.merges.length, 0);
  }
  const g = github({ pulls: [pull, pull, { ...pull, base: { ...pull.base, ref: 'release' } }] });
  assert.equal(await publishReview(report, g.api, run), 'stale');
  assert.equal(g.merges.length, 0);
});

test('a change request survives later comments and is superseded by a later approval', async () => {
  const reviewer = { login: 'maintainer' };
  const reviews = [{ state: 'CHANGES_REQUESTED', user: reviewer }, { state: 'COMMENTED', user: reviewer }];
  const g = github({ reviews });
  assert.equal(await publishReview(report, g.api, run), 'waiting');
  assert.equal(g.merges.length, 0);
  reviews.push({ state: 'APPROVED', user: reviewer });
  assert.equal(await publishReview(report, g.api, run), 'merged');
  assert.equal(g.comments.length, 1);
  assert.equal(g.statuses.length, 1);
});

test('respects conflicts, waits on GitHub merge conditions, and distinguishes a concurrent head change', async () => {
  const conflict = github({ pulls: [{ ...pull, mergeable: false }] });
  assert.equal(await publishReview(report, conflict.api, run), 'waiting');
  assert.equal(conflict.merges.length, 0);
  for (const options of [{ mergeError: 405 }, { mergeError: 409 }, { mergeResult: false }]) {
    const g = github(options);
    assert.equal(await publishReview(report, g.api, run), 'waiting');
  }
  const race = github({ mergeError: 409, pulls: [pull, pull, pull, { ...pull, head: { sha: 'f'.repeat(40) } }] });
  assert.equal(await publishReview(report, race.api, run), 'stale');
  await assert.rejects(() => publishReview(report, github({ mergeError: 403 }).api, run), /merge rejected/);
});

test('preserves human comments, updates only its own comment, and replaces an obsolete status', async () => {
  const g = github({ mergeResult: false });
  await publishReview(report, g.api, run);
  g.comments[0]!.user = { login: 'contributor', type: 'User' };
  const original = g.comments[0]!.body;
  await publishReview(report, g.api, run);
  assert.equal(g.comments.length, 2);
  const critical: ReviewReport = { ...report, findings: [{ ...finding, severity: 'critical' }] };
  await publishReview(critical, g.api, run);
  assert.equal(g.comments.length, 2);
  assert.equal(g.comments[0]!.body, original);
  assert.match(g.comments[1]!.body, /\[CRITICAL\]/);
  assert.deepEqual(g.statuses.map(s => s.state), ['failure', 'success']);
});

test('splits oversized findings into GitHub-sized comments', async () => {
  const g = github();
  await publishReview({ ...report, findings: [{ ...finding, suggestion: '가'.repeat(150000) }] }, g.api, run);
  assert.ok(g.comments.length > 1);
  assert.ok(g.comments.every(c => c.body.length < 65536));
});

test('젠슈봇 only publishes comments and only updates its own review on reruns', async () => {
  const g = github({ mergeResult: false });
  await publishReview(report, g.api, run);
  const legacy = g.comments[0]!.body;
  const login = 'jenshu-test[bot]';
  const publisher = {
    login,
    api: async (method: string, path: string, body?: unknown) => {
      assert.match(path, /^\/issues\/(7\/comments|comments\/\d+)/);
      const result = await g.api(method, path, body);
      if (method === 'POST') g.comments.at(-1)!.user = { login, type: 'Bot' };
      return result;
    },
  };
  const actions = (method: string, path: string, body?: unknown) => {
    assert.ok(!path.startsWith('/issues/'));
    return g.api(method, path, body);
  };
  assert.equal(await publishReview(report, actions, run, publisher), 'waiting');
  const critical: ReviewReport = { ...report, findings: [{ ...finding, severity: 'critical' }] };
  assert.equal(await publishReview(critical, actions, run, publisher), 'blocked');
  assert.equal(g.comments.length, 2);
  assert.equal(g.comments[0]!.body, legacy);
  assert.equal(g.comments[1]!.user.login, login);
  assert.match(g.comments[1]!.body, /## 젠슈봇 코드 리뷰/);
  assert.match(g.comments[1]!.body, /\[CRITICAL\]/);
  assert.deepEqual(g.statuses.map(s => [s.state, s.creator.login]), [
    ['failure', bot.login], ['success', bot.login],
  ]);
});
