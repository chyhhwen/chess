// 唯一碰 PeerJS 的檔案：開房間、加入房間、重試，把 PeerJS 的連線包成 session.js 要的 link（架構文件第 4、8 節）。
// PeerJS 由 index.html 用 <script> 載入（vendor/peerjs.min.js），掛在 window.peerjs.Peer。
//
// 斷線偵測：每條連線每 3 秒送一次 PING，對方回 PONG；連續 3 次沒收到任何訊息就當作斷線、關掉連線。
// 網頁回到前景時馬上送一次 PING，3 秒內沒回應也當作斷線（手機鎖螢幕、切到別的 App 時連線很容易斷）。
// PING、PONG 在這裡處理掉，不會交給 session.js。
//
// 網址加上 ?debug 時多一個 window.p2pDebug（測試用）：delay(ms) 延遲送出、freeze() 不送不收、drop() 關掉連線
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
const RETRY_MAX = 10000;         // 重試的間隔逐步拉長，最長 10 秒（重新登記房間碼、加入者重連）
const PING_MS = 3000;            // 多久送一次 PING
const LOST_MS = PING_MS * 3 + 1000;   // 這麼久沒收到任何訊息（連續 3 次沒有 PONG）就當作斷線
const CHECK_MS = 3000;           // 回到前景時送 PING，等這麼久沒有回應就當作斷線
const SETTLE_MS = 5000;          // 房主重新登記後這麼久沒再斷線，就當作登記好了（見 reregister）

/** 重試時值得再試的錯誤（瀏覽器不支援、PeerJS 沒載入這種再試也沒用） */
const RETRYABLE = new Set(['taken', 'not-found', 'server', 'p2p']);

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

/** 還開著的連線（wrap 出來的），回到前景時要逐一檢查 */
const liveLinks = new Set();
globalThis.document?.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') for (const link of liveLinks) link.check();
});

/** 測試用的除錯開關（網址帶 ?debug 才有） */
const debug = { delay: 0, frozen: false };
if (globalThis.location && new URLSearchParams(location.search).has('debug')) {
  globalThis.p2pDebug = {
    /** 之後送出的訊息都延遲 ms 毫秒（順序不變），用來製造雙方同時送出的交錯 */
    delay(ms) { debug.delay = ms; },
    /**
     * 不送也不收（PING 也不回），模擬網路突然斷掉、對方沒收到任何通知。
     * freeze(false) 恢復時關掉現有的連線：凍結期間的訊息丟掉了（真的網路只會整條斷，不會只掉訊息），留著會卡住
     */
    freeze(on = true) {
      debug.frozen = on;
      if (!on) for (const link of liveLinks) link.drop();
    },
    /** 直接關掉所有連線，雙方都會馬上發現 */
    drop() { for (const link of liveLinks) link.drop(); },
  };
}

function newPeer(...args) {
  const peer = new (peerClass())(...args);
  livePeers.add(peer);
  peer.on('close', () => livePeers.delete(peer));
  return peer;
}

/**
 * 用房間碼開房間：向配對伺服器登記 p2pchess-<房間碼>，等人連進來。
 * 每條打通的連線包成 link 交給 onLink。onServer(true/false) 回報跟配對伺服器的連線狀態。
 * 登記好之後完成，給 { code, peerId, close, wake }；房間碼被用走時以 NetError('taken') 失敗
 * （房主重新整理後，舊的登記如果沒關乾淨，配對伺服器要約 90 秒才會放掉，這段時間也是 taken）。
 * signal 在登記好之前中止就放棄；登記好之後要關房間請呼叫 close()。
 * wake()：跟配對伺服器斷線、正在等下一次重新登記時，馬上再試（網路恢復、回到前景時呼叫）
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

    function reregister() {
      clearTimeout(retryTimer);
      if (closed || peer.destroyed || !peer.disconnected) return;
      peer.reconnect();
      // 伺服器還留著舊的登記（同一個 token）時會直接接受、不回 OPEN，PeerJS 就不會有 open 事件：
      // 過一陣子沒有再斷線就當作成功
      retryTimer = setTimeout(() => {
        if (closed || peer.destroyed || peer.disconnected) return;
        retries = 0;
        onServer(true);
      }, SETTLE_MS);
    }
    function wake() {
      if (closed || peer.destroyed || !peer.disconnected) return;
      retries = 0;
      reregister();
    }
    const onVisible = () => { if (document.visibilityState === 'visible') wake(); };

    peer.on('open', () => {
      retries = 0;
      if (opened) return onServer(true);   // 重新登記成功
      if (closed) return;
      opened = true;
      clearTimeout(timer);
      globalThis.addEventListener?.('online', wake);
      globalThis.document?.addEventListener('visibilitychange', onVisible);
      resolve({
        code,
        peerId: peer.id,
        wake,
        close() {
          closed = true;
          clearTimeout(retryTimer);
          globalThis.removeEventListener?.('online', wake);
          globalThis.document?.removeEventListener('visibilitychange', onVisible);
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

    // 跟配對伺服器斷了（網路切換、伺服器重開）：已經連上的對局不受影響，但要重新登記，加入者斷線時才連得回來。
    // 同一個 Peer 重新登記會帶同樣的 token，伺服器還留著舊的登記也能馬上拿回；失敗就隔久一點再試
    peer.on('disconnected', () => {
      if (closed || peer.destroyed) return;
      onServer(false);
      clearTimeout(retryTimer);
      retryTimer = setTimeout(reregister, Math.min(RETRY_MAX, 1000 * 2 ** retries++));
    });

    peer.on('error', err => {
      if (!opened) fail(toNetError(err));
      else console.warn('[net] 配對伺服器：', err.type, err.message);
    });
  });
}

/**
 * 用房間碼連到房主。連線打通之後完成，給 { peerId, link, close }：
 * peerId 是自己的隨機 id（每次都不一樣）；close() 在 link 關掉之後呼叫，釋放跟配對伺服器的連線。
 * signal 在打通之前中止就放棄。timeout：連配對伺服器、打通連線各自最多等多久（重連時用短一點的）
 */
export function joinRoom(code, { signal, timeout } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) throw new NetError('aborted');
    const peer = newPeer(PEER_OPTIONS);
    let settled = false;
    let timer = setTimeout(() => fail(new NetError('server')), timeout ?? SERVER_TIMEOUT);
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
      timer = setTimeout(() => fail(new NetError('p2p')), timeout ?? CONNECT_TIMEOUT);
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

/**
 * 一直重試 attempt(signal)，直到成功或 signal 中止（第 8 節）。失敗後等 1、2、4、8、10、10… 秒再試；
 * 再試也沒用的錯誤（瀏覽器不支援之類）直接失敗。onWait({ tries, delay }) 在每次等待前呼叫。
 * 回傳 { promise, retryNow }：retryNow() 跳過現在的等待馬上再試，間隔也從頭算（「立即重連」、回到前景時用）
 */
export function keepTrying(attempt, { signal, onWait = () => {} } = {}) {
  let wake = null;
  let tries = 0;
  const promise = (async () => {
    for (;;) {
      if (signal?.aborted) throw new NetError('aborted');
      try {
        return await attempt(signal);
      } catch (err) {
        if (signal?.aborted) throw new NetError('aborted');
        if (!RETRYABLE.has(err?.code)) throw err;
      }
      const delay = Math.min(RETRY_MAX, 1000 * 2 ** tries++);
      onWait({ tries, delay });
      await new Promise(resolve => {
        const done = () => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', done);
          wake = null;
          resolve();
        };
        const timer = setTimeout(done, delay);
        signal?.addEventListener('abort', done, { once: true });
        wake = () => {
          tries = 0;
          done();
        };
      });
    }
  })();
  return { promise, retryNow: () => wake?.() };
}

/** PeerJS 的 DataConnection → session.js 要的 link（介面見 session.js 開頭），另外負責心跳 */
function wrap(conn) {
  let receive = () => {};
  let lost = () => {};
  let done = false;      // 已經關了，或自己正在關
  let closing = null;    // 自己呼叫 close() 之後的 Promise，重複呼叫拿到同一個
  let lastHeard = Date.now();   // 最後一次收到任何訊息的時間
  let checkTimer = null;
  let sendAt = 0;        // 除錯用的延遲送出：下一則最早什麼時候送（保持順序）

  /** 送出原始訊息（除錯開關在這裡生效） */
  function raw(msg) {
    if (done || !conn.open || debug.frozen) return;
    const data = JSON.stringify(msg);
    if (debug.delay <= 0) return conn.send(data);
    sendAt = Math.max(sendAt, Date.now() + debug.delay);
    setTimeout(() => { if (!done && conn.open) conn.send(data); }, sendAt - Date.now());
  }

  /** 心跳逾時、回到前景檢查沒回應：當作斷線 */
  function lose() {
    if (done) return;
    stop();
    conn.close();   // 整條 RTCPeerConnection 一起關；對方如果還連得到，會馬上收到斷線
    lost();
  }
  function stop() {
    done = true;
    clearInterval(beat);
    clearTimeout(checkTimer);
    liveLinks.delete(link);
  }

  const beat = setInterval(() => {
    if (Date.now() - lastHeard > LOST_MS) lose();
    else raw({ type: 'PING', t: Date.now() });
  }, PING_MS);

  conn.on('data', data => {
    if (done || debug.frozen) return;
    const msg = typeof data === 'string' && data.length <= MAX_MESSAGE_LENGTH ? parseMessage(data) : null;
    if (!msg) return console.warn('[net] 丟掉看不懂的訊息：', typeof data === 'string' ? data.slice(0, 120) : data);
    lastHeard = Date.now();
    clearTimeout(checkTimer);
    if (msg.type === 'PING') return raw({ type: 'PONG', t: msg.t });
    if (msg.type === 'PONG') return;
    receive(msg);
  });
  conn.on('close', () => {
    if (done) return;
    stop();
    lost();
  });
  conn.on('error', err => {
    if (err.type !== 'connection-closed') console.warn('[net] 連線出錯：', err.type, err.message);
  });

  // 對方網路斷了或當掉時，Chrome 的 iceConnectionState 常常停在 disconnected、不會變 failed，
  // 而 PeerJS 只在 failed 時關連線。改看 connectionState，failed 就當作斷線（約 20 秒；心跳通常更早發現）
  const pc = conn.peerConnection;
  pc?.addEventListener('connectionstatechange', () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') conn.close();
  });

  const link = {
    send(msg) {
      raw(msg);
    },
    close(waitMs = 0) {
      if (closing) return closing;
      if (done) {   // 對方已經關了
        conn.close();
        return (closing = Promise.resolve());
      }
      stop();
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
    /** 馬上送 PING，CHECK_MS 內沒收到任何訊息就當作斷線 */
    check() {
      if (done) return;
      const since = lastHeard;
      raw({ type: 'PING', t: Date.now() });
      clearTimeout(checkTimer);
      checkTimer = setTimeout(() => { if (lastHeard === since) lose(); }, CHECK_MS);
    },
    /** 除錯用：直接關掉，雙方都當作斷線 */
    drop() {
      if (done) return;
      stop();
      conn.close();
      lost();
    },
  };
  liveLinks.add(link);
  return link;
}
