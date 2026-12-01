import { link, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const MS_PER_SECOND = 1_000;
const HLS_DURATION_TAG = '#EXTINF:';
const HLS_PROGRAM_DATE_TIME_TAG = '#EXT-X-PROGRAM-DATE-TIME:';

export type Segment = { name: string; startMs: number; endMs: number };

export type ClipRange = { segments: Segment[]; offsetSeconds: number; durationSeconds: number };

// FFmpeg atomically replaces the playlist after closing each one-second segment.
export async function readSegments(playlist: string): Promise<Segment[]> {
  const contents = await readFile(playlist, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  const segments: Segment[] = [];
  let startMs = NaN;
  let durationMs = NaN;
  for (const line of contents.split(/\r?\n/)) {
    if (line.startsWith(HLS_DURATION_TAG)) {
      durationMs = parseFloat(line.slice(HLS_DURATION_TAG.length)) * MS_PER_SECOND;
    } else if (line.startsWith(HLS_PROGRAM_DATE_TIME_TAG)) {
      startMs = Date.parse(line.slice(HLS_PROGRAM_DATE_TIME_TAG.length));
    } else if (/^frame-\d+\.ts$/.test(line) && Number.isFinite(startMs) && durationMs > 0) {
      segments.push({ name: line, startMs, endMs: startMs + durationMs });
      startMs = NaN;
      durationMs = NaN;
    }
  }
  return segments;
}

export function selectClipRange(segments: Segment[], startMs: number, endMs: number): ClipRange {
  if (segments.length && segments[0].startMs > startMs) {
    throw new Error('충격 직전 영상이 임시 보관 구간을 벗어났습니다.');
  }
  const selected = segments.filter(segment => segment.endMs > startMs && segment.startMs < endMs);
  if (!selected.length) throw new Error('충격 시각에 해당하는 영상이 없습니다.');
  return {
    segments: selected,
    offsetSeconds: (startMs - selected[0].startMs) / MS_PER_SECOND,
    durationSeconds: (endMs - startMs) / MS_PER_SECOND,
  };
}

export async function writeClipInputs(work: string, snapshot: string, segments: Segment[]) {
  // Hard links keep the selected files available while FFmpeg rotates the buffer.
  for (const { name } of segments) {
    await link(join(work, name), join(snapshot, name));
  }
  const manifest = segments.map(({ name }) => `file '${name}'\n`).join('');
  const manifestPath = join(snapshot, 'inputs.txt');
  await writeFile(manifestPath, manifest);
  return manifestPath;
}
