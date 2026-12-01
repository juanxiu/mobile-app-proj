#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'HELP'
사용법: scripts/submit-pr.sh 'PR 제목' 본문.md

.github/PULL_REQUEST_TEMPLATE.md를 복사해 본문을 작성하고 작업 브랜치를
push한 뒤 실행하세요. 저장소의 기본 브랜치를 대상으로 PR을 열거나 기존
PR을 재사용합니다. 실제 머지되면 0으로 끝납니다. 닫힌 PR이나 현재 커밋의
리뷰 오류는 1로 끝납니다. 수정 사항을 push한 후 같은 명령을 다시 실행하세요.
HELP
}

die() { echo "$*" >&2; exit 1; }

if [[ ${1:-} == --help || ${1:-} == -h ]]; then usage; exit 0; fi
if [[ $# != 2 || -z ${1:-} ]]; then usage >&2; exit 2; fi
title=$1
body=$2

branch=$(git symbolic-ref --quiet --short HEAD) || die "작업 브랜치에서 실행하세요."
local_sha=$(git rev-parse HEAD)
repo_info=$(gh repo view --json nameWithOwner,defaultBranchRef \
  --jq '[.nameWithOwner, .defaultBranchRef.name] | @tsv')
IFS=$'\t' read -r repo base <<< "$repo_info"
[[ -n "$repo" && -n "$base" && "$branch" != "$base" ]] || die "기본 브랜치와 다른 작업 브랜치에서 실행하세요."
owner=${repo%/*}
name=${repo#*/}

# 동일 저장소·브랜치 쌍의 열린 PR을 우선한다. 끝난 PR은 같은 커밋만 재사용한다.
find_pr() {
  gh api --method GET "repos/$repo/pulls" -f head="$owner:$branch" -f base="$base" \
    -f state=all -f sort=created -f direction=desc -F per_page=100 --paginate \
    --jq '.[] | [.number, .head.sha, .state] | @tsv' | \
    awk -v sha="$local_sha" 'BEGIN { FS = OFS = "\t" }
      $3 == "open" && !active { active = $1 OFS $2 }
      $2 == sha && !same { same = $1 OFS $2 }
      END { if (active) print active; else if (same) print same }'
}

match=$(find_pr)
if [[ -z "$match" ]]; then
  [[ -f "$body" && -r "$body" && -s "$body" ]] || die "읽을 수 있는 PR 본문 파일을 지정하세요."
  root=$(git rev-parse --show-toplevel)
  template="$root/.github/PULL_REQUEST_TEMPLATE.md"
  # 사용자가 덧붙인 소제목과 코드 예시는 허용한다.
  awk 'FNR == NR { if (/^## /) heading[++n] = $0; next }
       seen < n && $0 == heading[seen + 1] { seen++ }
       END { exit !(n > 0 && seen == n) }' "$template" "$body" \
    || die "PR 본문에 .github/PULL_REQUEST_TEMPLATE.md의 섹션을 같은 순서로 채워 주세요."

  remote_sha=$(gh api graphql -f owner="$owner" -f name="$name" -f ref="refs/heads/$branch" \
    -f query='query($owner:String!, $name:String!, $ref:String!) {
      repository(owner:$owner, name:$name) { ref(qualifiedName:$ref) { target { oid } } }
    }' --jq '.data.repository.ref.target.oid // empty')
  [[ "$remote_sha" == "$local_sha" ]] || die "현재 커밋을 $repo 의 $branch 브랜치에 먼저 push하세요."
  if url=$(gh pr create --repo "$repo" --base "$base" --head "$branch" --title "$title" --body-file "$body"); then
    number=${url##*/}
  else
    # 다른 호출이 먼저 PR을 생성했거나 응답이 유실됐을 수 있다.
    match=$(find_pr)
    [[ -n "$match" ]] || die "PR 생성을 확인할 수 없습니다. 원인을 해결한 뒤 다시 실행하세요."
  fi
fi
if [[ -n "$match" ]]; then
  IFS=$'\t' read -r number pr_sha <<< "$match"
  [[ "$pr_sha" == "$local_sha" ]] || die "열린 PR의 커밋과 로컬 HEAD가 다릅니다. 브랜치를 동기화한 뒤 다시 실행하세요."
fi
[[ "$number" =~ ^[0-9]+$ ]] || die "PR 번호를 확인할 수 없습니다."

printf 'PR #%s의 머지를 기다립니다.\n' "$number"
previous=''
while true; do
  snapshot=$(gh api graphql -f owner="$owner" -f name="$name" -F number="$number" \
    -f query='query($owner:String!, $name:String!, $number:Int!) {
      repository(owner:$owner, name:$name) {
        pullRequest(number:$number) {
          state url headRefOid
          headRef { target { oid ... on Commit { status { context(name:"copilot-review") { state } } } } }
        }
      }
    }' --jq '.data.repository.pullRequest | select(. != null) |
      [.state, .url, .headRefOid, (.headRef.target.oid // "-"),
       (.headRef.target.status.context.state // "PENDING")] | @tsv') \
    || die "PR 상태 조회에 실패했습니다. 같은 명령으로 대기를 재개할 수 있습니다."
  [[ -n "$snapshot" ]] || die "PR #$number 상태를 확인할 수 없습니다."
  IFS=$'\t' read -r state url head status_sha review <<< "$snapshot"
  case "$state" in
    MERGED) echo "머지 완료 $url"; exit 0 ;;
    CLOSED) die "머지되지 않고 닫힌 PR입니다. $url" ;;
    OPEN) ;;
    *) die "알 수 없는 PR 상태입니다. $state $url" ;;
  esac
  if [[ "$head" != "$status_sha" ]]; then review=PENDING; fi
  case "$review" in
    FAILURE|ERROR) die "현재 커밋 $head 의 copilot-review 결과가 $review 입니다. PR을 확인하고 수정 커밋을 push한 뒤 다시 실행하세요. $url" ;;
  esac
  if [[ "$head $review" != "$previous" ]]; then
    printf '%s  %s  copilot-review %s\n' "$url" "$head" "$review"
    previous="$head $review"
  fi
  sleep 30
done
