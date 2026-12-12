// 唯一碰 PeerJS 的檔案：開房間、加入房間，把 PeerJS 的連線包成 session.js 要的 link。
// PeerJS 由 index.html 用 <script> 載入（vendor/peerjs.min.js），掛在 window.peerjs.Peer。
import { hostPeerId, parseMessage, MAX_MESSAGE_LENGTH } from './protocol.js';

/**
 * 只用公開 STUN（架構文件第 3 節：第一版不接 TURN）。
 * PeerJS 預設的 config 另外帶了 peerjs.com 的免費 TURN，這裡整個蓋掉；要改用 TURN 時改這一行
 */
const ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }];
const PEER_OPTIONS = { config: { iceServers: ICE_SERVERS }, debug: 0 };

const SERVER_TIMEOUT = 15000;    // 連上配對伺服器（PeerJS 公用伺服器）
const CONNECT_TIMEOUT = 20000;   // 配對之後打通 P2P 連線。找不到房間時，伺服器約 5 秒後回報
const PENDING_TIMEOUT = 30000;   // 房主：連進來但一直沒打通的連線
const RETRY_MAX = 30000;         // 房主跟配對伺服器斷線後重新登記的最長間隔

/**
 * code：
 *   unsupported  瀏覽器不支援 WebRTC
 *   load         PeerJS 沒載入（網路斷了，或部署少了檔案）
 *   taken        房間碼正在被別人用（房主換一個重試）
 *   not-found    找不到房間
 *   server       連不上配對伺服器
 *   p2p          配對到了，但 P2P 連線打不通（可能是網路環境限制）
 *   aborted      使用者按了取消（signal）
 */
export class NetError extends Error {
  constructor(code, cause) {
    super(code, { cause });
    this.name = 'NetError';
    this.code = code;
  }
}

const ERROR_CODES = {
  'browser-incompatible': 'unsupported',
  'unavailable-id': 'taken',
  'peer-unavailable': 'not-found',
  'webrtc': 'p2p',
  'negotiation-failed': 'p2p',
  'connection-closed': 'p2p',
};
const toNetError = err => err instanceof NetError ? err : new NetError(ERROR_CODES[err?.type] ?? 'server', err);

function peerClass() {
  if (typeof globalThis.RTCPeerConnection !== 'function') throw new NetError('unsupported');
  const Peer = globalThis.peerjs?.Peer ?? globalThis.Peer;
  if (typeof Peer !== 'function') throw new NetError('load');
  return Peer;
}

/**
 * 還開著的 Peer。關分頁、重新整理時主動關掉：
 * 瀏覽器自己收掉分頁時不會通知對方，對方要等 ICE 逾時（20 秒以上）才知道；主動關就是馬上
 */
const livePeers = new Set();
globalThis.addEventListener?.('pagehide', () => {
  for (const peer of livePeers) peer.destroy();
});

function newPeer(...args) {
  const peer = new (peerClass())(...args);
  livePeers.add(peer);
  peer.on('close', () => livePeers.delete(peer));
  return peer;
}

/**
 * 用房間碼開房間：向配對伺服器登記 p2pchess-<房間碼>，等人連進來。
 * 每條打通的連線包成 link 交給 onLink。onServer(true/false) 回報跟配對伺服器的連線狀態。
 * 登記好之後完成，給 { code, peerId, close }；房間碼被用走時以 NetError('taken') 失敗。
 * signal 在登記好之前中止就放棄；登記好之後要關房間請呼叫 close()
 */
export function hostRoom(code, { onLink, onServer = () => {}, signal }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) throw new NetError('aborted');
    const peer = newPeer(hostPeerId(code), PEER_OPTIONS);
    let opened = false;
    let closed = false;
    let retries = 0;
    let retryTimer = null;
    const timer = setTimeout(() => fail(new NetError('server')), SERVER_TIMEOUT);
    signal?.addEventListener('abort', () => fail(new NetError('aborted')), { once: true });

    function fail(err) {
      if (opened || closed) return;
      closed = true;
      clearTimeout(timer);
      peer.destroy();
      reject(err);
    }

    peer.on('open', () => {
      retries = 0;
      if (opened) return onServer(true);   // 重新登記成功
      if (closed) return;
      opened = true;
      clearTimeout(timer);
      resolve({
        code,
        peerId: peer.id,
        close() {
          closed = true;
          clearTimeout(retryTimer);
          peer.destroy();
        },
      });
    });

    peer.on('connection', conn => {
      if (closed || conn.serialization !== 'raw' || !conn.reliable) {
        conn.close();   // 不是這個程式的連線
        return;
      }
      const expire = setTimeout(() => conn.close(), PENDING_TIMEOUT);
      conn.on('open', () => {
        clearTimeout(expire);
        if (closed) conn.close();
        else onLink(wrap(conn));
      });
      conn.on('close', () => clearTimeout(expire));
      conn.on('error', err => console.warn('[net] 連進來的連線出錯：', err.type, err.message));
    });

    // 跟配對伺服器斷了（網路切換、伺服器重開）：已經連上的對局不受影響，但要重新登記，別人才找得到房間。
    // 伺服器可能還留著舊的登記（最多約 60 秒），所以失敗就隔久一點再試
    peer.on('disconnected', () => {
      if (closed || peer.destroyed) return;
      onServer(false);
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => {
        if (!closed && !peer.destroyed && peer.disconnected) peer.reconnect();
      }, Math.min(RETRY_MAX, 1000 * 2 ** retries++));
    });

    peer.on('error', err => {
      if (!opened) fail(toNetError(err));
      else console.warn('[net] 配對伺服器：', err.type, err.message);
    });
  });
}

/**
 * 用房間碼連到房主。連線打通之後完成，給 { peerId, link, close }：
 * peerId 是自己的隨機 id；close() 在 link 關掉之後呼叫，釋放跟配對伺服器的連線。
 * signal 在打通之前中止就放棄
 */
export function joinRoom(code, { signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) throw new NetError('aborted');
    const peer = newPeer(PEER_OPTIONS);
    let settled = false;
    let timer = setTimeout(() => fail(new NetError('server')), SERVER_TIMEOUT);
    signal?.addEventListener('abort', () => fail(new NetError('aborted')), { once: true });

    function fail(err) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      peer.destroy();
      reject(err);
    }

    peer.on('open', id => {
      if (settled) return;
      clearTimeout(timer);
      timer = setTimeout(() => fail(new NetError('p2p')), CONNECT_TIMEOUT);
      const conn = peer.connect(hostPeerId(code), { reliable: true, serialization: 'raw' });
      conn.on('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ peerId: id, link: wrap(conn), close: () => peer.destroy() });
      });
      conn.on('error', err => fail(toNetError(err)));
      conn.on('close', () => fail(new NetError('p2p')));
    });

    peer.on('error', err => {
      if (!settled) fail(toNetError(err));
      else console.warn('[net] 配對伺服器：', err.type, err.message);
    });
  });
}

/** PeerJS 的 DataConnection → session.js 要的 link（介面見 session.js 開頭） */
function wrap(conn) {
  let receive = () => {};
  let lost = () => {};
  let done = false;      // 已經關了，或自己正在關
  let closing = null;    // 自己呼叫 close() 之後的 Promise，重複呼叫拿到同一個

  conn.on('data', data => {
    if (done) return;
    const msg = typeof data === 'string' && data.length <= MAX_MESSAGE_LENGTH ? parseMessage(data) : null;
    if (msg) receive(msg);
    else console.warn('[net] 丟掉看不懂的訊息：', typeof data === 'string' ? data.slice(0, 120) : data);
  });
  conn.on('close', () => {
    if (done) return;
    done = true;
    lost();
  });
  conn.on('error', err => {
    if (err.type !== 'connection-closed') console.warn('[net] 連線出錯：', err.type, err.message);
  });

  // 對方網路斷了或當掉時，Chrome 的 iceConnectionState 常常停在 disconnected、不會變 failed，
  // 而 PeerJS 只在 failed 時關連線。改看 connectionState，failed 就當作斷線（約 20 秒）。
  // 更快的偵測（PING／PONG）在里程碑 4
  const pc = conn.peerConnection;
  pc?.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') conn.close();
  });

  return {
    send(msg) {
      if (!done && conn.open) conn.send(JSON.stringify(msg));
    },
    close(waitMs = 0) {
      if (closing) return closing;
      if (done) {   // 對方已經關了
        conn.close();
        return (closing = Promise.resolve());
      }
      done = true;
      return (closing = new Promise(resolve => {
        let timer = null;
        const finish = () => {
          clearTimeout(timer);
          conn.off('close', finish);
          conn.close();
          resolve();
        };
        if (waitMs > 0 && conn.open) {
          // PeerJS 的 close() 會馬上關掉整條 RTCPeerConnection，還沒送完的訊息會不見。
          // 所以先等對方收到 LEAVE／ROOM_FULL 之後自己關，最多等 waitMs
          timer = setTimeout(finish, waitMs);
          conn.on('close', finish);
        } else {
          finish();
        }
      }));
    },
    onMessage(fn) { receive = fn; },
    onClose(fn) { lost = fn; },
  };
}
