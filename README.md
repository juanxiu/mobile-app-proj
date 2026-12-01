# mobile-app-proj

맥북을 블랙박스처럼 사용해 충격 전후 영상을 아이폰 Safari에서 확인하는 데모입니다. 스크립트가 충격 한 번을 재현하면 맥북은 내장 카메라로 찍은 직전 3초와 직후 3초를 MP4 한 편으로 저장합니다. 아이폰에 영상이 준비되면 **영상 재생**을 눌러 확인합니다.

충격 전후를 담은 MP4 원본의 저장 위치는 맥북의 `~/Movies/mobile-app-proj/`입니다.

## 오픈소스

| 도구 | 이 프로젝트에서 맡는 역할 |
| --- | --- |
| Node.js 24 · TypeScript 5.9.3 | 가속도 CSV를 만들고 녹화를 제어합니다. Node.js 서버가 Safari 수신 페이지를 제공하고, 저장이 끝나면 SSE로 영상 주소를 전달합니다. Safari는 HTTP 바이트 범위 요청으로 MP4를 재생합니다. [Node.js](https://github.com/nodejs/node) · [TypeScript](https://github.com/microsoft/TypeScript) |
| macimu | Python의 `IMU.from_recording()`으로 모의 3축 가속도 CSV를 재생합니다. 첫 정지 샘플과의 가속도 차이가 0.5g 이상인 순간을 충격으로 판정합니다. 데모에는 실물 센서 권한이 필요하지 않습니다. [기록·재생 예제](https://github.com/olvvier/apple-silicon-accelerometer#record-and-replay) · [라이선스](https://github.com/olvvier/apple-silicon-accelerometer/blob/main/LICENSE) |
| FFmpeg | macOS의 AVFoundation으로 내장 카메라 영상을 읽어 최근 구간을 잠시 보관합니다. 충격이 발생하면 전후 장면을 H.264 MP4 파일로 저장합니다. [카메라 입력](https://ffmpeg.org/ffmpeg-devices.html#avfoundation) · [구간 저장](https://ffmpeg.org/ffmpeg-formats.html#segment) · [라이선스](https://ffmpeg.org/legal.html) |

녹화 구간을 나누는 방식은 Android Automotive Dashcam의 이벤트 전후 녹화 설정을 참고했습니다. [Dashcam 설계](https://source.android.com/docs/automotive/hmi/dashcam#trigger-configuration)

## 맥북에서 준비하기

Node.js 24, npm, Python 3.9 이상, FFmpeg가 필요합니다. 이 프로젝트의 개발 환경은 Node.js 24.7.0과 npm 11.5.1입니다. Homebrew를 사용하는 맥에서는 다음 명령으로 준비합니다.

```sh
brew install ffmpeg
npm ci
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
```

## 아이폰에서 영상 한 편 재생하기

1. 맥북과 아이폰을 서로 통신할 수 있는 같은 Wi-Fi에 연결하고, 맥북 터미널에서 `npm start`를 실행합니다.
2. 터미널에 표시된 수신 주소 전체를 아이폰 Safari에서 엽니다. 주소가 여러 개라면 맥북 Wi-Fi의 IP 주소가 포함된 것을 사용합니다. 수신 화면 상단에 **맥북 연결됨**이 표시됩니다.
3. 맥북 터미널에서 **Enter**를 한 번 누릅니다. macOS에서 처음 카메라 접근을 요청하면 허용합니다. 충격 직전 영상이 확보되면 스크립트가 모의 충격을 한 번 발생시키고 직후 구간까지 저장합니다.
4. 아이폰에 **영상 재생**이 나타나면 눌러 재생합니다. 연결이 끊겼다가 다시 열어도 가장 최근 클립을 볼 수 있습니다. 시연이 끝나면 터미널에서 `Ctrl+C`로 서버를 종료합니다. 서버를 다시 실행하면 새 수신 주소가 발급되므로 아이폰에서 새 주소를 엽니다.

카메라 없이 같은 흐름을 확인하려면 첫 단계의 실행 명령을 `npm start -- --test-pattern`으로 바꿉니다. 영상 입력만 FFmpeg 테스트 패턴으로 교체됩니다. 카메라가 여러 개라면 `ffmpeg -f avfoundation -list_devices true -i ""`로 목록을 확인하고 `IMPACT_CAMERA=1 npm start`처럼 카메라 번호를 지정할 수 있습니다.

타입 검사는 `npm run typecheck`, 기존 PR 자동화 검사는 `npm test`로 실행합니다.

## 개발 참여

작업 브랜치에서 PR을 열면 GitHub Copilot이 변경된 코드를 검토합니다. 전용 GitHub App 젠슈봇(`juanxiu[bot]`)이 검토 결과를 PR 댓글로 게시합니다. 리뷰 댓글에서 파일 위치와 심각도, 영향, 수정 제안을 확인할 수 있습니다. 리뷰가 끝나고 `critical` 항목이 0건이며 GitHub의 필수 검사가 통과하면 해당 커밋을 `main`에 스쿼시 머지합니다. [코드 리뷰 기준](.github/review-guidelines.md)

작업 브랜치를 푸시하고 [PR 템플릿](.github/PULL_REQUEST_TEMPLATE.md)의 네 항목을 본문 파일에 채우세요. 다음 명령은 PR을 열고 실제로 머지될 때까지 기다립니다.

```sh
scripts/submit-pr.sh 'PR 제목' /path/to/pr-body.md
```

리뷰 게시와 머지 조건은 `npm test`로 검증합니다.
