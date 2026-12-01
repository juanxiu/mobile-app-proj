import pMemoize from 'p-memoize';

export function createPlaybackStarter(player: Pick<HTMLMediaElement, 'error' | 'load' | 'play'>) {
  // The clip ID keys pending starts. Safari needs play() inside the original tap.
  return pMemoize(async (_clipId: string) => {
    if (player.error) player.load();
    return player.play();
  }, { cache: false });
}
