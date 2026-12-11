import { Pressable, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { NativePlayer } from './NativePlayer';
import { useReceiver } from './useReceiver';

const connectionLabels = {
  idle: '연결 전',
  pairing: '맥북 승인 대기',
  connecting: '연결 중',
  waiting: '맥북 연결됨',
  disconnected: '연결 끊김',
  error: '연결 확인 필요',
};

function Action({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress}
      style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
      <Text style={styles.actionText}>{label}</Text>
    </Pressable>
  );
}

function ReceiverScreen() {
  const { phase, pairCode, clip, token, error, connect, disconnect, retry } = useReceiver();
  const failed = phase === 'error' || phase === 'disconnected';
  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar barStyle="dark-content" />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={styles.title}>충격 영상</Text>
          {phase !== 'idle' && (
            <Pressable onPress={disconnect} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.disconnect}>{phase === 'pairing' ? '연결 취소' : '연결 해제'}</Text>
            </Pressable>
          )}
        </View>
        <View style={styles.panel}>
          <View style={styles.statusRow}>
            <View style={[styles.dot, phase === 'waiting' && styles.online, failed && styles.offline]} />
            <Text accessibilityLiveRegion="polite" style={styles.status}>{connectionLabels[phase]}</Text>
          </View>
          {phase === 'idle' && (
            <>
              <Text style={styles.body}>아이폰과 맥북을 같은 Wi-Fi에 연결한 뒤 시작하세요.</Text>
              <Action label="맥북 연결" onPress={connect} />
            </>
          )}
          {phase === 'pairing' && (
            <>
              <Text style={styles.code}>{pairCode}</Text>
              <Text style={styles.body}>맥북 터미널의 번호가 같으면 y를 입력하고 Enter를 누르세요.</Text>
            </>
          )}
          {phase === 'waiting' && !clip && (
            <Text style={styles.body}>맥북 터미널에서 Enter를 눌러 촬영을 시작하세요. 영상이 저장되면 여기에 표시됩니다.</Text>
          )}
          {failed && (
            <>
              <Text style={styles.body}>{error || '맥북 서버와 같은 네트워크에 연결되어 있는지 확인하세요.'}</Text>
              <Action label="다시 연결" onPress={retry} />
            </>
          )}
        </View>
        {clip && token && (
          <View style={styles.clip}>
            <Text accessibilityRole="header" style={styles.subtitle}>최근 영상</Text>
            <Text style={styles.date}>
              {new Date(clip.savedAt).toLocaleString('ko-KR', {
                month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit',
              })} 저장
            </Text>
            <NativePlayer key={clip.uri} uri={clip.uri} token={token} />
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

export default function App() {
  return <SafeAreaProvider><ReceiverScreen /></SafeAreaProvider>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f7f8f5' },
  content: { paddingHorizontal: 22, paddingTop: 28, paddingBottom: 32, width: '100%', maxWidth: 620, alignSelf: 'center' },
  heading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 14, marginBottom: 26 },
  title: { flexShrink: 1, color: '#182b24', fontSize: 34, fontWeight: '800', letterSpacing: -1.2 },
  disconnect: { color: '#456456', fontSize: 15, fontWeight: '600', paddingVertical: 10 },
  panel: { backgroundColor: '#e9f0e8', borderRadius: 20, padding: 22, gap: 15 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: '#758279' },
  online: { backgroundColor: '#178755' },
  offline: { backgroundColor: '#aa5429' },
  status: { flexShrink: 1, color: '#253e30', fontSize: 17, fontWeight: '700' },
  body: { color: '#374c40', fontSize: 16, lineHeight: 24 },
  code: { color: '#163b26', fontSize: 34, fontWeight: '700', fontVariant: ['tabular-nums'], letterSpacing: 3 },
  action: { backgroundColor: '#215839', borderRadius: 12, padding: 14, alignItems: 'center' },
  pressed: { opacity: 0.78 },
  actionText: { fontSize: 17, color: '#fff', fontWeight: '700' },
  clip: { marginTop: 30, gap: 6 },
  subtitle: { color: '#192d22', fontSize: 24, fontWeight: '700' },
  date: { color: '#516256', fontSize: 15, marginBottom: 8 },
});
