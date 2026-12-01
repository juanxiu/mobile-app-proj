import type { Finding } from './copilot.ts';

export type ReviewReport = { number: number; head: string; base: string; baseRef?: string; complete: boolean; findings: Finding[]; reason?: string };
type Api = (method: string, path: string, body?: unknown) => Promise<any>;
type CommentPublisher = { api: Api; login: string };
type Outcome = 'merged' | 'blocked' | 'stale' | 'draft' | 'waiting';

// Indent every untrusted line as literal Markdown code, including blank lines.
// Break mentions explicitly so copies of the rendered text do not notify users.
function detailPages(text: string): string[] {
  const pages: string[] = [];
  let page = '';
  const normalized = text.replace(/\r\n?/g, '\n').replace(/@/g, '@\u200b')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '');
  for (const line of normalized.split('\n')) {
    // Keep a single long line below GitHub's limit without splitting a Unicode character.
    for (const part of line.match(/[\s\S]{1,12000}/gu) ?? ['']) {
      if (page.length + part.length > 58000) {
        pages.push(page);
        page = '';
      }
      page += '    ' + part + '\n';
    }
  }
  pages.push(page);
  return pages;
}

async function* pages(api: Api, path: string): AsyncGenerator<any> {
  for (let page = 1; ; page++) {
    const items = await api('GET', `${path}?per_page=100&page=${page}`);
    if (!Array.isArray(items) || items.length > 100) throw new Error('GitHub 목록 응답을 확인할 수 없습니다.');
    yield* items;
    if (items.length < 100) return;
  }
}

async function publishComments({ api, login }: CommentPublisher, number: number, marker: string, header: string, details: string) {
  const path = `/issues/${number}/comments`;
  const title = login === 'github-actions[bot]' ? 'GitHub Copilot 코드 리뷰' : '젠슈봇 코드 리뷰';
  const existing = new Map<number, { id: number; body: string }>();
  const prefix = `<!-- ${marker} part=`;
  for await (const comment of pages(api, path)) {
    if (comment?.user?.login !== login || comment?.user?.type !== 'Bot' ||
        !Number.isSafeInteger(comment.id) || typeof comment.body !== 'string' || !comment.body.startsWith(prefix)) continue;
    const match = /^(\d+) -->\n/.exec(comment.body.slice(prefix.length));
    if (match) existing.set(Number(match[1]), comment);
  }
  const parts = detailPages(details);
  for (let i = 0; i < parts.length; i++) {
    const part = i + 1;
    const counter = parts.length > 1 ? ` · ${part}/${parts.length}` : '';
    const body = `${prefix}${part} -->\n## ${title}${counter}\n\n${header}\n\n${parts[i]}`;
    const previous = existing.get(part);
    if (!previous) await api('POST', path, { body });
    else if (previous.body !== body) await api('PATCH', `/issues/comments/${previous.id}`, { body });
    existing.delete(part);
  }
  for (const [part, previous] of existing) {
    const body = `${prefix}${part} -->\n이 부분의 이전 리뷰 내용은 같은 커밋의 최신 GitHub Copilot 리뷰로 대체되었습니다.`;
    if (previous.body !== body) await api('PATCH', `/issues/comments/${previous.id}`, { body });
  }
}

async function changesRequested(api: Api, pull: string): Promise<boolean> {
  // GitHub returns reviews chronologically. A later ordinary comment does not
  // supersede the same reviewer's approval or request for changes.
  const decisions = new Map<string, string>();
  for await (const review of pages(api, `${pull}/reviews`)) {
    if (['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review?.state)) {
      if (typeof review.user?.login !== 'string') {
        if (review.state === 'CHANGES_REQUESTED') return true;
      } else {
        decisions.set(review.user.login, review.state);
      }
    }
  }
  return [...decisions.values()].includes('CHANGES_REQUESTED');
}

async function publishStatus(api: Api, head: string, state: string, description: string, runUrl: string) {
  const context = 'copilot-review';
  // GitHub lists individual statuses newest first. An older matching entry
  // must not hide a more recent, different result for the same context.
  for await (const status of pages(api, `/commits/${head}/statuses`)) {
    if (status?.context?.toLowerCase() !== context) continue;
    if (status.creator?.login === 'github-actions[bot]' && status.creator?.type === 'Bot' &&
        status.state === state && status.description === description && status.target_url === runUrl) return;
    break;
  }
  await api('POST', `/statuses/${head}`, { context, state, description, target_url: runUrl });
}

export async function publishReview(report: ReviewReport, api: Api, runUrl: string,
  comments: CommentPublisher = { api, login: 'github-actions[bot]' }): Promise<Outcome> {
  const { number, head, base } = report;
  if (!Number.isSafeInteger(number) || number < 1 || !/^[a-f\d]{40}$/.test(head) || !/^[a-f\d]{40}$/.test(base)) {
    throw new Error('리뷰 대상 PR 번호 또는 커밋 SHA가 올바르지 않습니다.');
  }
  const pull = `/pulls/${number}`;
  const marker = `copilot-review pr=${number} head=${head}`;
  const revisions = `검토한 head \`${head}\`, base \`${base}\`.`;
  let baseRef = report.baseRef;
  async function current() {
    const pr = await api('GET', pull);
    if (pr?.state !== 'open') return undefined;
    if (pr.head?.sha !== head || pr.base?.sha !== base || (baseRef !== undefined && baseRef !== pr.base?.ref)) {
      await publishComments(comments, number, `${marker} stale-base=${base}`, revisions,
        '검토 후 PR의 head 또는 base가 변경되었습니다. 최신 커밋 조합을 다시 검토해야 합니다.');
      return undefined;
    }
    baseRef ??= pr.base?.ref;
    if (typeof pr.draft !== 'boolean') throw new Error('PR의 초안 상태를 확인할 수 없습니다.');
    return pr;
  }
  const initial = await current();
  if (!initial) return 'stale';

  const critical = report.findings.some(f => f.severity === 'critical');
  const state = report.complete !== true ? 'error' : critical ? 'failure' : 'success';
  const description = state === 'error' ? '리뷰 미완료' : critical ? 'Critical 의견으로 병합 차단' : '검토 완료 · Critical 의견 없음';
  const summary = `**${description}** · 발견 ${report.findings.length}건. ${revisions}`;
  const entries = report.findings.map(f => [
    `[${f.severity.toUpperCase()}] ${f.path}${f.line === null ? '' : ':' + f.line}`,
    `문제: ${f.problem}`, `영향: ${f.impact}`, `제안: ${f.suggestion}`,
  ].join('\n'));
  if (!report.complete) entries.unshift(report.reason || '전체 변경에 대한 검토를 완료하지 못했습니다.');
  await publishComments(comments, number, marker, summary, entries.join('\n\n') || '발견된 문제가 없습니다.');

  const latest = await current();
  if (!latest) return 'stale';
  await publishStatus(api, head, state, description, runUrl);
  if (initial.draft || latest.draft) return 'draft';
  if (state !== 'success') return 'blocked';
  if (await changesRequested(api, pull)) return 'waiting';
  const ready = await current();
  if (!ready) return 'stale';
  if (ready.draft) return 'draft';
  if (ready.mergeable === false || ['dirty', 'behind', 'blocked'].includes(ready.mergeable_state)) return 'waiting';
  try {
    // REST conditionally merges the exact head. Strict protection on the base
    // branch supplies the server-side check for a concurrent base update.
    const result = await api('PUT', `${pull}/merge`, { sha: head, merge_method: 'squash' });
    return result?.merged === true ? 'merged' : 'waiting';
  } catch (error) {
    const http = error as { status?: number; response?: { status?: number } } | null;
    const status = http?.status ?? http?.response?.status;
    if (status !== 405 && status !== 409) throw error;
    const rechecked = await current();
    if (!rechecked) return 'stale';
    return rechecked.draft ? 'draft' : 'waiting';
  }
}
