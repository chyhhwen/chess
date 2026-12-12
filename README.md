# P2P 西洋棋

部署在 GitHub Pages 上的雙人西洋棋，棋子是像素貓。兩個瀏覽器用 WebRTC 直接連線對下，不需要遊戲伺服器。

> **目前進度：里程碑 2（連線）**。已經可以用房間碼或邀請連結連線對下；斷線重連、棋鐘、投降和悔棋這些還在做。
> 完整規劃見[架構文件](p2p-chess-architecture.md)。

## 功能

已經可以用：

- 連線對下：建立房間、把邀請連結傳給朋友，對方打開就自動加入
  - 房主可以選執白、執黑或隨機
  - 也可以直接輸入 6 碼的房間碼（不分大小寫），或把整個邀請連結貼進輸入框
  - 第三個人打開同一個連結會看到「房間已滿」
  - 對局中離開會先確認，並且算投降；對手關掉網頁或斷線時會顯示「連線中斷」
- 本機對下：同一台裝置兩個人輪流下
- 規則完整：入堡、吃過路兵、升變（四種棋子任選）
- 和棋照 FIDE 規則判定
  - 自動和棋：逼和、子力不足、同一局面出現五次、連續 75 回合沒有吃子或動兵
  - 要求和棋：同一局面出現三次、連續 50 回合沒有吃子或動兵時，輪到的一方會看到「要求和棋」按鈕
- 點擊或拖曳走子，手機可以用手指拖
- 鍵盤操作：方向鍵移動、Enter 選棋子或走子、Esc 取消
- 標出可以走的格子、上一步、被將軍的國王
- 棋譜列表、翻轉棋盤
- 深色模式（跟著系統設定）

規劃中（見架構文件第 13 節）：

- 投降、提和、悔棋、再來一局、聊天與表情、匯出 PGN
- 斷線重連（重新整理或關掉分頁之後回到同一盤）
- 棋鐘（不計時、3+2、5+0、10+5、15+10）

## 連線對下

1. 一個人在大廳按「建立房間」，畫面上會出現房間碼和邀請連結
2. 把連結傳給朋友（「複製連結」，手機上還有「分享」），或直接念房間碼給對方輸入
3. 對方一連上就開局，白方先走

需要知道的事：

- 配對用的是 [PeerJS](https://peerjs.com/) 的免費公用伺服器，只負責讓兩邊找到對方；連上之後棋步直接在兩個瀏覽器之間傳。公用伺服器掛掉時沒辦法開新局，已經連上的不受影響
- 目前只用 STUN、沒有 TURN 中繼。公司、學校的網路或部分手機行動網路可能連不上，會顯示「連線失敗，可能是網路環境限制」，換個網路（例如改用 Wi-Fi）再試
- P2P 直連的關係，對方看得到你的公網 IP
- 還不能斷線重連：對局中重新整理或關掉分頁，這一盤就沒了（瀏覽器會先問一次）

## 在本機執行

需要 [Node.js](https://nodejs.org/) 20 以上，只用來開靜態伺服器和跑測試。專案沒有任何相依套件，不用 `npm install`。

```sh
npm run serve          # 等同 node tools/serve.mjs，可以在後面加連接埠，預設 8000
```

打開 <http://localhost:8000> 就能下棋。

- 頁面用的是 ES modules，瀏覽器不允許從 `file://` 載入。直接雙擊 `index.html` 只會看到空白，一定要透過 http 開。用其他靜態伺服器（例如 VS Code 的 Live Server）也可以
- 測連線對下：開兩個分頁（或兩個視窗），一邊建立房間，另一邊打開邀請連結。配對伺服器在網路上，所以電腦要能上網
- `tools/serve.mjs` 只聽 `127.0.0.1`，同一個區域網路的手機連不到。要用手機測，可以先部署到 GitHub Pages
- 棋子預覽頁：<http://localhost:8000/tools/pieces.html>

瀏覽器需要近兩年的版本（Chrome、Edge、Firefox、Safari）。目前只在 Edge 上實際測過。

## 測試

```sh
npm test               # 等同 node --test
```

用 Node 內建的測試工具跑 `tests/` 裡的測試：

- `game.test.js`：規則、升變、和棋判定、事件紀錄重播
- `protocol.test.js`：房間碼、訊息格式驗證
- `session.test.js`：連線協定，用假的連線模擬兩端（開局、互傳棋步、第三人、版本不符、離開與斷線）
- `pieces.test.js`：棋子圖的檢查（輪廓連成一塊、沒有小破洞、調色盤沒缺色）

## 部署到 GitHub Pages

沒有建置步驟，整個資料夾就是網站：

1. 推到 GitHub
2. 到 repo 的 **Settings → Pages**，Source 選 **Deploy from a branch**，分支選 `main`，資料夾選 `/ (root)`
3. 等一兩分鐘，網址會是 `https://<帳號>.github.io/<repo 名稱>/`

所有路徑都是相對路徑，放在子路徑底下也能正常運作。

改了訊息格式記得把 `js/protocol.js` 的 `PROTO` 加 1：GitHub Pages 有快取，剛部署完可能一邊新一邊舊，版本較舊的一方會看到「請重新整理」。

## 檔案結構

```
index.html          頁面（大廳、等待、連線中、錯誤提示、棋盤都在這一頁）
css/style.css       樣式（含手機版、深色模式）
js/main.js          進入點：畫面切換，把棋局、棋盤和連線接起來
js/game.js          棋局：事件紀錄、規則和和棋判定（不碰畫面，可以單獨測）
js/board.js         棋盤：繪製、點擊／拖曳／鍵盤走子、升變選單
js/protocol.js      連線協定：版本、房間碼、訊息格式驗證
js/session.js       一場連線對局：HELLO、開局、收送棋步、離開（不碰網路，可以單獨測）
js/net.js           PeerJS 包裝：開房間、加入房間（唯一碰 PeerJS 的檔案）
js/sprite.js        把長方形資料轉成 SVG
pieces/cats.js      貓貓棋子的圖和調色盤
vendor/chess.js     chess.js 1.4.0，負責產生和驗證走法
vendor/peerjs.min.js  PeerJS 1.5.5，負責配對和 WebRTC 連線
tools/              本機伺服器、棋子預覽頁
tests/              node --test 的測試
```

連線協定、同步規則、斷線處理這些設計細節寫在 [p2p-chess-architecture.md](p2p-chess-architecture.md)。

## 授權

這個專案分成幾個部分，授權各自不同：

| 範圍 | 授權 | 說明 |
|---|---|---|
| 程式碼（`pieces/`、`vendor/` 以外） | MIT | 見 [LICENSE](LICENSE) |
| 棋子圖（`pieces/`） | PolyForm Noncommercial 1.0.0 | 從 [Yarncat](https://github.com/chyhhwen/Yarncat) 衍生，**不能商業使用**，見 [pieces/LICENSE](pieces/LICENSE) |
| chess.js（`vendor/chess.js`） | BSD-2-Clause | © Jeff Hlywa，見 [vendor/chess.js.LICENSE](vendor/chess.js.LICENSE) |
| PeerJS（`vendor/peerjs.min.js`） | MIT | © Michelle Bu and Eric Zhang，見 [vendor/peerjs.LICENSE](vendor/peerjs.LICENSE) |

棋子圖只能用在非商業用途。要商業使用這個專案，得先把 `pieces/` 換成其他授權的棋子。
