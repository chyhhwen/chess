// 進入點：大廳、等待對手、連線中、錯誤提示、對局（畫面流程見架構文件第 11 節）。
// 本機對下直接用 Game；線上對局用 Session（協定）＋ net.js（PeerJS）；聊天的畫面在 chat.js。
import { Game, opposite } from './game.js';
import { Board, SIDE_NAMES } from './board.js';
import { symbolSheet, standaloneSvg, iconSheet } from './sprite.js';
import { PIECES, PALETTES } from '../pieces/cats.js';
import { EMOTES, EMOTE_PALETTES, EMOTE_BOX } from '../pieces/emotes.js';
import { ChatView } from './chat.js';
import { newRoomCode, parseRoomCode, hostPeerId } from './protocol.js';
import { Session, GRACE_MS } from './session.js';
import { hostRoom, joinRoom } from './net.js';

/** 本機對下的結果（用白方、黑方稱呼） */
const RESULT_TEXT = {
  checkmate: r => `將死，${SIDE_NAMES[r.winner]}勝`,
  resign: r => `${SIDE_NAMES[opposite(r.winner)]}投降，${SIDE_NAMES[r.winner]}勝`,
  stalemate: () => '逼和，和棋',
  insufficient: () => '雙方子力都不足以將死，和棋',
  fivefold: () => '同一局面出現五次，自動和棋',
  seventyfive: () => '連續 75 回合沒有吃子或動兵，自動和棋',
  threefold: () => '同一局面出現三次，要求和棋成立',
  fifty: () => '連續 50 回合沒有吃子或動兵，要求和棋成立',
  agreement: () => '雙方同意和棋',
};
/** 線上對局分出勝負時改用「你」「對手」稱呼：[自己贏, 自己輸]；和棋跟本機一樣 */
const ONLINE_RESULT = {
  checkmate: ['將死對手，你贏了', '你被將死了，對手贏了'],
  resign: ['對手投降，你贏了', '你投降了，對手贏了'],
};
const CLAIM_TEXT = { threefold: '三次重複局面', fifty: '50 回合規則' };
/** Session.notice → 提示文字 */
const NOTICES = {
  'draw-declined': '對手拒絕了和棋。',
  'undo-declined': '對手拒絕了悔棋。',
  'undo-accepted': '對手同意悔棋，輪到你重走。',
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
};

const $ = sel => document.querySelector(sel);
const SCREENS = ['lobby', 'waiting', 'connecting', 'error', 'game'];

let screen = null;          // 目前的畫面
let mode = null;            // 'local' | 'online' | null（大廳）
let localGame = null;       // 本機對下的棋局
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

document.body.insertAdjacentHTML('afterbegin', symbolSheet(PIECES, PALETTES, { prefix: 'cat' }));
document.body.insertAdjacentHTML('afterbegin', iconSheet(EMOTES, EMOTE_PALETTES, { prefix: 'emote', box: EMOTE_BOX }));
setFavicon();

const board = new Board($('#board'), {
  targets: sq => currentGame().targets(sq),
  onMove: uci => {
    if (mode === 'online') session?.move(uci);
    else localGame.move(uci);
    render();
  },
});

const chat = new ChatView({
  log: $('#chat-log'),
  form: $('#chat-form'),
  emotes: $('#emotes'),
  onText: text => !!session?.sendChat(text),
  onEmote: emote => session?.sendEmote(emote),
});

/* ─── 大廳 ─── */

$('#create').addEventListener('click', () => createRoom($('input[name="color"]:checked').value));
$('#local').addEventListener('click', startLocal);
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
  navigator.share({ title: 'P2P 西洋棋', text: `來下一盤西洋棋！房間碼 ${roomCode}`, url: inviteLink(roomCode) })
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
  else localGame.claimDraw();
  render();
});
$('#draw').addEventListener('click', () => {
  if (mode === 'online') session?.offerDraw();
  else if (confirm('雙方同意和棋？')) localGame.acceptDraw(localGame.turn);
  render();
});
$('#undo').addEventListener('click', () => {
  if (mode === 'online') session?.requestUndo();
  else localGame.acceptUndo(opposite(localGame.turn));   // 本機：收回上一步
  render();
});
$('#resign').addEventListener('click', () => {
  if (mode === 'online') {
    if (confirm('確定要投降嗎？')) session?.resign();
  } else if (confirm(`${SIDE_NAMES[localGame.turn]}要投降嗎？`)) {
    localGame.resign(localGame.turn);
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
  render();
});
$('#flip').addEventListener('click', () => {
  orientation = opposite(orientation);
  chat.clearBubbles();   // 泡泡跟著名牌走，翻過來就不對了
  render();
});
$('#new').addEventListener('click', () => {
  if (localGame.v > 0 && !localGame.over && !confirm('放棄這一盤，開新局？')) return;
  localGame = new Game();
  gameDate = new Date();
  render();
});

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
  }
  toLobby();
});

// 對局中重新整理或關掉分頁會斷線（重連在里程碑 4），先讓瀏覽器問一下。
// 沒操作過的網頁瀏覽器不准問（還會在主控台報錯），就不問了
addEventListener('beforeunload', e => {
  if (!inProgress() || navigator.userActivation?.hasBeenActive === false) return;
  e.preventDefault();
  e.returnValue = true;
});

// 已經開著網頁時又點了另一個邀請連結
addEventListener('hashchange', () => {
  const code = parseRoomCode(location.hash);
  if (code && (screen === 'lobby' || screen === 'error')) join(code);
});

const startCode = parseRoomCode(location.hash);
if (startCode) join(startCode);
else toLobby();

/* ─── 流程 ─── */

function show(name, focus) {
  screen = name;
  for (const id of SCREENS) $(`#${id}`).hidden = id !== name;
  renderHeader();
  focus?.focus();
}

/** 開始新的流程：中止上一個還在連線的流程 */
function newFlow() {
  flow.abort();
  flow = new AbortController();
  return flow.signal;
}

/** 收掉線上對局。對局還沒結束時 Session.leave() 會先投降；等連線關好再釋放 PeerJS */
function closeOnline() {
  const s = session;
  const n = net;
  session = null;
  net = null;
  shownGameId = null;
  chat.reset();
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
  roomCode = null;
  setHash(null);
  show('lobby');
}

function startLocal() {
  newFlow();
  closeOnline();
  mode = 'local';
  localGame = new Game();
  gameDate = new Date();
  roomCode = null;
  orientation = 'w';
  show('game');
  render();
}

async function createRoom(color) {
  const signal = newFlow();
  closeOnline();
  mode = 'online';
  roomCode = null;
  retry = () => createRoom(color);
  showConnecting('建立房間', '正在連到配對伺服器…');
  for (let i = 0; i < 5; i++) {   // 房間碼撞到別人正在用的就換一個
    const code = newRoomCode();
    const s = new Session({ role: 'host', peerId: hostPeerId(code), color, onChange: changed });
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
    session = new Session({ role: 'guest', peerId: joined.peerId, onChange: changed });
    session.attach(joined.link);
    $('#connecting-detail').textContent = '連上了，等房主開局…';
  } catch (err) {
    if (!signal.aborted) fail(err);
  }
}

function fail(err) {
  if (!err?.code) console.error(err);   // 不是預期中的錯誤（程式出錯）
  showError(err?.code ?? 'server');
}

/** Session 狀態有變 */
function changed(s) {
  if (s !== session) return;   // 已經離開的舊連線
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

/* ─── 畫面 ─── */

function currentGame() {
  return mode === 'online' ? session?.game : localGame;
}

function render() {
  const g = currentGame();
  if (!g) return;
  const online = mode === 'online';
  const movable = online ? (session.canMove ? session.myColor : null) : (g.over ? null : g.turn);
  const key = [shownGameId, g.v, g.fen, orientation, movable].join('|');
  if (key !== boardKey) {
    boardKey = key;
    board.update({
      position: g.board(),
      orientation,
      movable,
      lastMove: g.lastMove,
      check: g.inCheck ? g.kingSquare() : null,
    });
  }
  renderHeader();
  renderPlayers(g);
  renderStatus(g);
  renderRequests();
  renderControls(g);
  renderMoves(g);
  $('#new').hidden = online;
  $('#new').classList.toggle('primary', !online && g.over);
  $('#leave').textContent = online ? '離開' : '回大廳';
  $('#chat').hidden = !online;
  if (online) chat.update(session, bubbleFor);
  else chat.clearBubbles();
}

/** 那個顏色的棋手名牌裡的對話泡泡 */
function bubbleFor(color) {
  return $(color === orientation ? '#player-bottom .bubble' : '#player-top .bubble');
}

function renderHeader() {
  $('#mode').textContent = mode === 'local' ? '本機對下' : mode === 'online' && roomCode ? `線上對局・房間 ${roomCode}` : '';
  const conn = $('#conn');
  const s = screen === 'game' && mode === 'online' ? session : null;
  conn.hidden = !s;
  if (!s) return;
  conn.dataset.state = s.status === 'playing' ? 'ok' : 'lost';
  conn.textContent = s.status === 'playing' ? '已連線' : s.status === 'left' ? '對手已離開' : '已斷線';
}

function renderPlayers(g) {
  const seats = [[$('#player-top'), opposite(orientation)], [$('#player-bottom'), orientation]];
  for (const [el, color] of seats) {
    const who = mode === 'online' ? `${color === session.myColor ? '你' : '對手'}・` : '';
    el.querySelector('use').setAttribute('href', `#cat-${color}k`);
    el.querySelector('.name').textContent = `${who}${SIDE_NAMES[color]}`;
    el.classList.toggle('turn', !g.over && g.turn === color);
  }
}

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
  const canClaim = !!reason && (online ? session.canMove : !g.over);
  $('#claim-row').hidden = !canClaim;
  if (canClaim) $('#claim').textContent = `${online ? '' : SIDE_NAMES[g.turn]}要求和棋（${CLAIM_TEXT[reason]}）`;
}

/** 本機對下：[狀態, 補充說明, 樣式] */
function localStatus(g) {
  const r = g.result;
  if (r) return [RESULT_TEXT[r.reason](r), '', 'over'];
  return [g.inCheck ? `${SIDE_NAMES[g.turn]}被將軍了` : `輪到${SIDE_NAMES[g.turn]}`, '', ''];
}

/** 線上對局：[狀態, 補充說明, 樣式] */
function onlineStatus(g) {
  const s = session;
  if (s.status === 'error') {
    const [title, detail] = ERRORS[s.error] ?? ERRORS.protocol;
    return [title, detail, 'bad'];
  }
  const r = g.result;
  if (r) {
    const [win, lose] = ONLINE_RESULT[r.reason] ?? ['你贏了', '對手贏了'];
    const text = !r.winner ? RESULT_TEXT[r.reason](r) : r.winner === s.myColor ? win : lose;
    const note = s.status === 'left' ? '對手離開了房間。' : s.status === 'disconnected' ? '連線已經中斷。' : '';
    return [text, note, 'over'];
  }
  if (s.status === 'left') return ['對手離開了', '', 'bad'];
  if (s.status === 'disconnected') return ['連線中斷', '對手可能關掉了網頁，或網路斷線了。', 'bad'];
  if (g.turn === s.myColor) return [g.inCheck ? '你被將軍了，輪到你' : '輪到你', '', ''];
  return [g.inCheck ? '將軍！等對手走' : '等對手走', '', ''];
}

/** 提和／和棋、悔棋、投降（對局中），再來一局（線上、結束後） */
function renderControls(g) {
  const online = mode === 'online';
  const s = session;
  const playing = !g.over && (!online || s.status === 'playing');
  $('#controls').hidden = !playing;
  // 棋局結束（或連線斷了、下不下去）才能匯出：對局中一鍵開 lichess 分析等於開引擎
  $('#pgn').hidden = playing;
  if (playing) {
    $('#draw').textContent = online ? '提和' : '和棋';
    $('#draw').disabled = online && !s.canOfferDraw;
    $('#undo').disabled = online ? !s.canRequestUndo : g.undoTarget(opposite(g.turn)) === null;
    $('#resign').textContent = online ? '投降' : `${SIDE_NAMES[g.turn]}投降`;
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
  if (s.status !== 'playing' || !s.game) return [];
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

function renderMoves(g) {
  const sans = g.history();
  const last = sans.length - 1;
  const cell = i => `<span${i === last ? ' class="cur"' : ''}>${sans[i] ?? ''}</span>`;
  let html = '';
  for (let i = 0; i < sans.length; i += 2) {
    html += `<li><span class="no">${i / 2 + 1}.</span>${cell(i)}${cell(i + 1)}</li>`;
  }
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
