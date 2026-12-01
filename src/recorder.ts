import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { link, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const PRE_ROLL_MS = 3_000;
const POST_ROLL_MS = 3_000;

type Segment = { name: string; start: number; end: number };
export type RecordedClip = { filename: string; occurredAt: string };
type RecorderOptions = {
  outputDir: string;
  testPattern?: boolean;
  cameraDevice?: string;
  ffmpegPath?: string;
  signal?: AbortSignal;
};

// FFmpeg atomically replaces the playlist after closing each one-second segment.
async function readSegments(playlist: string): Promise<Segment[]> {
  const contents = await readFile(playlist, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  const segments: Segment[] = [];
  let start = NaN;
  let duration = NaN;
  for (const line of contents.split(/\r?\n/)) {
    if (line.startsWith('#EXTINF:')) duration = parseFloat(line.slice(8)) * 1000;
    else if (line.startsWith('#EXT-X-PROGRAM-DATE-TIME:')) start = Date.parse(line.slice(25));
    else if (/^frame-\d+\.ts$/.test(line) && Number.isFinite(start) && duration > 0) {
      segments.push({ name: line, start, end: start + duration });
      start = duration = NaN;
    }
  }
  return segments;
}

function runFfmpeg(command: string, args: string[], cwd: string) {
  const child = spawn(command, ['-nostdin', '-hide_banner', '-loglevel', 'error', ...args], {
    cwd, stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (message: string) => {
    stderr = (stderr + message).slice(-4096);
  });
  const done = new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg (${code ?? signal}): ${stderr.trim() || '영상 처리가 중단됐습니다.'}`));
    });
  });
  function stop() {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), 2000).unref();
    child.once('close', () => clearTimeout(timer));
  }
  return { done, stop };
}

export async function startRecorder(options: RecorderOptions) {
  const { testPattern = false, cameraDevice = '0', ffmpegPath = 'ffmpeg', signal } = options;
  const outputDir = resolve(options.outputDir);
  signal?.throwIfAborted();
  await mkdir(outputDir, { recursive: true, mode: 0o700 });
  const work = await mkdtemp(join(tmpdir(), 'impact-camera-'));
  const input = testPattern
    ? ['-re', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30']
    : ['-f', 'avfoundation', '-framerate', '30', '-i', `${cameraDevice}:none`];
  const camera = runFfmpeg(ffmpegPath, [
    ...input, '-an', '-vf', 'fps=30,scale=min(1280\\,iw):-2', '-c:v', 'libx264',
    '-preset', 'ultrafast', '-tune', 'zerolatency', '-pix_fmt', 'yuv420p',
    '-g', '30', '-sc_threshold', '0', '-f', 'hls', '-hls_time', '1',
    '-hls_list_size', '12', '-hls_delete_threshold', '2',
    '-hls_flags', 'delete_segments+temp_file+independent_segments+program_date_time',
    '-hls_segment_filename', 'frame-%09d.ts', 'live.m3u8',
  ], work);
  let cameraFailure: Error | undefined;
  camera.done.then(
    () => { cameraFailure = new Error('카메라 녹화가 종료됐습니다.'); },
    (error: Error) => { cameraFailure = error; },
  );
  let conversion: ReturnType<typeof runFfmpeg> | undefined;
  let pending: Promise<RecordedClip> | undefined;
  let closing: Promise<void> | undefined;
  function checkCamera() {
    signal?.throwIfAborted();
    if (closing) throw new Error('녹화를 종료했습니다.');
    if (cameraFailure) throw cameraFailure;
  }
  async function waitForSegments(ready: (segments: Segment[]) => boolean, timeoutMs: number) {
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
      checkCamera();
      const segments = await readSegments(join(work, 'live.m3u8'));
      if (segments.length && ready(segments)) return segments;
      await delay(100);
    }
    throw new Error('카메라 프레임이 제시간에 도착하지 않았습니다. 영상 입력과 카메라 권한을 확인하세요.');
  }
  async function save(trigger: number): Promise<RecordedClip> {
    const start = trigger - PRE_ROLL_MS;
    const end = trigger + POST_ROLL_MS;
    const segments = await waitForSegments((list) => list.at(-1)!.end >= end, POST_ROLL_MS + 12_000);
    if (segments[0].start > start) throw new Error('충격 직전 영상이 임시 보관 구간을 벗어났습니다.');
    const selected = segments.filter(segment => segment.end > start && segment.start < end);
    if (!selected.length) throw new Error('충격 시각에 해당하는 영상이 없습니다.');
    const occurredAt = new Date(trigger).toISOString();
    const filename = `impact-${occurredAt.replace(/[:.]/g, '-')}-${randomUUID()}.mp4`;
    const partial = join(outputDir, `.${filename}.partial.mp4`);
    const snapshot = await mkdtemp(join(work, 'clip-'));
    try {
      // Pin the selected files while the camera rotates its rolling buffer.
      await Promise.all(selected.map(({ name }) => link(join(work, name), join(snapshot, name))));
      const manifest = selected.map(({ name }) => `file '${name}'\n`).join('');
      await writeFile(join(snapshot, 'inputs.txt'), manifest);
      checkCamera();
      conversion = runFfmpeg(ffmpegPath, [
        '-f', 'concat', '-i', 'inputs.txt', '-ss', ((start - selected[0].start) / 1000).toFixed(3),
        '-t', String((PRE_ROLL_MS + POST_ROLL_MS) / 1000), '-an', '-c:v', 'libx264',
        '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', partial,
      ], snapshot);
      await conversion.done;
      checkCamera();
      await rename(partial, join(outputDir, filename));
      return { filename, occurredAt };
    } finally {
      conversion = undefined;
      await Promise.all([rm(snapshot, { recursive: true, force: true }), rm(partial, { force: true })]);
    }
  }
  function capture(occurredAtMs: number) {
    if (pending) return Promise.reject(new Error('이전 충격 영상을 저장하고 있습니다.'));
    pending = save(occurredAtMs).finally(() => { pending = undefined; });
    return pending;
  }
  function close() {
    if (!closing) {
      signal?.removeEventListener('abort', onAbort);
      camera.stop();
      conversion?.stop();
      closing = Promise.allSettled([camera.done, pending]).then(() => rm(work, { recursive: true, force: true }));
    }
    return closing;
  }
  function onAbort() { void close().catch(() => {}); }
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    await waitForSegments((list) =>
      list.at(-1)!.end - list[0].start >= PRE_ROLL_MS && list[0].start <= Date.now() - PRE_ROLL_MS,
    30_000);
    return { capture, close };
  } catch (error) {
    await close();
    throw error;
  }
}
