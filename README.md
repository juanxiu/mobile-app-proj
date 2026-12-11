# mobile-app-proj

맥북 카메라가 촬영한 충격 전후 장면을 아이폰에서 확인하는 프로젝트입니다. 맥북이 모의 충격 전후 3초씩을 MP4로 저장하면 **React Native 앱**이 새 영상을 알려 주고 앱 안에서 재생합니다. 1차 발표에서는 Safari 수신 페이지로 시연했습니다.

## React Native 앱 실행

아이폰에 App Store의 **Expo Go**를 설치하거나 SDK 58을 지원하는 버전으로 업데이트합니다. 맥과 아이폰을 같은 Wi-Fi 또는 아이폰 개인용 핫스팟에 연결합니다. 처음 사용하는 맥은 아래 **맥북에서 준비하기**와 **아이폰용 HTTPS 인증서 준비**를 먼저 진행합니다. 로컬 네트워크 접근 권한은 Expo Go에서 허용합니다.

1. 저장소 루트에서 `npm --prefix mobile ci`로 앱 패키지를 한 번 설치합니다.
2. 맥 터미널 한 곳에서 `npm start`로 영상 서버를 실행합니다. 카메라 없이 시연할 때는 `npm start -- --test-pattern`을 실행합니다.
3. 같은 폴더에서 터미널을 하나 더 열어 `npm run iphone`을 실행하고 Expo Go로 프로젝트를 엽니다. 처음 실행할 때는 Expo 터미널의 QR을 이용할 수 있고, 다시 실행할 때는 같은 주소의 최근 프로젝트를 선택할 수 있습니다. 이 명령은 서버 인증서에 등록된 맥의 호스트와 포트를 앱에 전달합니다.
4. 아이폰에서 **맥북 연결**을 누릅니다. 첫 번째 터미널과 앱에 뜬 여섯 자리가 같으면 터미널에 `y`를 입력하고 Enter를 누릅니다. 확인 번호는 입력할 필요가 없습니다.
5. 앱에 **맥북 연결됨**이 보이면 첫 번째 터미널에서 Enter를 한 번 더 누릅니다. 앱의 **최근 영상**에서 재생을 누르면 iOS 기본 플레이어로 충격 전후 장면을 볼 수 있습니다. 앱을 완전히 종료하거나 서버를 재시작하면 다시 연결합니다.

모바일 소스는 [mobile/App.tsx](mobile/App.tsx)에서 시작합니다. 앱은 전경에서 SSE로 최신 영상 정보를 받고, 네이티브 플레이어가 승인된 읽기 토큰으로 MP4를 요청합니다. Expo Go에서 이 프로젝트를 실행할 때 앱스토어 배포나 Xcode 빌드는 필요하지 않습니다. 앱 검증 명령은 `npm --prefix mobile run typecheck`, `npm --prefix mobile test`, `npm --prefix mobile run export:ios`입니다.

## 시스템 아키텍처

실기기 데모에서는 **아이폰이 개인용 핫스팟을 열고 맥북이 그 Wi-Fi에 연결**됐습니다. 아이폰 Safari는 핫스팟이 맥북에 할당한 IP 주소로 접속합니다. 맥북의 Node.js 서버가 HTTPS로 수신 페이지와 영상 알림, MP4를 제공합니다.

```mermaid
flowchart TB
    accTitle: 맥북에서 충격 전후 영상을 저장하고 아이폰에서 재생하는 흐름
    accDescr: 맥북의 녹화기가 카메라 영상과 충격 시각으로 MP4를 저장한다. Node.js 서버가 아이폰 Safari에 영상 주소를 알리면 Safari가 영상 데이터를 요청해 재생한다.

    subgraph mac["맥북"]
        camera["내장 카메라"] --> buffer["FFmpeg · 최근 영상 보관"]
        csv["모의 가속도 CSV"] --> detect["macimu · 충격 감지"]
        buffer -->|영상 조각| clip["충격 전후 3초씩 MP4로 저장"]
        detect -->|충격 시각| clip
        clip --> server["Node.js HTTPS 서버"]
    end

    subgraph phone["아이폰 · React Native / Safari"]
        inbox["새 영상 표시"] -->|재생 버튼| player["영상 재생"]
    end

    server -.->|SSE · 영상 주소| inbox
    player -->|Range · 필요한 바이트 요청| server
    server -->|206 · MP4 구간 응답| player

    style mac fill:transparent,stroke:#87999b
    style phone fill:transparent,stroke:#87999b
    classDef result fill:#195c55,stroke:#4e8981,color:#ffffff
    class clip,player result
```

**영상 저장 위치**는 맥북의 `~/Movies/mobile-app-proj/`입니다. 서버를 다시 시작하면 이 폴더에서 가장 최근에 저장한 MP4를 찾습니다.

### 기기 간 통신

네이티브 앱에서 연결을 요청하면 아이폰과 맥 터미널에 확인 번호 여섯 자리가 표시됩니다. 두 번호가 같으면 맥에서 1분 안에 `y`와 Enter를 입력해 승인합니다. `n`은 요청을 거절합니다. 맥은 승인한 앱에 읽기용 토큰을 발급하고 앱은 HTTPS 요청의 `Authorization: Bearer <토큰>` 헤더로 새 영상 알림과 MP4를 받습니다. 서버를 새로 실행하면 토큰이 바뀝니다.

1. **수신 화면을 엽니다.** 데모에서는 맥 터미널에 표시된 HTTPS 주소 전체를 QR로 옮겨 아이폰 Safari에서 열었습니다. 맥북은 주소에 담긴 연결 키를 확인하고 세션 쿠키를 설정한 뒤, 키가 없는 수신 페이지(`/`)로 이동시킵니다.
2. **Safari가 새 영상을 기다립니다.** Safari는 `GET /events`로 연결을 열어 둡니다. 화면에 **맥북 연결됨**이 뜨면 알림을 받을 준비가 된 상태입니다. 맥북이 충격 전후 영상을 저장하면 이 연결로 영상 주소와 저장 시각을 보냅니다. 이 방식이 서버 전송 이벤트(SSE)입니다.
3. **아이폰에서 영상을 재생합니다.** Safari는 알림에 담긴 `/clips/<파일명>` 주소로 필요한 바이트 범위(`Range`)를 요청하고, 맥북은 `206 Partial Content`로 해당 MP4 구간을 돌려줍니다. Safari는 미리 영상 정보를 읽을 수 있고, 사용자가 **영상 재생**을 누르면 충격 전후 6초를 보여 줍니다.

## 오픈소스

| 도구 | 이 프로젝트에서 맡는 역할 |
| --- | --- |
| p-memoize | 같은 영상의 재생 버튼을 연달아 눌러도 진행 중인 재생 시작 요청을 공유합니다. `cache: false`로 완료된 결과를 남기지 않아 실패 직후 다시 누를 수 있습니다. 맥 서버가 시작할 때 esbuild로 묶어 핫스팟 안에서 제공합니다. [p-memoize](https://github.com/sindresorhus/p-memoize/tree/v8.0.0) |
| Node.js 24 · TypeScript 5.9.3 | 가속도 CSV를 만들고 녹화를 제어합니다. Node.js 서버가 Safari 수신 페이지를 제공하고, 저장이 끝나면 SSE로 영상 주소를 전달합니다. Safari는 HTTP 바이트 범위 요청으로 MP4를 재생합니다. [Node.js](https://github.com/nodejs/node) · [TypeScript](https://github.com/microsoft/TypeScript) |
| macimu | Python의 `IMU.from_recording()`으로 모의 3축 가속도 CSV를 재생합니다. 첫 정지 샘플과의 가속도 차이가 0.5g 이상인 순간을 충격으로 판정합니다. 데모에는 실물 센서 권한이 필요하지 않습니다. [기록·재생 예제](https://github.com/olvvier/apple-silicon-accelerometer#record-and-replay) · [라이선스](https://github.com/olvvier/apple-silicon-accelerometer/blob/main/LICENSE) |
| FFmpeg | macOS의 AVFoundation으로 내장 카메라 영상을 읽어 최근 구간을 잠시 보관합니다. 충격이 발생하면 전후 장면을 H.264 MP4 파일로 저장합니다. [카메라 입력](https://ffmpeg.org/ffmpeg-devices.html#avfoundation) · [구간 저장](https://ffmpeg.org/ffmpeg-formats.html#segment) · [라이선스](https://ffmpeg.org/legal.html) |

녹화 구간을 나누는 방식은 Android Automotive Dashcam의 이벤트 전후 녹화 설정을 참고했습니다. [Dashcam 설계](https://source.android.com/docs/automotive/hmi/dashcam#trigger-configuration)

## 맥북에서 준비하기

Node.js 24, npm, Python 3.9 이상, FFmpeg가 필요합니다. 이 프로젝트의 개발 환경은 Node.js 24.7.0과 npm 11.5.1입니다. Homebrew를 사용하는 맥에서는 다음 명령으로 준비합니다.

```sh
brew install ffmpeg mkcert
npm ci
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
```

### 아이폰용 HTTPS 인증서 준비

먼저 맥북을 아이폰의 개인용 핫스팟에 연결하거나, 두 기기를 서로 통신할 수 있는 같은 Wi-Fi에 연결합니다. 그 상태에서 맥 터미널의 다음 명령으로 프로젝트 전용 인증기관(CA)과 서버 인증서를 만듭니다. `en0`은 맥의 Wi-Fi 인터페이스입니다. 기기마다 다를 수 있으니 `networksetup -listallhardwareports`에서 Wi-Fi의 `Device`를 확인하세요. [mkcert 사용법](https://github.com/FiloSottile/mkcert#mobile-devices)

```sh
tls_dir="$HOME/.config/mobile-app-proj/tls"
ca_dir="$HOME/.config/mobile-app-proj/ca"
install -d -m 700 "$tls_dir" "$ca_dir"
wifi_ip=$(ipconfig getifaddr en0)
mac_name=$(scutil --get LocalHostName)
test -n "$wifi_ip" && CAROOT="$ca_dir" mkcert \
  -cert-file "$tls_dir/server.pem" -key-file "$tls_dir/server-key.pem" \
  "$wifi_ip" "$mac_name.local" localhost 127.0.0.1 ::1
openssl x509 -in "$ca_dir/rootCA.pem" -outform DER -out "$tls_dir/mobile-app-proj-ca.cer"
```

1. Finder에서 `~/.config/mobile-app-proj/tls/mobile-app-proj-ca.cer`만 선택해 AirDrop으로 본인의 아이폰에 보냅니다. 두 개인 키(`rootCA-key.pem`, `server-key.pem`)는 맥에 보관합니다.
2. 아이폰에서 **설정 → 프로필이 다운로드됨 → 설치**를 누릅니다. 이어서 **설정 → 일반 → 정보 → 인증서 신뢰 설정**에서 방금 설치한 루트 인증서의 전체 신뢰를 켭니다. 이 데모에서는 아이폰에만 신뢰를 설정하면 됩니다. [Apple의 프로필 설치 안내](https://support.apple.com/ko-kr/102400) · [루트 인증서 신뢰 설정](https://support.apple.com/ko-kr/102390)

서버는 `~/.config/mobile-app-proj/tls`의 `server.pem`과 `server-key.pem`을 읽습니다. 다른 폴더에 준비했다면 `IMPACT_TLS_DIR`로 지정하세요. Wi-Fi IP가 바뀌면 같은 CA 폴더로 새 IP의 서버 인증서를 발급하고 앱을 재시작합니다. 데모가 끝나면 아이폰 **설정 → 일반 → VPN 및 기기 관리**에서 설치한 인증서 프로필을 제거할 수 있습니다.

## Safari에서 영상 한 편 재생하기

1. 맥북이 인증서를 준비할 때 사용한 핫스팟 또는 Wi-Fi에 연결돼 있는지 확인하고, 터미널에서 `npm start`를 실행합니다.
2. 터미널에 표시된 `https://` 수신 주소 전체를 아이폰 Safari에서 엽니다. 주소가 여러 개라면 맥북 Wi-Fi의 IP 주소가 포함된 것을 사용합니다. 인증서 경고 없이 수신 화면 상단에 **맥북 연결됨**이 표시되는지 확인합니다.
3. 맥북 터미널에서 **Enter**를 한 번 누릅니다. macOS에서 처음 카메라 접근을 요청하면 허용합니다. 충격 직전 영상이 확보되면 스크립트가 모의 충격을 한 번 발생시키고 직후 구간까지 저장합니다.
4. 아이폰에 **영상 재생**이 나타나면 눌러 재생합니다. 연결이 끊겼다가 다시 열어도 가장 최근 클립을 볼 수 있습니다. 시연이 끝나면 터미널에서 `Ctrl+C`로 서버를 종료합니다. 서버를 다시 실행하면 새 수신 주소가 발급되므로 아이폰에서 새 주소를 엽니다.

Safari는 마지막으로 본 영상의 파일명과 재생 위치를 아이폰의 `localStorage`에 저장합니다. 같은 HTTPS 주소(IP와 포트)에서 수신 페이지를 다시 열고 **영상 재생**을 누르면 보던 지점에서 이어집니다. 새 영상과 끝까지 본 영상은 처음부터 재생합니다. MP4 원본은 맥북에 있습니다.

카메라 없이 같은 흐름을 확인하려면 첫 단계의 실행 명령을 `npm start -- --test-pattern`으로 바꿉니다. 영상 입력만 FFmpeg 테스트 패턴으로 교체됩니다. 카메라가 여러 개라면 `ffmpeg -f avfoundation -list_devices true -i ""`로 목록을 확인하고 `IMPACT_CAMERA=1 npm start`처럼 카메라 번호를 지정할 수 있습니다.

타입 검사는 `npm run typecheck`, HTTPS 세션과 PR 자동화 검사는 `npm test`로 실행합니다.

## 개발 참여

작업 브랜치에서 PR을 열면 GitHub Copilot이 변경된 코드를 검토합니다. 전용 GitHub App 젠슈봇(`juanxiu[bot]`)이 검토 결과를 PR 댓글로 게시합니다. 리뷰 댓글에서 파일 위치와 심각도, 영향, 수정 제안을 확인할 수 있습니다. 리뷰가 끝나고 `critical` 항목이 0건이며 GitHub의 필수 검사가 통과하면 해당 커밋을 `main`에 스쿼시 머지합니다. [코드 리뷰 기준](.github/review-guidelines.md)

작업 브랜치를 푸시하고 [PR 템플릿](.github/PULL_REQUEST_TEMPLATE.md)의 네 항목을 본문 파일에 채우세요. 다음 명령은 PR을 열고 실제로 머지될 때까지 기다립니다.

```sh
scripts/submit-pr.sh 'PR 제목' /path/to/pr-body.md
```

리뷰 게시와 머지 조건은 `npm test`로 검증합니다.
