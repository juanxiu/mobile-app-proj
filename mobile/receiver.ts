import { createParser } from 'eventsource-parser';

export type Clip = { filename: string; uri: string; savedAt: number };
type Request = (url: string, options: {
  method?: string;
  headers: Record<string, string>;
  signal: AbortSignal;
  redirect: 'error';
  credentials: 'omit';
}) => Promise<Response>;

export function receiverOrigin(hostUri: string | undefined, port = '3000') {
  if (!hostUri) throw new Error('같은 Wi-Fi에서 맥북의 Expo 개발 서버로 앱을 열어 주세요.');
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('맥북에서 설정한 영상 서버의 포트 번호를 확인해 주세요.');
  }
  const metro = new URL(hostUri.includes('://') ? hostUri : 'http://' + hostUri);
  return new URL('https://' + metro.hostname + ':' + port).origin;
}

export class PairingExpired extends Error {}

export async function pair(request: Request, origin: string, code: string, signal: AbortSignal): Promise<string> {
  const response = await request(origin + '/pair', {
    method: 'POST', headers: { 'X-Impact-Pair-Code': code },
    redirect: 'error', credentials: 'omit', signal,
  });
  if (response.status === 409) throw new Error('맥북에서 먼저 도착한 연결 요청을 처리한 뒤 다시 시도해 주세요.');
  if (response.status === 408) throw new Error('연결 승인 시간이 지났어요. 다시 연결해 주세요.');
  if (response.status === 403) throw new Error('맥북에서 연결을 허용하지 않았어요.');
  if (!response.ok) throw new Error('맥북에서 최신 영상 서버가 실행 중인지 확인해 주세요.');
  const data = await response.json();
  if (typeof data?.token !== 'string' || !data.token) throw new Error('맥북의 연결 응답을 읽을 수 없어요.');
  return data.token;
}

function readClip(data: string, origin: string): Clip | null {
  const clip = JSON.parse(data);
  if (clip === null) return null;
  if (typeof clip?.filename !== 'string' || !/^impact-[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*\.mp4$/.test(clip.filename)
      || clip.url !== '/clips/' + clip.filename || !Number.isFinite(clip.savedAt)) {
    throw new Error('맥북이 보낸 영상 정보를 읽을 수 없어요.');
  }
  return { filename: clip.filename, uri: origin + clip.url, savedAt: clip.savedAt };
}

export async function receiveClips(
  request: Request, origin: string, token: string, signal: AbortSignal,
  onConnected: () => void, onClip: (clip: Clip | null) => void,
) {
  const response = await request(origin + '/events', {
    headers: { Authorization: 'Bearer ' + token, Accept: 'text/event-stream' },
    redirect: 'error', credentials: 'omit', signal,
  });
  if (response.status === 403) throw new PairingExpired('맥북의 연결 승인이 만료됐어요. 다시 연결해 주세요.');
  if (!response.ok || !response.headers.get('content-type')?.startsWith('text/event-stream') || !response.body) {
    throw new Error('맥북의 영상 알림을 열 수 없어요.');
  }
  const parser = createParser({
    maxBufferSize: 65536,
    onEvent: event => onClip(readClip(event.data, origin)),
    onError: error => { throw error; },
  });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  try {
    onConnected();
    while (!signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      parser.feed(decoder.decode(value, { stream: true }));
    }
  } finally {
    try { await reader.cancel(); } finally { reader.releaseLock(); }
  }
}
