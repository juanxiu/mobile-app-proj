import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const REPLAY_SCRIPT_PATH = fileURLToPath(new URL('../scripts/replay-impact.py', import.meta.url));
const REPLAY_TIMEOUT_MS = 10_000;
const MAX_DATE_TIMESTAMP_MS = 8.64e15;

/** Return the detected impulse time in Unix milliseconds. */
export async function replayImpact(python: string, signal?: AbortSignal): Promise<number> {
  signal?.throwIfAborted();
  const directory = await mkdtemp(join(tmpdir(), 'impact-replay-'));
  try {
    const recording = join(directory, 'impact.csv');
    const samples = [
      't,sensor,x,y,z',
      '0.00,accel,0.00,0.00,-1.00',
      '1.99,accel,0.00,0.00,-1.00',
      '2.00,accel,0.80,0.00,-1.00',
      '2.01,accel,0.20,0.00,-1.00',
      '2.02,accel,0.00,0.00,-1.00',
    ];
    await writeFile(recording, samples.join('\n') + '\n');
    const { stdout } = await execute(python, [REPLAY_SCRIPT_PATH, recording], { signal, timeout: REPLAY_TIMEOUT_MS });
    const detectedAtMs = Number(stdout.trim());
    if (!Number.isSafeInteger(detectedAtMs) || detectedAtMs <= 0 || detectedAtMs > MAX_DATE_TIMESTAMP_MS) {
      throw new Error('충격 재생 프로그램이 유효한 감지 시각을 반환하지 않았습니다.');
    }
    return detectedAtMs;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT' &&
        'path' in error && error.path === python) {
      throw new Error(`Python 실행 파일을 찾을 수 없습니다 (${python}). README의 가상 환경 설치 단계를 확인하세요.`, { cause: error });
    }
    throw error;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
