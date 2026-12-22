// 進入點：大廳、等待對手、連線中、錯誤提示、對局（畫面流程見架構文件第 11 節）。
// 本機對下直接用 Game ＋ Clock；跟電腦下是本機對下的一種（aiColor 那方由 ai.js 的 worker 走）；線上對局用 Session（協定）＋ net.js（PeerJS）＋ storage.js（存檔）；聊天的畫面在 chat.js。
//
// 斷線重連（第 8 節）：線上對局開局後每次棋局有變就存檔，這個分頁是哪一盤記在 sessionStorage。
// 重新整理後自動接回（存檔超過 24 小時改在大廳問）；連線斷了由加入者一直重連，房主等著。
// 同一盤棋只能在一個分頁開著（Web Locks），不然兩個分頁會互相把對方擠掉。
//
// 棋鐘：時間在 clock.js 算，這裡照顯示的數字什麼時候會變排計時器（renderClocks），時間到由 clockTick 判超時。
import { Game, HEARTS, opposite } from './game.js';
import { Clock, TIME_CONTROLS, LOW_MS, timeControlName, timeControlText, formatClock, untilNextChange } from './clock.js';
import { Board, SIDE_NAMES } from './board.js';
import { standaloneSvg, iconSheet } from './sprite.js';
import { PIECES, PALETTES } from '../pieces/cats.js';
import { HEART, HEART_PALETTE, HEART_BOX } from '../pieces/emotes.js';
import { DEFAULT_LOOK } from './look.js';
import { makeTeam, teamSheet } from './team.js';
import { LookCard } from './lookcard.js';
import { ChatView } from './chat.js';
import { newRoomCode, parseRoomCode, hostPeerId } from './protocol.js';
import { Session, GRACE_MS, ABANDON_MS } from './session.js';
import { hostRoom, joinRoom, keepTrying } from './net.js';
import { saveGame, loadGame, removeGame, listGames, getTab, setTab, clearTab, AUTO_RESUME_MS, getView, setView as saveView, getCinematic, setCinematic, getMusic, setMusic, getSound, setSound } from './storage.js';
import { Ai, LEVELS } from './ai.js';
import { createBoard3D } from './board3d.js';
import { Sound } from './sound.js';
import { moodOf } from './music.js';

/** 加入者重連時，每次嘗試最多等多久（第 8 節） */
const REJOIN_TIMEOUT = 10000;
/** 棋鐘在跑的時候，隔這麼久把剩下的時間存一次（棋局有變、切到背景、關分頁時另外會存） */
const CLOCK_SAVE_MS = 5000;

/** 三滴血的規則說明（規則在 game.js）：大廳的卡片、等待畫面用 */
const HEARTS_NOTE = '國王有三顆心，被將軍一次少一顆，三顆都沒了就輸。將死照樣算贏。';

/** 本機對下的結果（用白方、黑方稱呼）；g 是那盤棋，三滴血有些結果的理由不一樣 */
const RESULT_TEXT = {
  checkmate: r => `將死，${SIDE_NAMES[r.winner]}勝`,
  hearts: r => `${SIDE_NAMES[opposite(r.winner)]}的心都沒了，${SIDE_NAMES[r.winner]}勝`,
  resign: r => `${SIDE_NAMES[opposite(r.winner)]}投降，${SIDE_NAMES[r.winner]}勝`,
  stalemate: () => '逼和，和棋',
  insufficient: (r, g) => (g.hearts ? '雙方都只剩國王，和棋' : '雙方子力都不足以將死，和棋'),
  fivefold: () => '同一局面出現五次，自動和棋',
  seventyfive: () => '連續 75 回合沒有吃子或動兵，自動和棋',
  threefold: () => '同一局面出現三次，要求和棋成立',
  fifty: () => '連續 50 回合沒有吃子或動兵，要求和棋成立',
  agreement: () => '雙方同意和棋',
  abandon: () => '斷線太久，以和棋結束',
  timeout: (r, g) => (r.winner ? `${SIDE_NAMES[opposite(r.winner)]}時間到，${SIDE_NAMES[r.winner]}勝` : g.hearts ? '時間到，但另一方只剩國王，和棋' : '時間到，但另一方的子力不可能將死，和棋'),
};
/** 線上對局分出勝負時改用「你」「對手」稱呼：[自己贏, 自己輸]；和棋跟本機一樣 */
const ONLINE_RESULT = {
  checkmate: ['將死對手，你贏了', '你被將死了，對手贏了'],
  hearts: ['對手的心都沒了，你贏了', '你的心都沒了，對手贏了'],
  resign: ['對手投降，你贏了', '你投降了，對手贏了'],
  abandon: ['對手斷線太久，你宣告勝利', '你斷線太久，對手宣告勝利'],
  timeout: ['對手時間到，你贏了', '你的時間到了，對手贏了'],
};
const CLAIM_TEXT = { threefold: '三次重複局面', fifty: '50 回合規則' };
/** Session.notice → 提示文字 */
const NOTICES = {
  'draw-declined': '對手拒絕了和棋。',
  'undo-declined': '對手拒絕了悔棋。',
  'undo-accepted': '對手同意悔棋，輪到你重走。',
  reconnected: '重新連上了。',
  resynced: '棋局已經跟對手重新同步，盤面有變動，請再看一下。',
};

/** 錯誤代碼（net.js 的 NetError、Session.error）→ [標題, 說明, 按鈕] */
const ERRORS = {
  unsupported: ['這個瀏覽器沒辦法連線對下', '需要支援 WebRTC 的瀏覽器，例如新版的 Chrome、Edge、Firefox 或 Safari。'],
  load: ['連線元件載入失敗', '請確認網路連線正常，然後重新整理網頁。', 'reload'],
  taken: ['建立房間失敗', '一直碰到正在使用中的房間碼，請再試一次。', 'retry'],
  'not-found': ['找不到房間', '房間碼可能打錯了，或房主已經關掉網頁。', 'retry'],
  server: ['連不上配對伺服器', '請確認網路連線正常，再試一次。', 'retry'],
  p2p: ['連線失敗，可能是網路環境限制', '公司、學校的網路或手機行動網路，有時會擋住瀏覽器之間的直接連線。換個網路（例如改用 Wi-Fi）再試試。', 'retry'],
  'room-full': ['房間已滿', '這個房間已經有兩位棋手了。'],
  'old-version': ['請重新整理', '你的網頁版本比對方舊，重新整理之後再連線。網站剛更新的幾分鐘內可能還是舊版，請稍等再試。', 'reload'],
  'peer-old-version': ['房主的網頁版本比較舊', '請房主重新整理網頁、重新建立房間，再傳一次邀請連結。'],
  closed: ['連線中斷', '還沒開局，連線就斷了。', 'retry'],
  desync: ['棋局不一致', '雙方的棋局對不起來，這一局沒辦法繼續。'],
  protocol: ['收到不正確的資料', '對方送來的資料有問題，這一局沒辦法繼續。'],
  gone: ['找不到這盤棋', '房主那邊已經沒有這盤棋了，可能已經離開房間。'],
  busy: ['這盤棋在別的分頁開著', '同一盤棋只能在一個分頁下。請切換到那個分頁，或先在那邊離開。', 'retry'],
};
/** 對局中版本不同（網站剛更新，有一方重新整理過）：存檔留著，重新整理之後還能接回這盤棋。[標題, 說明, 側欄的提示] */
const VERSION_ERRORS = {
  'old-version': ['請重新整理', '你的網頁版本比對手舊。', '重新整理之後，就會接回這盤棋。'],
  'peer-old-version': ['房主的網頁版本比較舊', '請房主先重新整理網頁。', '房主重新整理之後，你再重新整理，就會接回這盤棋。'],
};

const $ = sel => document.querySelector(sel);
const SCREENS = ['lobby', 'waiting', 'connecting', 'error', 'game'];

let screen = null;          // 目前的畫面
let mode = null;            // 'local' | 'online' | null（大廳）
let localGame = null;       // 本機對下的棋局
let localClock = null;      // 本機對下的棋鐘，不計時是 null
let aiColor = null;         // 跟電腦下：電腦執哪一方；兩個人本機對下是 null
let ai = null;              // 跟電腦下：Ai（worker），離開時關掉
let aiLoaded = false;       // 模型載入好了
let aiLoad = null;          // 模型的下載進度（ai.js 的 onProgress：{ loaded, total, done }），還沒收到是 null
let aiTurn = null;          // 電腦正在想的那一步：{ game, v }，想好時棋局變了（悔棋、新局）就不走
let session = null;         // 線上對局（Session）
let net = null;             // hostRoom／joinRoom 給的東西，離開時呼叫 close()
let roomCode = null;
let retry = null;           // 錯誤畫面「再試一次」要做的事
let flow = new AbortController();   // 換畫面時中止還在連線的流程
let orientation = 'w';
let copyTimer = null;
let shownGameId = null;     // 畫面上這一局的 gameId：變了就是開了新局（再來一局）
let gameDate = new Date();  // 這一局開始的時間（PGN 的 Date、下載的檔名）
let pgnFile = '';           // 匯出對話框裡那份 PGN 的檔名（對話框開著時對手同意再來一局，也還是舊的那局）
let boardKey = '';          // 棋盤上次畫的狀態：沒變就不重畫（聊天、請求也會觸發 render，重畫會關掉升變選單）
let requestsKey = '';
let resumeKey = '';         // 大廳「還沒下完的棋」上次畫的內容
let clockTimer = null;      // 下一次更新棋鐘（clockTick）
let rejoin = null;          // 進行中的重試（keepTrying）：加入者重連房主、房主重新登記房間碼
let rejoinTries = 0;        // 已經失敗幾次（顯示用）
let hosting = 'ready';      // 房主：'claiming' 正在拿回房間碼（重新整理之後）、'ready' 登記好了
let savedJson = '';         // 上次存檔的內容：沒變就不重存
let savedAt = 0;            // 上次存檔的時間（performance.now()）
let lock = null;            // 這個分頁佔住的那盤棋：{ name, release }
let abandonTimer = null;    // 斷線滿 2 分鐘時重畫，顯示「宣告勝利」
let wakeLock = null;        // 螢幕喚醒鎖（WakeLockSentinel）
let wakeBusy = false;       // 正在申請
let wakeDenied = false;     // 瀏覽器不給：回到前景之前不再申請
let view3d = null;          // 3D 棋盤（board3d.js）；用 2D 時是 null
let view3dLoading = false;  // 正在下載 three.js、建立 3D 棋盤
let teams = {};             // 兩隊現在的樣子（team.js 的 makeTeam）：{ w, b }，見 dress
const sheets = {};          // 兩隊的 2D 圖庫（<svg>）
let live = null;            // 正在下的那一局（線上是 gameId，本機是 Game）：看著它下完的才有結束的聲音、結局

const sound = new Sound();
sound.music = getMusic();
sound.effects = getSound();

document.body.insertAdjacentHTML('afterbegin', iconSheet({ heart: HEART }, { '': HEART_PALETTE }, { prefix: 'icon', box: HEART_BOX }));
setFavicon();

const board = new Board($('#board'), {
  targets: sq => currentGame().targets(sq),
  onMove: uci => {
    if (mode === 'online') session?.move(uci);
    else playLocal(g => g.move(uci, localClock ? localClock.left[g.turn] : null));
    render();
  },
  onStep: (change, more) => { if (currentGame()?.ply) sound.step(change, more); },   // 開新局不是走子
});

const chat = new ChatView({
  log: $('#chat-log'),
  form: $('#chat-form'),
  emotes: $('#emotes'),
  onText: text => !!session?.sendChat(text),
  onEmote: emote => session?.sendEmote(emote),
  onShow: (color, emote) => (view3d ? view3d.emote(color, emote) : sound.play('mood', emote)),
});

/* ─── 大廳 ─── */

const lookCard = new LookCard({ card: $('#look'), dialog: $('#stage-dialog'), sound, onChange: () => dress(localLooks('w')) });
dress(localLooks('w'));

for (const id of ['create-time', 'local-time', 'hearts-time']) {
  $(`#${id}`).insertAdjacentHTML('beforeend', TIME_CONTROLS.map((tc, i) =>
    `<label><input type="radio" name="${id}" value="${i}"${i === 0 ? ' checked' : ''}><span>${timeControlName(tc)}</span></label>`).join(''));
}
for (const id of ['ai-level', 'hearts-level']) {
  $(`#${id}`).insertAdjacentHTML('beforeend', LEVELS.map(l =>
    `<label><input type="radio" name="${id}" value="${l.id}"${l.id === 'medium' ? ' checked' : ''}><span>${l.name}</span></label>`).join(''));
}
const picked = name => $(`input[name="${name}"]:checked`).value;
const pickedTime = id => TIME_CONTROLS[picked(id)];
/** 卡片上選的電腦（startLocal 的 computer）：colorName 那排是你執的顏色，levelName 那排是強度 */
const pickedComputer = (colorName, levelName) => {
  const pick = picked(colorName);
  const me = pick === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : pick;
  return { color: opposite(me), level: LEVELS.find(l => l.id === picked(levelName)) };
};

$('#create').addEventListener('click', () => createRoom(picked('color'), pickedTime('create-time'), 'standard'));
$('#local').addEventListener('click', () => startLocal(pickedTime('local-time'), 'standard'));
$('#vs-ai').addEventListener('click', () => startLocal(null, 'standard', pickedComputer('ai-color', 'ai-level')));

// 三滴血自己一張卡片，連線、本機、跟電腦下都從這裡開（加入的人照樣用「加入房間」）
$('#hearts-rules').textContent = HEARTS_NOTE;
$('#hearts-mode').addEventListener('change', renderHeartsCard);
$('#hearts-start').addEventListener('click', () => {
  const how = picked('hearts-mode');
  if (how === 'online') createRoom(picked('hearts-color'), pickedTime('hearts-time'), 'hearts');
  else if (how === 'local') startLocal(pickedTime('hearts-time'), 'hearts');
  else startLocal(null, 'hearts', pickedComputer('hearts-color', 'hearts-level'));
});
renderHeartsCard();
addEventListener('pageshow', renderHeartsCard);   // 按上一頁回來時，瀏覽器這時才還原好單選鈕，而且沒有 change 事件

/** 三滴血的卡片：只露出選的那種對局方式用得到的選項 */
function renderHeartsCard() {
  const how = picked('hearts-mode');
  $('#hearts-ai-note').hidden = how !== 'ai';
  $('#hearts-level').hidden = how !== 'ai';
  $('#hearts-color').hidden = how === 'local';
  $('#hearts-time').hidden = how === 'ai';   // 跟電腦下不計時
  $('#hearts-start').textContent = how === 'online' ? '建立房間' : '開始';
}

$('#join-form').addEventListener('submit', e => {
  e.preventDefault();
  const input = $('#join-code');
  const code = parseRoomCode(input.value);
  if (!code) {
    const error = $('#join-error');
    error.textContent = input.value.trim() ? '房間碼是 6 個英文字母或數字，例如 K7M2QX。' : '請輸入房間碼。';
    error.hidden = false;
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    return;
  }
  input.value = '';
  join(code);
});
$('#join-code').addEventListener('input', () => {
  $('#join-error').hidden = true;
  $('#join-code').removeAttribute('aria-invalid');
});
$('#resume-list').addEventListener('click', e => {
  const button = e.target.closest('[data-act]');
  if (!button) return;
  const [code, role] = button.dataset.save.split(':');
  const save = loadGame(code, role);
  if (button.dataset.act === 'resume') {
    if (save) resume(save);
    else renderLobby();
  } else if (confirm('放棄這盤棋？之後就不能再接著下了，對手那邊可以宣告勝利。')) {
    removeGame(code, role);
    renderLobby();
  }
});
// 別的分頁存檔、離開了，或改了自定義的隊伍：大廳跟著更新
addEventListener('storage', () => { if (screen === 'lobby') renderLobby(); });

/* ─── 等待、連線中、錯誤 ─── */

$('#copy').addEventListener('click', async () => {
  const input = $('#invite-link');
  const button = $('#copy');
  try {
    await navigator.clipboard.writeText(input.value);
    button.textContent = '已複製';
  } catch {
    input.focus();
    input.select();
    button.textContent = '請手動複製';
  }
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => { button.textContent = '複製連結'; }, 2000);
});
$('#share').addEventListener('click', () => {
  navigator.share({ title: 'P2P 西洋棋2', text: `來下一盤西洋棋！房間碼 ${roomCode}`, url: inviteLink(roomCode) })
    .catch(() => {});   // 使用者關掉分享選單
});
$('#cancel-wait').addEventListener('click', toLobby);
$('#cancel-connect').addEventListener('click', toLobby);
$('#to-lobby').addEventListener('click', toLobby);
$('#retry').addEventListener('click', () => retry?.());
$('#reload').addEventListener('click', () => location.reload());

/* ─── 對局 ─── */

$('#claim').addEventListener('click', () => {
  if (mode === 'online') session?.claimDraw();
  else playLocal(g => g.claimDraw());
  render();
});
$('#draw').addEventListener('click', () => {
  if (mode === 'online') session?.offerDraw();
  else if (confirm('雙方同意和棋？')) playLocal(g => g.acceptDraw(g.turn));
  render();
});
$('#undo').addEventListener('click', () => {
  if (mode === 'online') session?.requestUndo();
  else playLocal(g => g.acceptUndo(undoRequester(g)));   // 本機：收回上一步；跟電腦下：收回到輪到你
  render();
});
$('#resign').addEventListener('click', () => {
  if (mode === 'online') {
    if (confirm('確定要投降嗎？')) session?.resign();
  } else if (aiColor) {
    if (confirm('確定要投降嗎？')) playLocal(g => g.resign(opposite(aiColor)));
  } else if (confirm(`${SIDE_NAMES[localGame.turn]}要投降嗎？`)) {
    playLocal(g => g.resign(g.turn));
  }
  render();
});
$('#rematch').addEventListener('click', () => {
  session?.rematch();
  render();
});
$('#requests').addEventListener('click', e => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (!session || !act) return;
  if (act === 'accept-draw') session.acceptDraw();
  else if (act === 'decline-draw') session.declineDraw();
  else if (act === 'accept-undo') session.acceptUndo();
  else if (act === 'decline-undo') session.declineUndo();
  else if (act === 'abandon-win' && confirm('宣告勝利？對手之後連回來會看到你贏了。')) session.abandon('win');
  else if (act === 'abandon-draw' && confirm('以和棋結束這盤棋？')) session.abandon('draw');
  else if (act === 'reconnect') rejoin?.retryNow();
  else if (act === 'reload') location.reload();
  render();
});
$('#flip').addEventListener('click', () => {
  orientation = opposite(orientation);
  chat.clearBubbles();   // 泡泡跟著名牌走，翻過來就不對了
  render();
});
$('#view').addEventListener('click', () => useView(view3d ? '2d' : '3d'));
$('#reset-view').addEventListener('click', () => view3d?.resetView());
$('#cine').addEventListener('click', () => {
  const on = !getCinematic();
  setCinematic(on);
  if (view3d) view3d.cinematic = on;
  renderViewButton();
});
$('#music').addEventListener('click', () => {
  sound.music = !sound.music;
  setMusic(sound.music);
  renderSoundButtons();
});
$('#sound').addEventListener('click', () => {
  sound.effects = !sound.effects;
  setSound(sound.effects);
  renderSoundButtons();
});
$('#new').addEventListener('click', () => {
  if (localGame.v > 0 && !localGame.over && !confirm('放棄這一盤，開新局？')) return;
  newLocalGame(localGame.timeControl, localGame.variant);
  render();
});

/* ─── 2D／3D 棋盤 ─── */

/** 換成 2D 或 3D 棋盤，記在這個瀏覽器。3D 第一次要下載 three.js；不支援 WebGL 就留在 2D */
async function useView(view) {
  if (view3dLoading) return;
  if (view === '3d' && !view3d) {
    view3dLoading = true;
    renderViewButton();
    try {
      view3d = await createBoard3D($('#board'), sound);
      view3d.setTeams(teams);
      view3d.cinematic = getCinematic();
      view3d.brief = !!currentGame()?.timeControl;
      board.setView(view3d);
    } catch (err) {
      console.error(err);
      view = '2d';
      alert('3D 棋盤開不起來（可能是網路斷了，或這個瀏覽器不支援 WebGL），先用 2D 棋盤。');
    }
    view3dLoading = false;
  } else if (view === '2d' && view3d) {
    board.setView(null);
    view3d.dispose();
    view3d = null;
  }
  saveView(view);
  renderViewButton();
}

function renderViewButton() {
  const btn = $('#view');
  btn.disabled = view3dLoading;
  btn.textContent = view3dLoading ? '3D 載入中…' : view3d ? '2D 棋盤' : '3D 棋盤';
  $('#reset-view').hidden = !view3d;
  const cine = $('#cine'), on = getCinematic();
  cine.hidden = !view3d;
  cine.setAttribute('aria-pressed', String(on));
  cine.textContent = on ? '過場：開' : '過場：關';
}

/** 右上角的音樂、音效開關（每個畫面都有） */
function renderSoundButtons() {
  $('#music').setAttribute('aria-pressed', String(sound.music));
  $('#sound').setAttribute('aria-pressed', String(sound.effects));
}
renderSoundButtons();

if (getView() === '3d') useView('3d');

/* ─── 匯出 PGN ─── */

$('#pgn').addEventListener('click', () => {
  const g = currentGame();
  if (!g) return;
  $('#pgn-text').value = g.pgn({ event: 'P2P Chess', site: location.origin + location.pathname, date: pgnDate(gameDate) });
  $('#pgn-lichess').href = lichessUrl(g);
  pgnFile = `p2p-chess-${fileStamp(gameDate)}.pgn`;
  $('#pgn-copy').textContent = '複製';
  $('#pgn-dialog').showModal();
});
$('#pgn-copy').addEventListener('click', async () => {
  const text = $('#pgn-text');
  const button = $('#pgn-copy');
  try {
    await navigator.clipboard.writeText(text.value);
    button.textContent = '已複製';
  } catch {
    text.focus();
    text.select();
    button.textContent = '請手動複製';
  }
});
$('#pgn-download').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([$('#pgn-text').value], { type: 'application/x-chess-pgn' }));
  a.download = pgnFile;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('#leave').addEventListener('click', () => {
  if (mode === 'local') {
    if (localGame.v > 0 && !localGame.over && !confirm('放棄這一盤，回大廳？')) return;
  } else if (inProgress() && !confirm('對局還沒結束，離開就算投降。確定要離開嗎？')) {
    return;
  } else if (session?.status === 'disconnected' && !session.game?.over
    && !confirm('連線中斷了。現在離開，這盤棋就不能再接著下（對手可以宣告勝利）。確定要離開嗎？')) {
    return;
  }
  toLobby();
});

// 重新整理、關掉分頁不用先問：存檔會接回去（第 8 節）

// 已經開著網頁時又點了另一個邀請連結
addEventListener('hashchange', () => {
  const code = parseRoomCode(location.hash);
  if (code && (screen === 'lobby' || screen === 'error')) openInvite(code);
});

// 回到前景、網路恢復：馬上重試，不等退避（連線本身的檢查在 net.js）
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    wakeDenied = false;
    rejoin?.retryNow();
  } else if (session) {
    persist(session);   // 手機切到別的 App 之後，網頁可能直接被收掉：先存剩下的時間
  }
  updateWakeLock();
});
addEventListener('pagehide', () => { if (session) persist(session); });
addEventListener('online', () => rejoin?.retryNow());
// 從瀏覽器的上一頁快取回來：PeerJS 在離開時關掉了，重新載入讓存檔接回去
addEventListener('pageshow', e => { if (e.persisted && mode === 'online') location.reload(); });

start();

/**
 * 打開網頁：這個分頁剛才在下的棋就接回去；網址帶房間碼就加入那個房間（有存檔就接回）。
 * 存檔超過 24 小時不自動接回，改在大廳問要不要繼續
 */
function start() {
  const tab = getTab();
  const code = parseRoomCode(location.hash);
  const save = tab && (!code || code === tab.code) ? loadGame(tab.code, tab.role) : code ? loadGame(code, 'guest') : null;
  if (save && Date.now() - save.savedAt < AUTO_RESUME_MS) return resume(save);
  if (code && !save) return join(code);
  toLobby();
}

/* ─── 流程 ─── */

function show(name, focus) {
  screen = name;
  for (const id of SCREENS) $(`#${id}`).hidden = id !== name;
  renderHeader();
  updateWakeLock();
  focus?.focus();
}

/** 開始新的流程：中止上一個還在連線的流程 */
function newFlow() {
  stopAi();
  flow.abort();
  flow = new AbortController();
  return flow.signal;
}

/** 收掉線上對局（離開房間）。對局還沒結束時 Session.leave() 會先投降；等連線關好再釋放 PeerJS */
function closeOnline() {
  const s = session;
  const n = net;
  session = null;
  net = null;
  shownGameId = null;
  rejoin = null;      // 重試迴圈由 newFlow() 中止
  hosting = 'ready';
  savedJson = '';
  chat.reset();
  if (s && roomCode) removeGame(roomCode, s.role);
  clearTab();
  dropLock();
  if (s) s.leave().then(() => n?.close());
  else n?.close();
}

/** 釋放 PeerJS，先等 delay 讓最後的訊息送到 */
function dropNet(delay) {
  const n = net;
  net = null;
  if (n) setTimeout(() => n.close(), delay);
}

function toLobby() {
  newFlow();
  closeOnline();
  mode = null;
  localGame = null;
  localClock = null;
  roomCode = null;
  sound.mood = 'calm';
  setHash(null);
  dress(localLooks('w'));
  show('lobby');
  renderLobby();
}

/** 本機對下。computer：跟電腦下時 { color: 電腦執哪一方（'w'／'b'）, level: LEVELS 的一項 }，兩個人對下不給 */
function startLocal(timeControl, variant, computer = null) {
  newFlow();
  closeOnline();
  mode = 'local';
  if (computer) startAi(computer);
  newLocalGame(timeControl, variant);
  roomCode = null;
  orientation = computer ? opposite(computer.color) : 'w';
  dress(localLooks(orientation));
  show('game');
  render();
}

/** 開 worker、在背景下載、載入模型（過程中更新進度條）；載入好或失敗都重畫（狀態列會變） */
function startAi({ color, level }) {
  aiColor = color;
  aiLoaded = false;
  aiLoad = null;
  const a = ai = new Ai({
    level,
    onProgress: p => {
      if (ai !== a) return;
      aiLoad = p;
      renderAiLoad();
    },
  });
  a.ready.then(() => { if (ai === a) aiLoaded = true; }, err => console.error('電腦載入失敗', err))
    .finally(() => { if (ai === a) render(); });
}

function stopAi() {
  ai?.close();
  ai = null;
  aiColor = null;
  aiTurn = null;
}

/** 輪到電腦就請它想一步。同一步只請一次；想好的時候棋局變了就不走 */
function aiMove() {
  const g = localGame;
  if (!ai || !g || g.over || g.turn !== aiColor) return;
  if (aiTurn?.game === g && aiTurn.v === g.v) return;
  const turn = aiTurn = { game: g, v: g.v };
  const a = ai;
  a.move(g.fen, g.repeats, g.hearts).then(r => {
    if (ai !== a || aiTurn !== turn || localGame !== g || g.v !== turn.v) return;
    aiTurn = null;
    // 可以要求和棋（三次重複、50 回合）而電腦覺得自己比較差：要求和棋
    if (g.claimable() && r.value < 0) playLocal(x => x.claimDraw());
    else playLocal(x => x.move(r.uci, localClock ? localClock.left[x.turn] : null));
    render();
  }, () => {
    if (ai === a) render();   // 狀態列顯示載入失敗
  });
}

/** 本機悔棋是誰要求的：兩個人對下是剛走的那方；跟電腦下一律是你（輪到你時連電腦那步一起退） */
function undoRequester(g) {
  return aiColor ? opposite(aiColor) : opposite(g.turn);
}

function newLocalGame(timeControl, variant) {
  localGame = new Game({ timeControl, variant });
  localClock = timeControl && new Clock(localGame.clocks);
  gameDate = new Date();
}

/** 本機對下：對棋局做一件事（act 回傳事件，不合法是 null），棋鐘跟著更新。時間剛好用完的話先判超時 */
function playLocal(act) {
  const event = localClock?.expired ? localGame.flag() : act(localGame);
  if (event) localClock?.apply(event);
  localClock?.run(localGame.onClock);
}

async function createRoom(color, timeControl, variant) {
  const signal = newFlow();
  closeOnline();
  mode = 'online';
  roomCode = null;
  retry = () => createRoom(color, timeControl, variant);
  showConnecting('建立房間', '正在連到配對伺服器…');
  for (let i = 0; i < 5; i++) {   // 房間碼撞到別人正在用的就換一個
    const code = newRoomCode();
    const s = new Session({ role: 'host', peerId: hostPeerId(code), color, timeControl, variant, look: lookCard.look, onChange: changed });
    try {
      const room = await hostRoom(code, {
        onLink: link => s.attach(link),
        onServer: ok => serverChanged(s, ok),
        signal,
      });
      if (signal.aborted) return room.close();
      session = s;
      net = room;
      roomCode = code;
      return showWaiting();
    } catch (err) {
      if (signal.aborted) return;
      if (err.code !== 'taken') return fail(err);
    }
  }
  showError('taken');
}

async function join(code) {
  const signal = newFlow();
  closeOnline();
  mode = 'online';
  roomCode = code;
  retry = () => join(code);
  setHash(code);   // 加入者的網址帶房間碼（房主不帶）
  showConnecting(`加入房間 ${code}`, '正在連到房主…');
  try {
    const joined = await joinRoom(code, { signal });
    if (signal.aborted) {
      joined.link.close();
      joined.close();
      return;
    }
    net = joined;
    session = new Session({ role: 'guest', peerId: joined.peerId, look: lookCard.look, onChange: changed });
    session.attach(joined.link);
    $('#connecting-detail').textContent = '連上了，等房主開局…';
  } catch (err) {
    if (!signal.aborted) fail(err);
  }
}

/** 打開邀請連結：有這個房間的存檔就帶著 token 接回去，不然就是新加入 */
function openInvite(code) {
  const save = loadGame(code, 'guest');
  if (save) resume(save);
  else join(code);
}

/** 接回存檔的那盤棋（重新整理、從大廳繼續、重開邀請連結）：先顯示棋盤，在背景重新連線 */
async function resume(save) {
  const signal = newFlow();
  closeOnline();
  mode = 'online';
  roomCode = save.roomCode;
  retry = () => {
    const fresh = loadGame(save.roomCode, save.role);
    if (fresh) resume(fresh);
    else toLobby();
  };
  if (save.role === 'guest') setHash(save.roomCode);
  // 重新整理時，舊的網頁可能還沒放掉鎖，等一下下
  const slow = setTimeout(() => showConnecting(`接回房間 ${save.roomCode}`, '這盤棋好像在別的分頁開著，稍等一下…'), 300);
  const locked = await holdLock(save.roomCode, save.role, 3000);
  clearTimeout(slow);
  if (signal.aborted) return;
  if (!locked) return showError('busy');
  let s;
  try {
    s = new Session({
      role: save.role, peerId: save.role === 'host' ? hostPeerId(save.roomCode) : 'guest', look: lookCard.look, restore: save, onChange: changed,
    });
  } catch {
    removeGame(save.roomCode, save.role);   // 存檔壞了
    dropLock();
    return toLobby();
  }
  session = s;
  savedJson = '';
  changed(s);   // 顯示棋盤
  if (save.role === 'host') rehost(s, signal);
  else startRejoin(s);
}

/** 房主（重新整理之後）：重新登記房間碼，登記好就等加入者連回來 */
function rehost(s, signal) {
  hosting = 'claiming';
  rejoinTries = 0;
  rejoin = keepTrying(sig => hostRoom(roomCode, { onLink: link => s.attach(link), signal: sig }), {
    signal,
    onWait: ({ tries }) => { rejoinTries = tries; render(); },
  });
  rejoin.promise.then(room => {
    if (s !== session) return room.close();
    rejoin = null;
    net = room;
    hosting = 'ready';
    render();
  }, err => {
    if (s !== session || err.code === 'aborted') return;
    rejoin = null;
    fail(err);
  });
}

/** 加入者：連線斷了（或剛從存檔恢復），一直重連房主直到連上 */
function startRejoin(s) {
  if (rejoin || s !== session) return;
  net?.close();   // 舊的 Peer
  net = null;
  rejoinTries = 0;
  const signal = flow.signal;
  rejoin = keepTrying(sig => joinRoom(roomCode, { signal: sig, timeout: REJOIN_TIMEOUT }), {
    signal,
    onWait: ({ tries }) => { rejoinTries = tries; render(); },
  });
  rejoin.promise.then(joined => {
    if (s !== session || signal.aborted) {
      joined.link.close();
      joined.close();
      return;
    }
    rejoin = null;
    net = joined;
    s.attach(joined.link, joined.peerId);
  }, err => {
    if (s !== session || err.code === 'aborted') return;
    rejoin = null;
    fail(err);
  });
}

function fail(err) {
  if (!err?.code) console.error(err);   // 不是預期中的錯誤（程式出錯）
  showError(err?.code ?? 'server');
}

/* ─── 存檔、分頁鎖 ─── */

/**
 * 線上對局的存檔：開局之後棋局有變就存，棋鐘在跑的話也定時存剩下的時間；
 * 離開、對手離開、出錯就刪掉（版本不同除外，重新整理之後還能接回）
 */
function persist(s) {
  if (!roomCode) return;
  if (s.status === 'left' || (s.status === 'error' && !VERSION_ERRORS[s.error])) {
    removeGame(roomCode, s.role);
    clearTab();
    savedJson = '';
    return;
  }
  const snap = s.snapshot();
  if (!snap || s.status === 'closed') return;
  const json = JSON.stringify(snap);
  if (json === savedJson) return;
  if (!savedJson) {
    setTab(roomCode, s.role);
    holdLock(roomCode, s.role);
  }
  savedJson = json;
  savedAt = performance.now();
  saveGame({ ...snap, roomCode });
}

/** 分頁鎖的名稱（跟存檔的 key 一樣）。用函式宣告：start() 在模組載入時就會用到 */
function lockName(code, role) {
  return `p2pchess:${code}:${role}`;
}

/**
 * 佔住這盤棋，直到 dropLock()。同一盤棋在兩個分頁開著，加入者會一直把對方擠掉，所以要鎖。
 * wait > 0：別的分頁佔著時最多等多久。拿到（或瀏覽器不支援 Web Locks）回傳 true
 */
async function holdLock(code, role, wait = 0) {
  const name = lockName(code, role);
  if (lock?.name === name) return true;
  dropLock();
  if (!navigator.locks) return true;
  const mine = { name, release: null };
  lock = mine;
  const options = wait > 0 ? { signal: AbortSignal.timeout(wait) } : { ifAvailable: true };
  const ok = await new Promise(resolve => {
    navigator.locks.request(name, options, granted => {
      if (!granted || lock !== mine) return resolve(false);   // 別人佔著，或等的時候已經不要了
      resolve(true);
      return new Promise(release => { mine.release = release; });
    }).catch(() => resolve(false));   // 等太久
  });
  if (!ok && lock === mine) lock = null;
  return ok;
}

function dropLock() {
  lock?.release?.();
  lock = null;
}

/** 大廳：列出還沒下完、也沒在別的分頁開著的棋；自定義的隊伍也可能在別的分頁改過 */
async function renderLobby() {
  lookCard.reload();
  const held = new Set((await navigator.locks?.query?.().catch(() => null))?.held?.map(l => l.name) ?? []);
  if (screen !== 'lobby') return;
  const items = [];
  for (const save of listGames()) {
    if (held.has(lockName(save.roomCode, save.role))) continue;
    let game;
    try {
      game = new Game({ events: save.events, timeControl: save.timeControl, variant: save.variant });
    } catch {
      removeGame(save.roomCode, save.role);
      continue;
    }
    if (game.over) continue;
    const li = document.createElement('li');
    const info = document.createElement('span');
    info.className = 'info';
    info.textContent = `房間 ${save.roomCode}・你執${SIDE_NAMES[save.myColor]}・第 ${Math.floor(game.ply / 2) + 1} 回合・${game.hearts ? '三滴血・' : ''}${timeAgo(save.savedAt)}`;
    const actions = document.createElement('div');
    actions.className = 'actions';
    for (const [label, act, primary] of [['繼續', 'resume', true], ['放棄', 'discard', false]]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = primary ? 'btn primary' : 'btn';
      b.dataset.act = act;
      b.dataset.save = `${save.roomCode}:${save.role}`;
      b.textContent = label;
      actions.append(b);
    }
    li.append(info, actions);
    items.push(li);
  }
  // 別的分頁在下棋時會一直存檔，每次都會跑到這裡：內容沒變就不重畫，按鈕才不會一直失去焦點
  const key = items.map(li => li.outerHTML).join('');
  if (key === resumeKey) return;
  resumeKey = key;
  $('#resume').hidden = !items.length;
  $('#resume-list').replaceChildren(...items);
}

function timeAgo(t) {
  const min = Math.floor((Date.now() - t) / 60000);
  if (min < 1) return '剛剛';
  if (min < 60) return `${min} 分鐘前`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} 小時前`;
  return `${Math.floor(min / (24 * 60))} 天前`;
}

/* ─── 螢幕喚醒鎖 ─── */

/** 對局中（連線中斷等著重連也算）、網頁在前景時，不讓螢幕自動關掉（第 8 節）。切到背景時瀏覽器會自動放掉 */
function updateWakeLock() {
  const g = currentGame();
  const active = !!g && !g.over && (mode === 'local' || session?.status === 'playing' || session?.status === 'disconnected');
  const want = active && document.visibilityState === 'visible';
  if (want && !wakeLock && !wakeBusy && !wakeDenied && navigator.wakeLock) {
    wakeBusy = true;
    navigator.wakeLock.request('screen').then(sentinel => {
      wakeBusy = false;
      wakeLock = sentinel;
      sentinel.addEventListener('release', () => { if (wakeLock === sentinel) wakeLock = null; });
      updateWakeLock();   // 申請的時候狀態可能變了
    }, () => {
      wakeBusy = false;
      wakeDenied = true;
    });
  } else if (!want && wakeLock) {
    const sentinel = wakeLock;
    wakeLock = null;
    sentinel.release().catch(() => {});
  }
}

/** Session 狀態有變 */
function changed(s) {
  if (s !== session) return;   // 已經離開的舊連線
  persist(s);
  if (s.role === 'guest' && s.status === 'disconnected' && !s.linked) startRejoin(s);
  if (s.status === 'error') {
    dropNet(GRACE_MS);
    if (!(screen === 'game' && s.game)) {   // 還沒開局：換到錯誤畫面。對局中：留著棋盤，在側欄顯示
      session = null;
      return showError(s.error);
    }
  }
  if (s.game && s.gameId !== shownGameId) {   // 開局了，或再來一局（顏色互換，棋盤跟著轉）
    shownGameId = s.gameId;
    orientation = s.myColor;
    gameDate = new Date();
  }
  if (s.game) dress({ [s.myColor]: s.look, [opposite(s.myColor)]: s.peerLook });   // 各帶各的隊伍，再來一局換顏色時跟著人走
  if (s.game && screen !== 'game') show('game');
  if (screen === 'game') render();
}

/** 房主在等人時跟配對伺服器斷線（會自動重新登記） */
function serverChanged(s, ok) {
  if (s !== session || screen !== 'waiting') return;
  $('#waiting-status').textContent = ok ? '等待對手加入…' : '跟配對伺服器斷線了，正在重新連線…';
}

function showWaiting() {
  $('#room-code').textContent = `${roomCode.slice(0, 3)} ${roomCode.slice(3)}`;
  $('#waiting-rules').textContent = (session.timeControl ? `時制 ${timeControlName(session.timeControl)}：${timeControlText(session.timeControl)}。` : '不計時。')
    + (session.variant === 'hearts' ? `三滴血：${HEARTS_NOTE}` : '');
  $('#invite-link').value = inviteLink(roomCode);
  $('#share').hidden = typeof navigator.share !== 'function';
  $('#copy').textContent = '複製連結';
  $('#waiting-status').textContent = '等待對手加入…';
  show('waiting', $('#waiting-title'));
}

function showConnecting(title, detail) {
  $('#connecting-title').textContent = title;
  $('#connecting-detail').textContent = detail;
  show('connecting', $('#connecting-title'));
}

function showError(code) {
  const [title, detail, action] = ERRORS[code] ?? ERRORS.server;
  $('#error-title').textContent = title;
  $('#error-detail').textContent = detail;
  $('#reload').hidden = action !== 'reload';
  $('#retry').hidden = action !== 'retry' || !retry;
  show('error', $('#error-title'));
}

/** 線上對局已經開始、還沒分出勝負、連線也還在 */
function inProgress() {
  return mode === 'online' && session?.status === 'playing' && !!session.game && !session.game.over;
}

function inviteLink(code) {
  return `${location.origin}${location.pathname}#${code}`;
}

function setHash(code) {
  const url = location.pathname + location.search + (code ? `#${code}` : '');
  if (url !== location.pathname + location.search + location.hash) history.replaceState(null, '', url);
}

/* ─── 隊伍 ─── */

/** 自己一個人用自定義的隊伍時（大廳、本機對下、跟電腦下）：color 那一方是自己的，另一方是原本的貓 */
function localLooks(color) {
  return { [color]: lookCard.look, [opposite(color)]: DEFAULT_LOOK };
}

/** 換隊伍，looks 是兩方的設定（look.js）。只重做有變的那一方；2D 的圖庫馬上換，3D 棋盤等 render() */
function dress(looks) {
  for (const side of ['w', 'b']) {
    if (JSON.stringify(teams[side]?.look) === JSON.stringify(looks[side])) continue;
    const team = makeTeam(looks[side], side), holder = document.createElement('template');
    holder.innerHTML = teamSheet(team);
    const sheet = holder.content.firstElementChild;
    if (sheets[side]) sheets[side].replaceWith(sheet);
    else document.body.prepend(sheet);
    sheets[side] = sheet;
    teams = { ...teams, [side]: team };
  }
}

/* ─── 畫面 ─── */

function currentGame() {
  return mode === 'online' ? session?.game : localGame;
}

function render() {
  const g = currentGame();
  if (!g) return;
  const online = mode === 'online';
  const movable = online ? (session.canMove ? session.myColor : null) : (g.over || g.turn === aiColor ? null : g.turn);
  view3d?.setTeams(teams);
  const key = [shownGameId, g.v, g.fen, orientation, movable].join('|');
  if (key !== boardKey) {
    boardKey = key;
    if (view3d) view3d.brief = !!g.timeControl;   // 計時的棋，吃子過場播短版
    board.update({
      position: g.board(),
      orientation,
      movable,
      lastMove: g.lastMove,
      check: g.inCheck ? g.kingSquare() : null,
      hearts: g.hearts,
    });
  }
  playEnding(g);
  renderHeader();
  renderPlayers(g);
  renderClocks();
  renderStatus(g);
  renderAiLoad();
  renderRequests();
  renderControls(g);
  renderMoves(g);
  $('#new').hidden = online;
  $('#new').classList.toggle('primary', !online && g.over);
  $('#leave').textContent = online ? '離開' : '回大廳';
  $('#chat').hidden = !online;
  if (online) chat.update(session, bubbleFor);
  else chat.clearBubbles();
  // 斷線滿 2 分鐘時重畫一次，顯示「宣告勝利」
  clearTimeout(abandonTimer);
  const wait = online ? session.abandonIn : null;
  if (wait > 0) abandonTimer = setTimeout(render, wait + 50);
  updateWakeLock();
  if (!online && aiColor) aiMove();
}

/** 開局、分出勝負的聲音；3D 棋盤改成演結局。只有看著它下完的才有，接回一盤下完了的棋不會再來一次 */
function playEnding(g) {
  const id = mode === 'online' ? shownGameId : g;
  if (!g.over) {
    if (live !== id && g.ply === 0) sound.play('game', 'start');
    live = id;
    return;
  }
  if (live !== id) return;
  live = null;
  const { winner } = g.result, me = mode === 'online' ? session.myColor : aiColor ? opposite(aiColor) : winner;
  if (!view3d?.finale(g.result)) sound.ending(!winner ? 'draw' : winner === me ? 'win' : 'lose');
}

/** 那個顏色的棋手名牌裡的對話泡泡 */
function bubbleFor(color) {
  return $(color === orientation ? '#player-bottom .bubble' : '#player-top .bubble');
}

function renderHeader() {
  const where = mode === 'local' ? (aiColor ? `跟電腦下・${ai.level.name}` : '本機對下') : mode === 'online' && roomCode ? `線上對局・房間 ${roomCode}` : '';
  $('#mode').textContent = where && currentGame()?.hearts ? `${where}・三滴血` : where;
  const conn = $('#conn');
  const s = screen === 'game' && mode === 'online' ? session : null;
  conn.hidden = !s;
  if (!s) return;
  conn.dataset.state = s.status === 'playing' ? 'ok' : 'lost';
  conn.textContent = s.status === 'playing' ? (s.syncing ? '同步中' : '已連線')
    : s.status === 'left' ? '對手已離開' : s.status === 'disconnected' ? '重新連線中' : '已斷線';
}

/** 上下兩個名牌，和坐在那裡的顏色 */
function seats() {
  return [[$('#player-top'), opposite(orientation)], [$('#player-bottom'), orientation]];
}

function renderPlayers(g) {
  for (const [el, color] of seats()) {
    const who = mode === 'online' ? `${color === session.myColor ? '你' : '對手'}・`
      : aiColor ? `${color === aiColor ? '電腦' : '你'}・` : '';
    el.querySelector('use').setAttribute('href', `#cat-${color}k`);
    el.querySelector('.name').textContent = `${who}${SIDE_NAMES[color]}`;
    el.classList.toggle('turn', !g.over && g.turn === color);
    renderHearts(el.querySelector('.hearts'), color, g.hearts?.[color]);
  }
}

/** 名牌上的血量（三滴血）：left 是 color 剩幾顆，其他玩法是 undefined */
function renderHearts(el, color, left) {
  el.hidden = left === undefined;
  const key = `${color}${left}`, was = el.dataset.key;
  if (el.hidden || key === was) return;
  el.dataset.key = key;
  el.setAttribute('aria-label', `剩 ${left} 顆心`);
  el.innerHTML = Array.from({ length: HEARTS }, (_, i) => {
    const cls = i < left ? 'heart' : i === left && was === `${color}${left + 1}` ? 'heart lost fresh' : 'heart lost';
    return `<svg class="${cls}" aria-hidden="true"><use href="#icon-heart"></use></svg>`;
  }).join('');
}

/** 名牌右邊的棋鐘：在跑的那方反白，快沒時間變紅。排好計時器，數字下次會變的時候再更新 */
function renderClocks() {
  const online = mode === 'online';
  const left = (online ? session?.clocks : localClock?.left) ?? null;
  const running = (online ? session?.ticking : localClock?.running) ?? null;
  for (const [el, color] of seats()) {
    const clock = el.querySelector('.clock');
    el.classList.toggle('timed', !!left);
    clock.hidden = !left;
    if (!left) continue;
    const text = formatClock(left[color]);
    if (clock.textContent !== text) clock.textContent = text;
    clock.classList.toggle('running', color === running);
    clock.classList.toggle('low', left[color] < LOW_MS);
  }
  const g = currentGame();
  sound.mood = g ? moodOf({ over: g.over, check: g.inCheck, hearts: g.hearts, low: !!running && left[running] < LOW_MS }) : 'calm';
  clearTimeout(clockTimer);
  // 對手的時間在這邊估計到 0 就停住，等對方送超時或棋步
  if (running && (left[running] > 0 || !online || running === session.myColor)) {
    clockTimer = setTimeout(clockTick, untilNextChange(left[running]));
  }
}

/** 棋鐘走到現在：時間用完就判超時（連線對下只判自己的），隔一陣子存一次檔 */
function clockTick() {
  if (mode === 'online' && session) {
    session.tick();
    if (performance.now() - savedAt > CLOCK_SAVE_MS) persist(session);
  } else if (mode === 'local' && localClock) {
    localClock.tick();
    if (localClock.expired) {
      playLocal(g => g.flag());
      render();
    }
  }
  renderClocks();
}

/** 有計時但還沒開始扣時間（雙方的第一步）：說明時制，加入者這時才知道房主選了什麼 */
function clockNote(g) {
  const tc = g.timeControl;
  return tc && !g.over && g.onClock === null ? `${timeControlName(tc)}：${timeControlText(tc)}。雙方各走一步之後開始計時。` : '';
}

/** 剛開局時的提醒：玩法（加入者這時才知道房主選了什麼）、時制 */
function openingNote(g) {
  return (g.hearts && g.ply < 2 && !g.over ? '三滴血：國王被將軍三次就輸。' : '') + clockNote(g);
}

/** 被將軍時的說明：三滴血說剩幾顆心，一般玩法用 other */
const checkedText = (g, other) => (g.hearts ? `，剩 ${g.hearts[g.turn]} 顆心` : other);

function renderStatus(g) {
  const online = mode === 'online';
  const [text, note, tone] = online ? onlineStatus(g) : localStatus(g);
  const status = $('#status');
  status.classList.toggle('over', tone === 'over');
  status.classList.toggle('bad', tone === 'bad');
  if (status.textContent !== text) status.textContent = text;   // 文字沒變就不動，螢幕閱讀器才不會重唸
  const noteEl = $('#note');
  noteEl.hidden = !note;
  if (noteEl.textContent !== note) noteEl.textContent = note;

  const reason = g.claimable();
  const canClaim = !!reason && (online ? session.canMove : !g.over && g.turn !== aiColor);
  $('#claim-row').hidden = !canClaim;
  if (canClaim) $('#claim').textContent = `${online || aiColor ? '' : SIDE_NAMES[g.turn]}要求和棋（${CLAIM_TEXT[reason]}）`;
}

/** 本機對下：[狀態, 補充說明, 樣式] */
function localStatus(g) {
  if (aiColor) return aiStatus(g);
  const r = g.result;
  if (r) return [RESULT_TEXT[r.reason](r, g), '', 'over'];
  return [g.inCheck ? `${SIDE_NAMES[g.turn]}被將軍了${checkedText(g, '')}` : `輪到${SIDE_NAMES[g.turn]}`, openingNote(g), ''];
}

/** 跟電腦下：[狀態, 補充說明, 樣式]。分出勝負時用「你」「電腦」稱呼 */
function aiStatus(g) {
  const r = g.result;
  if (r) {
    const [win, lose] = (ONLINE_RESULT[r.reason] ?? ['你贏了', '電腦贏了']).map(t => t.replace('對手', '電腦'));
    return [!r.winner ? RESULT_TEXT[r.reason](r, g) : r.winner === aiColor ? lose : win, '', 'over'];
  }
  // 錯誤訊息是 onnxruntime 的英文，不顯示，印在主控台
  if (ai?.failed) return ['電腦載入失敗', '模型可能沒下載成功。請確認網路連線，重新整理再試一次。', 'bad'];
  if (g.turn === aiColor) return [aiLoaded ? '電腦思考中…' : '電腦載入中…', '', ''];   // 載入的進度在 renderAiLoad
  return [g.inCheck ? `你被將軍了${checkedText(g, '，輪到你')}` : '輪到你', openingNote(g), ''];
}

/**
 * 跟電腦下：模型還在下載、準備時，狀態列下面的進度條（輪到你時也顯示，可以先走第一步）。載入好或失敗就收起來。
 * 下載有百分比；不知道總大小時是來回跑的進度條；下載完、編譯 WASM 和載入模型時寫「準備中」
 */
function renderAiLoad() {
  const show = mode === 'local' && !!aiColor && !aiLoaded && !ai?.failed;
  $('#ai-load').hidden = !show;
  if (!show) return;
  const bar = $('#ai-progress');
  const p = aiLoad;
  let text;
  if (p?.done) {
    bar.removeAttribute('value');
    text = '電腦準備中…';
  } else if (p?.total) {
    const f = Math.min(1, p.loaded / p.total);
    bar.value = f;
    text = `電腦下載中 ${Math.floor(f * 100)}%`;
  } else {
    bar.removeAttribute('value');
    text = p?.loaded ? `電腦下載中 ${(p.loaded / 1e6).toFixed(1)} MB` : '電腦下載中…';
  }
  const label = $('#ai-load-text');
  if (label.textContent !== text) label.textContent = text;
}

/** 線上對局：[狀態, 補充說明, 樣式] */
function onlineStatus(g) {
  const s = session;
  if (s.status === 'error') {
    const [title, detail] = VERSION_ERRORS[s.error] ?? ERRORS[s.error] ?? ERRORS.protocol;
    return [title, detail, 'bad'];
  }
  const r = g.result;
  if (r) {
    const [win, lose] = ONLINE_RESULT[r.reason] ?? ['你贏了', '對手贏了'];
    const text = !r.winner ? RESULT_TEXT[r.reason](r, g) : r.winner === s.myColor ? win : lose;
    const note = s.status === 'left' ? '對手離開了房間。' : s.status === 'disconnected' ? '連線中斷了。' : '';
    return [text, note, 'over'];
  }
  if (s.status === 'left') return ['對手離開了', '', 'bad'];
  if (s.status === 'disconnected') {
    const why = s.role === 'host' ? '對手可能關掉了網頁，或網路斷了。' : '房主可能關掉了網頁，或網路斷了。';
    return ['連線中斷', `${why}${g.timeControl ? '棋鐘暫停中。' : ''}對手斷線 ${ABANDON_MS / 60000} 分鐘之後，可以宣告勝利。`, 'bad'];
  }
  if (s.syncing) return ['正在同步棋局…', '', ''];
  if (g.turn === s.myColor) return [g.inCheck ? `你被將軍了${checkedText(g, '，輪到你')}` : '輪到你', openingNote(g), ''];
  return [g.inCheck ? `將軍！${g.hearts ? `對手剩 ${g.hearts[g.turn]} 顆心，` : ''}等對手走` : '等對手走', openingNote(g), ''];
}

/** 提和／和棋、悔棋、投降（對局中），再來一局（線上、結束後） */
function renderControls(g) {
  const online = mode === 'online';
  const s = session;
  const playing = !g.over && (!online || s.status === 'playing');
  $('#controls').hidden = !playing;
  // 棋局結束（或對手離開、出錯，下不下去）才能匯出：對局中一鍵開 lichess 分析等於開引擎。
  // 連線中斷還會接回來，也不能匯出
  $('#pgn').hidden = playing || (!g.over && s?.status === 'disconnected');
  if (playing) {
    $('#draw').textContent = online ? '提和' : '和棋';
    $('#draw').hidden = !!aiColor && !online;   // 電腦不接受提和（要求和棋的條件到了還是可以要求）
    $('#draw').disabled = online && !s.canOfferDraw;
    $('#undo').disabled = online ? !s.canRequestUndo : g.undoTarget(undoRequester(g)) === null;
    $('#resign').textContent = online || aiColor ? '投降' : `${SIDE_NAMES[g.turn]}投降`;
    $('#resign').disabled = online && !s.canResign;
  }
  const after = online && g.over && s.status !== 'error';
  $('#after').hidden = !after;
  if (after) {
    const r = s.requests.rematch;
    const rematch = $('#rematch');
    rematch.textContent = r.peer && !r.me ? '同意再來一局' : r.me ? '等對手回應…' : '再來一局';
    rematch.disabled = !s.canRematch;
  }
}

/** 線上對局的請求和提示：對方的請求可以同意、拒絕；自己的請求顯示等待中 */
function renderRequests() {
  const items = mode === 'online' && session ? requestItems(session) : [];
  const key = JSON.stringify(items);
  if (key === requestsKey) return;   // 沒變就不重建，按鈕才不會一直失去焦點
  requestsKey = key;
  const box = $('#requests');
  box.hidden = !items.length;
  box.replaceChildren(...items.map(([text, kind, actions = []]) => {
    const div = document.createElement('div');
    div.className = `request ${kind}`;
    const p = document.createElement('p');
    p.textContent = text;
    div.append(p);
    if (actions.length) {
      const row = document.createElement('div');
      row.className = 'actions';
      for (const [label, act, primary] of actions) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = primary ? 'btn primary' : 'btn';
        b.dataset.act = act;
        b.textContent = label;
        row.append(b);
      }
      div.append(row);
    }
    return div;
  }));
}

/** [文字, 種類（incoming 對方的請求、pending 自己的、notice 提示）, 按鈕] */
function requestItems(s) {
  if (!s.game) return [];
  if (s.status === 'error' && VERSION_ERRORS[s.error]) return [[VERSION_ERRORS[s.error][2], 'notice', [['重新整理', 'reload', true]]]];
  if (s.status === 'disconnected') return reconnectItems(s);
  if (s.status !== 'playing') return [];
  const r = s.requests;
  const items = [];
  if (r.draw.me) items.push(['你提議和棋，等對手回應…', 'pending']);
  else if (r.draw.peer) items.push(['對手提議和棋', 'incoming', [['同意和棋', 'accept-draw', true], ['拒絕', 'decline-draw']]]);
  if (r.undo.me) items.push(['你要求悔棋，等對手回應…', 'pending']);
  else if (r.undo.peer) {
    const text = s.undoSteps === 2 ? '對手想悔棋：收回兩步（包含你剛走的那步）' : '對手想悔棋：收回剛走的那步';
    items.push([text, 'incoming', [['同意悔棋', 'accept-undo', true], ['拒絕', 'decline-undo']]]);
  }
  if (r.rematch.me && !r.rematch.peer) items.push(['你想再來一局，等對手回應…', 'pending']);
  else if (r.rematch.peer && !r.rematch.me) items.push(['對手想再來一局，按「同意再來一局」就開始（顏色互換）', 'incoming']);
  if (s.notice) items.push([NOTICES[s.notice], 'notice']);
  return items;
}

/** 連線中斷時：重連的進度、斷線太久時的選擇 */
function reconnectItems(s) {
  const items = [];
  if (s.canAbandon) {
    items.push([`對手已經斷線超過 ${ABANDON_MS / 60000} 分鐘。可以宣告勝利、以和棋結束，或繼續等對方回來。`, 'incoming',
      [['宣告勝利', 'abandon-win', true], ['和棋結束', 'abandon-draw']]]);
  }
  const tried = rejoinTries ? `（已經試了 ${rejoinTries} 次）` : '';
  if (s.role === 'guest') {
    items.push([s.linked ? '連上了，正在同步棋局…' : `正在重新連線…${tried}`, 'pending', s.linked ? [] : [['立即重連', 'reconnect']]]);
  } else if (hosting === 'claiming') {
    items.push([`正在拿回房間碼…${tried}剛才的連線如果沒有正常關掉，要等配對伺服器放掉，最多約 1 分半鐘。`, 'pending']);
  } else {
    items.push([s.linked ? '對手連回來了，正在同步棋局…' : '等對手連回來…', 'pending']);
  }
  return items;
}

function renderMoves(g) {
  const sans = g.history();
  const last = sans.length - 1;
  const cell = i => `<span${i === last ? ' class="cur"' : ''}>${sans[i] ?? ''}</span>`;
  let html = '';
  for (let i = 0; i < sans.length; i += 2) {
    html += `<li><span class="no">${i / 2 + 1}.</span>${cell(i)}${cell(i + 1)}</li>`;
  }
  $('#time-control').textContent = [g.hearts ? '三滴血' : '', g.timeControl ? `時制 ${timeControlName(g.timeControl)}` : ''].filter(Boolean).join('・');
  const list = $('#moves');
  list.innerHTML = html || '<li class="empty">還沒有棋步</li>';
  list.scrollTop = list.scrollHeight;
}

const pad = n => String(n).padStart(2, '0');
/** PGN 的日期格式：2026.12.13 */
function pgnDate(d) {
  return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;
}
/** 下載檔名用：20261213-2130 */
function fileStamp(d) {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
}

/** lichess 只讀網址裡棋步的前 5000 個字 */
const LICHESS_PGN_MAX = 5000;

/**
 * lichess 的分析頁：網址帶棋步，只送棋步、不送 PGN 的標籤（棋局都從標準開局開始）。
 * lichess 收到後先解碼，再把 _ 和 + 都換成空白（lila 的 UserAnalysis.pgn），所以空白用 _，
 * 將軍、將死的 + # 拿掉（lichess 會自己算）。超過長度上限就在完整的一步截斷，不送半步
 */
function lichessUrl(g) {
  let path = '';
  for (const [i, san] of g.history().entries()) {
    const token = encodeURIComponent(`${i % 2 ? '' : `${i / 2 + 1}.`}${san.replace(/[+#]/g, '')}`);
    if (path.length + 1 + token.length > LICHESS_PGN_MAX) break;
    path += (path ? '_' : '') + token;
  }
  return path ? `https://lichess.org/analysis/pgn/${path}` : 'https://lichess.org/analysis';
}

function setFavicon() {
  const link = document.createElement('link');
  link.rel = 'icon';
  link.type = 'image/svg+xml';
  link.href = `data:image/svg+xml,${encodeURIComponent(standaloneSvg(PIECES.p, PALETTES.w))}`;
  document.head.append(link);
}
