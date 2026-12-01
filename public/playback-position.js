const storageKey = 'mobile-app-proj:playback';

function readPosition(clipId, duration) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    const position = saved?.positionSeconds;
    if (saved?.clipId === clipId && Number.isFinite(position) && position > 0 && position < duration) {
      return position;
    }
  } catch {
    // Storage can be unavailable or contain an unreadable bookmark.
  }
  return 0;
}

export function trackPlaybackPosition(player, getClipId) {
  let loadedClipId = null;
  let lastSavedPosition = -1;

  player.addEventListener('loadedmetadata', () => {
    if (player.currentSrc !== player.src) return;
    loadedClipId = getClipId();
    lastSavedPosition = readPosition(loadedClipId, player.duration);
    if (lastSavedPosition > 0) player.currentTime = lastSavedPosition;
  });

  function savePosition(final = false) {
    if (!loadedClipId || loadedClipId !== getClipId() || player.currentSrc !== player.src) return;
    if (!Number.isFinite(player.duration) || !player.played.length) return;
    const position = player.ended || player.currentTime >= player.duration ? 0 : player.currentTime;
    if (position === lastSavedPosition) return;
    if (!final && Math.floor(position) === Math.floor(lastSavedPosition)) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ clipId: loadedClipId, positionSeconds: position }));
      lastSavedPosition = position;
    } catch {
      // Playback is still available when the browser cannot save progress.
    }
  }

  player.addEventListener('timeupdate', () => savePosition());
  player.addEventListener('pause', () => savePosition(true));
  player.addEventListener('ended', () => savePosition(true));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) savePosition(true);
  });
  window.addEventListener('pagehide', () => savePosition(true));
}
