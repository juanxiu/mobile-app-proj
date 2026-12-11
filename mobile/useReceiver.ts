import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import Constants from 'expo-constants';
import { getRandomValues } from 'expo-crypto';
import { fetch } from 'expo/fetch';
import { pair, PairingExpired, receiveClips, receiverOrigin, type Clip } from './receiver';

type Phase = 'idle' | 'pairing' | 'connecting' | 'waiting' | 'disconnected' | 'error';
type Session = { origin: string; token: string };

function describe(error: unknown) {
  if (error instanceof Error && /[가-힣]/.test(error.message)) return error.message;
  return '맥북 영상 서버, 같은 Wi-Fi 연결, 아이폰의 로컬 네트워크 권한과 인증서 신뢰 설정을 확인해 주세요.';
}

export function useReceiver() {
  const [phase, setPhase] = useState<Phase>('idle');
  const [pairCode, setPairCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clip, setClip] = useState<Clip | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [foreground, setForeground] = useState(AppState.currentState !== 'background');
  const pending = useRef<AbortController | null>(null);

  useEffect(() => {
    const listener = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => {
      listener.remove();
      pending.current?.abort();
      pending.current = null;
    };
  }, []);

  useEffect(() => {
    if (!session || !foreground) return;
    const stream = new AbortController();
    setPhase('connecting');
    setError(null);
    void receiveClips(fetch, session.origin, session.token, stream.signal, () => {
      if (!stream.signal.aborted) setPhase('waiting');
    }, latest => {
      if (!stream.signal.aborted) setClip(latest);
    }).then(() => {
      if (!stream.signal.aborted) {
        setPhase('disconnected');
        setError('맥북과의 연결이 끊겼어요. 다시 연결해 주세요.');
      }
    }).catch((reason: unknown) => {
      if (stream.signal.aborted) return;
      if (reason instanceof PairingExpired) {
        setSession(null);
        setClip(null);
        setPhase('error');
      } else {
        setPhase('disconnected');
      }
      setError(describe(reason));
    });
    return () => stream.abort();
  }, [session, foreground, attempt]);

  async function connect() {
    if (pending.current || session) return;
    const controller = new AbortController();
    pending.current = controller;
    const timeout = setTimeout(() => controller.abort(), 70000);
    try {
      const host = process.env.EXPO_PUBLIC_RECEIVER_HOST || Constants.expoConfig?.hostUri;
      const origin = receiverOrigin(host, process.env.EXPO_PUBLIC_RECEIVER_PORT);
      const code = String(getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
      setPairCode(code);
      setError(null);
      setPhase('pairing');
      const token = await pair(fetch, origin, code, controller.signal);
      if (pending.current === controller && !controller.signal.aborted) {
        setSession({ origin, token });
        setPhase('connecting');
      }
    } catch (reason) {
      if (pending.current === controller) {
        setPhase('error');
        setError(controller.signal.aborted ? '연결 시간이 지났어요. 맥북에서 다시 연결을 허용해 주세요.' : describe(reason));
      }
    } finally {
      clearTimeout(timeout);
      if (pending.current === controller) {
        pending.current = null;
        setPairCode(null);
      }
    }
  }

  function disconnect() {
    pending.current?.abort();
    pending.current = null;
    setPairCode(null);
    setSession(null);
    setClip(null);
    setError(null);
    setPhase('idle');
  }

  function retry() {
    if (session) setAttempt(value => value + 1);
    else void connect();
  }

  return { phase, pairCode, error, clip, connect, disconnect, retry, token: session?.token ?? null };
}
