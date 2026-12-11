import { useEvent } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

type SourceProps = { uri: string; token: string };

function PlayerSurface({ uri, token, onRetry }: SourceProps & { onRetry: () => void }) {
  const player = useVideoPlayer({ uri, headers: { Authorization: `Bearer ${token}` } });
  const { status } = useEvent(player, 'statusChange', { status: player.status });
  if (status === 'error') {
    return (
      <View style={styles.error}>
        <Text accessibilityRole="alert" style={styles.message}>영상을 불러오지 못했어요.</Text>
        <Pressable accessibilityRole="button" onPress={onRetry} style={styles.retry}>
          <Text style={styles.retryLabel}>영상 다시 열기</Text>
        </Pressable>
      </View>
    );
  }
  return (
    <VideoView player={player} nativeControls contentFit="contain"
      fullscreenOptions={{ enable: true }} style={styles.video} />
  );
}

export function NativePlayer({ uri, token }: SourceProps) {
  const [attempt, setAttempt] = useState(0);
  return (
    <PlayerSurface key={attempt} uri={uri} token={token}
      onRetry={() => setAttempt(previous => previous + 1)} />
  );
}

const styles = StyleSheet.create({
  video: { width: '100%', aspectRatio: 16 / 9, borderRadius: 14, overflow: 'hidden', backgroundColor: '#101613' },
  error: { minHeight: 150, backgroundColor: '#eaece8', borderRadius: 14, padding: 20, justifyContent: 'center', gap: 12 },
  message: { fontSize: 16, color: '#26392c' },
  retry: { alignSelf: 'flex-start', paddingVertical: 9 },
  retryLabel: { color: '#215839', fontWeight: '700', fontSize: 16 },
});
