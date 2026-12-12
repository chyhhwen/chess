// 進入點。里程碑 1：同一台裝置上兩個人輪流下（本機對下）。
import { Game, opposite } from './game.js';
import { Board, SIDE_NAMES } from './board.js';
import { symbolSheet, standaloneSvg } from './sprite.js';
import { PIECES, PALETTES } from '../pieces/cats.js';

const RESULT_TEXT = {
  checkmate: r => `將死，${SIDE_NAMES[r.winner]}勝`,
  resign: r => `${SIDE_NAMES[opposite(r.winner)]}投降，${SIDE_NAMES[r.winner]}勝`,
  stalemate: () => '逼和，和棋',
  insufficient: () => '雙方子力都不足以將死，和棋',
  fivefold: () => '同一局面出現五次，自動和棋',
  seventyfive: () => '連續 75 回合沒有吃子或動兵，自動和棋',
  threefold: () => '同一局面出現三次，要求和棋成立',
  fifty: () => '連續 50 回合沒有吃子或動兵，要求和棋成立',
};
const CLAIM_TEXT = { threefold: '三次重複局面', fifty: '50 回合規則' };

const $ = sel => document.querySelector(sel);

document.body.insertAdjacentHTML('afterbegin', symbolSheet(PIECES, PALETTES, { prefix: 'cat' }));
setFavicon();

let game = new Game();
let orientation = 'w';

const board = new Board($('#board'), {
  targets: sq => game.targets(sq),
  onMove: uci => {
    game.move(uci);
    render();
  },
});

$('#claim').addEventListener('click', () => {
  game.claimDraw();
  render();
});
$('#flip').addEventListener('click', () => {
  orientation = opposite(orientation);
  render();
});
$('#new').addEventListener('click', () => {
  if (game.v > 0 && !game.over && !confirm('放棄這一盤，開新局？')) return;
  game = new Game();
  render();
});

render();

function render() {
  board.update({
    position: game.board(),
    orientation,
    movable: game.over ? null : game.turn,
    lastMove: game.lastMove,
    check: game.inCheck ? game.kingSquare() : null,
  });
  renderPlayers();
  renderStatus();
  renderMoves();
}

function renderPlayers() {
  const seats = [[$('#player-top'), opposite(orientation)], [$('#player-bottom'), orientation]];
  for (const [el, color] of seats) {
    el.innerHTML = `<svg class="piece" aria-hidden="true"><use href="#cat-${color}k"></use></svg><span>${SIDE_NAMES[color]}</span>`;
    el.classList.toggle('turn', !game.over && game.turn === color);
  }
}

function renderStatus() {
  const r = game.result;
  const status = $('#status');
  const text = r
    ? RESULT_TEXT[r.reason](r)
    : game.inCheck ? `${SIDE_NAMES[game.turn]}被將軍了` : `輪到${SIDE_NAMES[game.turn]}`;
  status.classList.toggle('over', !!r);
  if (status.textContent !== text) status.textContent = text;   // 文字沒變就不動，螢幕閱讀器才不會重唸
  const reason = game.claimable();
  $('#claim-row').hidden = !reason;
  if (reason) $('#claim').textContent = `${SIDE_NAMES[game.turn]}要求和棋（${CLAIM_TEXT[reason]}）`;
}

function renderMoves() {
  const sans = game.history();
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

function setFavicon() {
  const link = document.createElement('link');
  link.rel = 'icon';
  link.type = 'image/svg+xml';
  link.href = `data:image/svg+xml,${encodeURIComponent(standaloneSvg(PIECES.p, PALETTES.w))}`;
  document.head.append(link);
}
