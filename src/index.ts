import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { replayImpact } from './impact.ts';
import { startReceiver } from './receiver.ts';
import { startRecorder } from './recorder.ts';
import { loadReceiverTls } from './receiver-tls.ts';

async function main() {
  const args = process.argv.slice(2);
  if (args.some(arg => arg !== '--test-pattern')) {
    throw new Error('사용법: npm start 또는 npm start -- --test-pattern');
  }
  const testPattern = args.includes('--test-pattern');
  const directory = process.env.IMPACT_OUTPUT_DIR || join(homedir(), 'Movies', 'mobile-app-proj');
  const python = process.env.IMPACT_PYTHON || fileURLToPath(new URL('../.venv/bin/python', import.meta.url));
  const host = process.env.IMPACT_HOST || '0.0.0.0';
  const port = Number(process.env.IMPACT_PORT ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('IMPACT_PORT 값을 확인해 주세요.');
  const token = randomBytes(24).toString('hex');
  const tlsDirectory = process.env.IMPACT_TLS_DIR || join(homedir(), '.config', 'mobile-app-proj', 'tls');
  const { cert, key, addresses } = await loadReceiverTls(tlsDirectory, host);
  const receiver = await startReceiver({
    directory, host, port, token, tls: { cert, key },
    onPairRequest(code) {
      console.log(`아이폰 연결 요청 · 확인 번호 ${code}. 아이폰 화면의 번호가 같으면 y, 거절하려면 n을 입력하고 Enter를 누르세요.`);
    },
  });
  console.log('같은 Wi-Fi에 연결한 아이폰의 Safari에서 수신 주소를 여세요.');
  for (const address of addresses) {
    const name = address.includes(':') ? `[${address}]` : address;
    console.log(`https://${name}:${receiver.port}/?key=${token}`);
  }

  const controller = new AbortController();
  const terminal = createInterface({ input: process.stdin });
  let capture: Promise<void> | undefined;
  async function recordEvent() {
    console.log(testPattern ? '테스트 영상으로 녹화를 준비합니다.' : '맥북 카메라를 열고 충격 전 영상을 확보합니다.');
    const recorder = await startRecorder({
      outputDir: directory, testPattern, signal: controller.signal,
      cameraDevice: process.env.IMPACT_CAMERA, ffmpegPath: process.env.IMPACT_FFMPEG,
    });
    try {
      console.log('모의 가속도 데이터를 재생합니다.');
      const occurredAtMs = await replayImpact(python, controller.signal);
      console.log('충격을 감지했습니다. 직후 장면까지 저장합니다.');
      const clip = await recorder.capture(occurredAtMs);
      if (controller.signal.aborted) return;
      receiver.publish(clip.filename);
      console.log(`영상 준비 완료: ${join(directory, clip.filename)}`);
    } finally {
      await recorder.close();
    }
  }

  function stop() {
    if (controller.signal.aborted) return;
    controller.abort();
    terminal.close();
    void receiver.close().catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  console.log('아이폰 화면을 열었으면 이 터미널에서 Enter를 누르세요. 종료는 Ctrl+C입니다.');
  terminal.on('line', (line) => {
    const answer = line.trim().toLowerCase();
    if (receiver.awaitingPairing) {
      if (answer === 'y' || answer === 'n') {
        receiver.confirmPairing(answer === 'y');
        console.log(answer === 'y' ? '아이폰 연결을 승인했습니다.' : '아이폰 연결을 거절했습니다.');
      } else {
        console.log('연결 요청을 승인하려면 y, 거절하려면 n을 입력하세요.');
      }
      return;
    }
    if (answer || capture || controller.signal.aborted) return;
    capture = recordEvent().catch(error => {
      if (!controller.signal.aborted) console.error(`녹화 실패: ${error.message}`);
    }).finally(() => { capture = undefined; });
  });
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
