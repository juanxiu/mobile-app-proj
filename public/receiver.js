import { trackPlaybackPosition } from './playback-position.js';
import { createPlaybackStarter } from './playback-start.js';

const player = document.querySelector('#player');
const playButton = document.querySelector('#play');
const standby = document.querySelector('#standby');
const title = document.querySelector('#title');
const detail = document.querySelector('#detail');
const connection = document.querySelector('#connection');
const date = new Intl.DateTimeFormat('ko-KR', {
  month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit',
});
let latest = null;
const startPlayback = createPlaybackStarter(player);
trackPlaybackPosition(player, () => latest?.filename);

function showConnection(online) {
  connection.classList.toggle('online', online);
  connection.lastElementChild.textContent = online ? '맥북 연결됨' : '다시 연결 중';
}

const events = new EventSource('/events');
events.onopen = () => showConnection(true);
events.onerror = () => {
  showConnection(false);
  if (events.readyState === EventSource.CLOSED) {
    connection.lastElementChild.textContent = '새 주소 확인';
    detail.textContent = '맥북 터미널의 최신 수신 주소를 Safari에서 다시 열어 주세요.';
  }
};
events.onmessage = ({ data }) => {
  const clip = JSON.parse(data);
  if (!clip || (clip.url === latest?.url && !player.error)) return;
  latest = clip;
  standby.hidden = true;
  player.hidden = false;
  player.controls = false;
  playButton.hidden = false;
  title.textContent = '충격 전후 영상';
  detail.textContent = date.format(clip.savedAt) + ' 저장 · 재생 버튼을 눌러 확인하세요.';
  player.src = clip.url;
};

function offerRetry() {
  player.controls = false;
  playButton.hidden = false;
  detail.textContent = '영상을 열 수 없어요. 맥북 연결을 확인하고 다시 재생해 주세요.';
}

playButton.addEventListener('click', async () => {
  const selected = latest;
  if (!selected) return;
  try {
    const playback = startPlayback(selected.filename);
    player.controls = true;
    playButton.hidden = true;
    await playback;
  } catch {
    if (selected === latest) offerRetry();
  }
});
player.addEventListener('playing', () => {
  if (latest) detail.textContent = date.format(latest.savedAt) + ' 저장';
});
player.addEventListener('error', () => {
  if (latest) offerRetry();
});
