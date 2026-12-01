# mobile-app-proj

주차 중 충격이 생겼을 때 차주가 아이폰에서 그 전후 영상을 확인하는 앱을 기획하고 있습니다. 데모에서는 맥북이 차량의 빌트인 캠 역할을 합니다. 스크립트로 충격을 한 번 재현하면 맥북이 내장 카메라로 찍은 장면을 저장하고, 아이폰에서 전송받은 영상을 재생하는 흐름입니다.

## 오픈소스

| 도구 | 이 프로젝트에서 맡는 역할 | 연동 상태 |
| --- | --- | --- |
| Node.js 24 · TypeScript 5.9.3 | Node.js로 TypeScript 진입점을 실행하고 `tsc --noEmit`으로 타입을 검사합니다. [Node.js](https://github.com/nodejs/node) · [TypeScript](https://github.com/microsoft/TypeScript) | 사용 중 |
| macimu | TypeScript 스크립트가 만든 3축 가속도 CSV를 Python의 `IMU.from_recording()`으로 재생해 충격 감지에 쓸 입력을 제공합니다. 데모에서는 맥북을 직접 두드릴 필요가 없습니다. [기록·재생 예제](https://github.com/olvvier/apple-silicon-accelerometer#record-and-replay) · [MIT 라이선스](https://github.com/olvvier/apple-silicon-accelerometer/blob/main/LICENSE) | 연동 예정 |
| FFmpeg | macOS의 AVFoundation을 통해 맥북 내장 카메라 영상을 받습니다. 최근 장면을 잠시 보관했다가 충격 직전과 직후를 H.264 영상이 담긴 MP4 파일 하나로 저장할 예정입니다. [카메라 입력](https://ffmpeg.org/ffmpeg-devices.html#avfoundation) · [구간 저장](https://ffmpeg.org/ffmpeg-formats.html#segment) · [빌드 구성별 라이선스](https://ffmpeg.org/legal.html) | 연동 예정 |

## 설치와 실행

Node.js 24와 npm이 필요합니다. 아래 명령은 Node.js 24.7.0과 npm 11.5.1에서 확인했습니다.

```sh
npm ci
npm start
npm run typecheck
npm test
```

`npm start`는 현재 개발 환경 준비 메시지를 출력합니다. 위 명령으로 실행할 수 있는 범위는 프로젝트 기본 설정과 PR 자동화 테스트까지입니다.

## 개발 참여

작업 브랜치에서 PR을 열면 GitHub Copilot이 변경된 코드를 검토합니다. 전용 GitHub App 젠슈봇(`juanxiu[bot]`)이 검토 결과를 PR 댓글로 게시합니다. 리뷰 댓글에서 파일 위치와 심각도, 영향, 수정 제안을 확인할 수 있습니다. 리뷰가 끝나고 `critical` 항목이 0건이며 GitHub의 필수 검사가 통과하면 해당 커밋을 `main`에 스쿼시 머지합니다. [코드 리뷰 기준](.github/review-guidelines.md)

작업 브랜치를 푸시하고 [PR 템플릿](.github/PULL_REQUEST_TEMPLATE.md)의 네 항목을 본문 파일에 채우세요. 다음 명령은 PR을 열고 실제로 머지될 때까지 기다립니다.

```sh
scripts/submit-pr.sh 'PR 제목' /path/to/pr-body.md
```

리뷰 게시와 머지 조건은 `npm test`로 검증합니다.
