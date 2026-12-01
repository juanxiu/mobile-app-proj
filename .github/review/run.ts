import { readFile, appendFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { loadChanges } from './changes.ts';
import { reviewChanges } from './copilot.ts';
import { publishReview, type ReviewReport } from './publish.ts';

const { GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_OUTPUT, GITHUB_EVENT_NAME } = process.env;
const repo = process.env.GITHUB_API_URL + '/repos/' + GITHUB_REPOSITORY;
const runUrl = process.env.GITHUB_SERVER_URL + '/' + GITHUB_REPOSITORY + '/actions/runs/' + process.env.GITHUB_RUN_ID;

async function api(method: string, path: string, body?: unknown, token = GITHUB_TOKEN) {
  if (!path.startsWith('/') || path.startsWith('//')) throw new Error('잘못된 GitHub API 경로입니다.');
  const response = await fetch(repo + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw Object.assign(new Error('GitHub API 요청 실패 (HTTP ' + response.status + ').'), { status: response.status });
  }
  return response.status === 204 ? null : response.json();
}
const get = (path: string) => api('GET', path);

async function review() {
  const event = JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH!, 'utf8'));
  const branch = event.repository.default_branch;
  const run = event.workflow_run;
  let number: number;
  if (GITHUB_EVENT_NAME === 'workflow_dispatch') {
    if (!/^[1-9]\d*$/.test(event.inputs.pr)) throw new Error('PR 번호를 확인해 주세요.');
    number = Number(event.inputs.pr);
  } else {
    if (!run || run.event !== 'pull_request' || run.conclusion !== 'success') return;
    const owner = run.head_repository?.owner?.login;
    if (!owner || !run.head_branch) throw new Error('리뷰 요청 브랜치를 확인할 수 없습니다.');
    const head = encodeURIComponent(owner + ':' + run.head_branch);
    // Fork workflow_run payloads can have an empty pull_requests list.
    const candidates = await get('/pulls?state=open&base=' + encodeURIComponent(branch) + '&head=' + head);
    const matches = candidates.filter((pr: { head: { sha: string; repo?: { id: number } } }) =>
      pr.head.sha === run.head_sha && pr.head.repo?.id === run.head_repository.id);
    if (!matches.length) return; // Already closed or superseded by a new push.
    if (matches.length !== 1) throw new Error('리뷰할 PR을 특정할 수 없습니다.');
    number = matches[0].number;
  }
  const pr = await get('/pulls/' + number);
  if (pr.state !== 'open' || pr.base.ref !== branch || (run && run.head_sha !== pr.head.sha)) return;
  let report: ReviewReport = { number, head: pr.head.sha, base: pr.base.sha, baseRef: branch, complete: false, findings: [] };
  try {
    const changes = await loadChanges(get, number, pr.changed_files);
    const after = await get('/pulls/' + number);
    if (after.head.sha !== report.head || after.base.sha !== report.base || after.base.ref !== branch) return;
    const guidelines = await readFile(new URL('../review-guidelines.md', import.meta.url), 'utf8');
    report.findings = await reviewChanges(changes, guidelines);
    report.complete = true;
    if (Buffer.byteLength(JSON.stringify(report)) > 40_000) throw new Error('리뷰 결과가 너무 큽니다. PR을 나누어 주세요.');
  } catch (error) {
    const reason = error instanceof Error ? error.message.slice(0, 512) : '리뷰 처리 실패';
    report = { number, head: pr.head.sha, base: pr.base.sha, baseRef: branch, complete: false, findings: [], reason };
  }
  await appendFile(GITHUB_OUTPUT!, 'report=' + JSON.stringify(report) + '\n');
}

async function publish() {
  const report: ReviewReport = JSON.parse(process.env.REVIEW_REPORT!);
  const event = JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH!, 'utf8'));
  const { REVIEW_BOT_APP_ID, REVIEW_BOT_APP_SLUG, REVIEW_BOT_TOKEN } = process.env;
  if (REVIEW_BOT_APP_ID && (!REVIEW_BOT_APP_SLUG || !REVIEW_BOT_TOKEN)) {
    throw new Error('젠슈봇 설치 토큰과 앱 이름을 확인할 수 없습니다.');
  }
  const comments = REVIEW_BOT_APP_ID ? {
    login: REVIEW_BOT_APP_SLUG + '[bot]',
    api: (method: string, path: string, body?: unknown) => api(method, path, body, REVIEW_BOT_TOKEN),
  } : undefined;
  for (let attempt = 0; attempt < 16; attempt++) {
    const pr = await get('/pulls/' + report.number);
    if (pr.base.ref !== event.repository.default_branch) return;
    const result = await publishReview(report, api, runUrl, comments);
    console.log('PR #' + report.number + ' ' + report.head.slice(0, 12) + ' ' + result);
    if (result === 'blocked') { process.exitCode = 1; return; }
    if (result !== 'waiting') return;
    if (attempt < 15) await delay(30_000);
  }
  throw new Error('GitHub의 추가 머지 조건을 확인한 뒤 이 PR 번호로 리뷰를 다시 실행해 주세요.');
}

if (process.argv[2] === 'review') await review();
else if (process.argv[2] === 'publish') await publish();
else throw new Error('review 또는 publish 실행 모드가 필요합니다.');
