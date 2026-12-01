# mobile-app-proj

프로그래밍 수업에서 아이폰으로 화면 속 코드를 촬영하고, QR로 연결한 맥북에서 편집 가능한 소스 파일을 내려받는 앱을 준비하고 있습니다. 첫 지원 환경은 아이폰과 맥북의 Safari이며, 개발 언어는 TypeScript, 서버 실행 환경은 Node.js입니다.

## 설치와 실행

Node.js 24와 npm이 필요합니다. 아래 명령은 Node.js 24.7.0과 npm 11.5.1에서 확인했습니다.

```sh
npm ci
npm start
npm run typecheck
npm test
```

`npm start`는 Node.js로 `src/index.ts`를 직접 실행해 개발 환경 준비 메시지를 출력합니다. 현재 제공하는 것은 프로젝트 기본 설정과 PR 자동화입니다. 사진 촬영과 코드 파일 전송은 기획 단계입니다.

## 개발 참여

작업 브랜치에서 PR을 열면 GitHub Copilot이 변경된 코드를 검토합니다. 전용 GitHub App 젠슈봇(`juanxiu[bot]`)이 검토 결과를 PR 댓글로 게시합니다. 리뷰 댓글에서 파일 위치와 심각도, 영향, 수정 제안을 확인할 수 있습니다. 리뷰가 끝나고 `critical` 항목이 0건이며 GitHub의 필수 검사가 통과하면 해당 커밋을 `main`에 스쿼시 머지합니다. [코드 리뷰 기준](.github/review-guidelines.md)

작업 브랜치를 푸시하고 [PR 템플릿](.github/PULL_REQUEST_TEMPLATE.md)의 네 항목을 본문 파일에 채우세요. 다음 명령은 PR을 열고 실제로 머지될 때까지 기다립니다.

```sh
scripts/submit-pr.sh 'PR 제목' /path/to/pr-body.md
```

리뷰 게시와 머지 조건은 `npm test`로 검증합니다.
