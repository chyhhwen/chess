// 做預告片：開一個本機伺服器和一個看不到的瀏覽器（Edge 或 Chrome），在裡面一格一格算圖、配樂、壓成 mp4。
//
//   node trailer/source/render.mjs --out <資料夾> [--piano <Steinway-Sons-Model-B 資料夾>] [--size 1920x1080] [--samples 32] [--scenes a,b]
//       整片：每一場各存一份 <名字>.h264，最後合成 film.mp4。改了哪一場就用 --scenes 重算那一場，再單獨跑一次 --join 合起來
//   … --scenes a --try     只算這幾場，馬上包成 try.mp4 看看（聲音要先做好，從頭放）
//   … --still 12.5,30      存這幾秒的畫面（PNG）
//   … --sheet 10,20,0.5    第 10 到 20 秒、每 0.5 秒一格，拼成一張
//   … --shrink 18          算好之後，再縮一份 720p、影像約 18 MB 的 small.mp4（專案裡的 chess-trailer.mp4 就是這樣來的）
//   … --poster 72.45 --size 1280x720  這一秒的畫面存成封面圖 poster.jpg
//   … --sound [--listen]   只做聲音（sound.wav）；--listen 再畫一張 sound.png：波形、頻譜、音樂和音效各多大聲
//   … --glyphs <Cubic_11.ttf>  字幕有新的字時，重做 glyphs.js（俐方體 11 號，https://github.com/ACh-K/Cubic-11）
//
// 沒給 --piano 就用遊戲自己的 assets/piano/（MP3，音比較少，聲音差一點）。
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, '../..');
const args = process.argv.slice(2), has = name => args.includes(`--${name}`);
const option = (name, fallback = null) => (has(name) ? args[args.indexOf(`--${name}`) + 1] : fallback);

const out = resolve(option('out', join(tmpdir(), 'chess-trailer')));
const piano = option('piano') && resolve(option('piano'));
const [width, height] = option('size', '1920x1080').split('x').map(Number);
const samples = Number(option('samples', has('poster') ? 64 : has('still') || has('sheet') ? 12 : 32));
const BROWSERS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.svg': 'image/svg+xml' };

/* ─── 史坦威的錄音 ─── */

const FOLDER = { pp: '小聲-pp', mf: '中聲-mf', ff: '大聲-ff' }, NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
/** 素材庫裡 mf 的 G7 到 C8 標錯了，實際上都低一個半音（見 tools/piano.mjs） */
const fileOf = (force, m) => {
  const n = force === 'mf' && m >= 103 ? m + 1 : m, octave = Math.floor(n / 12) - 1;
  return n > 108 ? null : join(piano, FOLDER[force], `第${octave}組`, `Piano.${force}.${NAMES[n % 12]}${octave}.aiff`);
};

/** 一個音 → 44.1 kHz、16 位元、立體聲的樣本，前面的空白剪掉，最多 seconds 秒；沒有這個檔是 null */
function note(force, m, seconds = 7) {
  const file = fileOf(force, m);
  if (!file || !existsSync(file)) return null;
  const b = readFileSync(file);
  let channels = 2, count = 0, data = 0;
  for (let p = 12; p + 8 <= b.length;) {
    const id = b.toString('latin1', p, p + 4), size = b.readUInt32BE(p + 4), at = p + 8;
    if (id === 'COMM') { channels = b.readUInt16BE(at); count = b.readUInt32BE(at + 2); }
    if (id === 'SSND') data = at + 8 + b.readUInt32BE(at);
    p = at + size + (size & 1);
  }
  let peak = 0;
  const loud = i => Math.abs(b.readInt16BE(data + i * channels * 2));
  for (let i = 0; i < Math.min(count, 44100 * 4); i++) peak = Math.max(peak, loud(i));
  let start = 0;
  while (start < count && loud(start) < Math.max(60, peak * 0.03)) start++;   // 琴槌敲下去的地方
  start = Math.max(0, start - 90);
  const n = Math.min(count - start, Math.round(44100 * seconds)), pcm = Buffer.alloc(n * 4);
  for (let i = 0; i < n; i++) for (const c of [0, 1]) pcm.writeInt16LE(b.readInt16BE(data + ((start + i) * channels + Math.min(c, channels - 1)) * 2), i * 4 + c * 2);
  return pcm;
}

/* ─── 伺服器：專案的檔案、鋼琴、收做好的東西 ─── */

const server = createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, 'http://localhost'), path = decodeURIComponent(pathname);
    if (req.method === 'PUT') {
      const file = resolve(join(out, path));
      if (!file.startsWith(out + sep)) throw new Error('forbidden');
      const chunks = [];
      for await (const c of req) chunks.push(c);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, Buffer.concat(chunks));
      return res.writeHead(204).end();
    }
    if (path.startsWith('/~piano/')) {
      const [, , force, m] = path.split('/'), pcm = piano && note(force, Number(m));
      return pcm ? res.writeHead(200, { 'Content-Type': 'application/octet-stream' }).end(pcm) : res.writeHead(204).end();
    }
    const base = path.startsWith('/~out/') ? out : path === '/~font' ? option('glyphs') : root;
    let file = path === '/~font' ? resolve(base) : resolve(join(base, path.replace(/^\/~out/, '')));
    if (path !== '/~font' && (file !== base && !file.startsWith(base + sep) || path.split('/').some(s => s.startsWith('.')))) throw new Error('forbidden');
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' }).end(await readFile(file));
  } catch {
    res.writeHead(404).end();
  }
});

/* ─── 瀏覽器（Chrome DevTools Protocol） ─── */

async function browser(url) {
  const program = BROWSERS.find(existsSync);
  if (!program) throw new Error('找不到 Edge 或 Chrome');
  const profile = await mkdtemp(join(tmpdir(), 'chess-trailer-'));
  const child = spawn(program, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--mute-audio', '--window-size=1280,800', '--disable-gpu-watchdog', 'about:blank'], { stdio: 'ignore' });
  let port = null;
  for (let i = 0; i < 200 && !port; i++) {
    await sleep(100);
    port = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').then(s => s.split('\n')[0], () => null);
  }
  const { webSocketDebuggerUrl } = await fetch(`http://127.0.0.1:${port}/json/version`).then(r => r.json());
  const ws = new WebSocket(webSocketDebuggerUrl), waiting = new Map();
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let next = 0, session;
  const send = (method, params = {}, sessionId = session) => new Promise((ok, no) => {
    waiting.set(++next, { ok, no });
    ws.send(JSON.stringify({ id: next, method, params, sessionId }));
  });
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data), w = waiting.get(m.id);
    if (w) {
      waiting.delete(m.id);
      if (m.error) w.no(new Error(m.error.message)); else w.ok(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') console.error(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    else if (m.method === 'Runtime.consoleAPICalled') console.log(m.params.args.map(a => a.value ?? a.description).join(' '));
  };
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' }, undefined);
  ({ sessionId: session } = await send('Target.attachToTarget', { targetId, flatten: true }, undefined));
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url });
  const run = async expression => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  for (let i = 0; ; i++) {
    if (await run('document.readyState === "complete" && location.href !== "about:blank"').catch(() => false)) break;
    if (i > 200) throw new Error('頁面打不開');
    await sleep(50);
  }
  return {
    run,
    async close() {
      await send('Browser.close', {}, undefined).catch(() => {});
      await sleep(500);
      if (child.exitCode === null) child.kill();
      for (let i = 0; i < 10; i++) if (await rm(profile, { recursive: true, force: true }).then(() => true, () => sleep(300))) break;
    },
  };
}

/* ─── 要做什麼 ─── */

await mkdir(out, { recursive: true });
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const site = `http://localhost:${server.address().port}/`;
const page = await browser(`${site}trailer/source/${has('glyphs') ? 'blank.html' : `index.html?render&size=${width}x${height}`}`);
const started = Date.now();
try {
  if (has('glyphs')) await glyphs();
  else {
    const call = (name, ...a) => page.run(`film.${name}(${a.map(v => JSON.stringify(v)).join(',')})`);
    await page.run('window.filmReady');
    if (has('poster')) await call('still', Number(option('poster')), samples, 'poster.jpg');
    else if (has('still')) for (const t of option('still').split(',').map(Number)) await call('still', t, samples, `still-${t}.png`);
    else if (has('sheet')) await call('sheet', ...option('sheet').split(',').map(Number), samples, 'sheet.png', Number(option('cols', 5)), Number(option('cell', 400)));
    else if (has('shrink')) console.log(await call('shrink', 'small.mp4', 1280, 720, Number(option('shrink')), option('scenes')?.split(',') ?? null));
    else if (has('sound')) {
      console.log(await call('sound', 'sound.wav'));
      if (has('listen')) console.log(await call('listen', 'sound.png'));
    }
    else {
      const scenes = option('scenes')?.split(',') ?? (has('join') ? [] : await page.run('film.scenes.map(s => s.name)'));
      for (const name of scenes) console.log(await call('encode', name, samples));
      if (has('try')) console.log(await call('join', 'try.mp4', scenes));
      else if (!has('scenes') || has('join')) {
        if (!has('join') || piano) console.log(await call('sound', 'sound.wav'));
        console.log(await call('join', 'film.mp4'));
      }
    }
  }
  console.log(`${out}（${((Date.now() - started) / 1000).toFixed(1)} 秒）`);
} finally {
  await page.close();
  server.close();
}

/** 掃 scenes/ 裡字串用到的字，從字型描成點陣 */
async function glyphs() {
  const text = readdirSync(join(here, 'scenes')).map(f => readFileSync(join(here, 'scenes', f), 'utf8')).join('\n'), used = new Set('P2西洋棋 ');
  for (const [, a, b] of text.matchAll(/'((?:[^'\\\n]|\\.)*)'|`([^`]*)`/g)) for (const ch of a ?? b ?? '') if (ch > '\u2000' || /[0-9A-Za-z?!:.,+×-]/.test(ch)) used.add(ch);
  const rows = await page.run(`(async () => {
    const font = new FontFace('Cubic', 'url(/~font)');
    document.fonts.add(await font.load());
    const S = 12, c = new OffscreenCanvas(S * 2, S * 2), g = c.getContext('2d', { willReadFrequently: true });
    g.font = S + 'px Cubic';
    g.textBaseline = 'alphabetic';
    return ${JSON.stringify([...used].sort())}.map(ch => {
      g.clearRect(0, 0, S * 2, S * 2);
      g.fillText(ch, 0, S);
      const { data } = g.getImageData(0, 0, S * 2, S * 2), w = Math.max(1, Math.round(g.measureText(ch).width)), rows = [];
      let soft = 0;
      for (let y = 0; y < S + 4; y++) {
        let bits = 0;
        for (let x = 0; x < w; x++) { const a = data[(y * S * 2 + x) * 4 + 3]; if (a > 20 && a < 235) soft++; bits = bits * 2 + (a > 127 ? 1 : 0); }
        rows.push(bits);
      }
      return { ch, w, rows, soft };
    });
  })()`);
  const top = Math.min(...rows.flatMap(g => g.rows.flatMap((b, y) => (b ? [y] : [])))), bottom = Math.max(...rows.flatMap(g => g.rows.flatMap((b, y) => (b ? [y] : []))));
  const blurry = rows.filter(g => g.soft).map(g => g.ch);
  if (blurry.length) console.log(`邊緣不乾淨的字：${blurry.join('')}`);
  const list = rows.map(({ ch, w, rows: r }) => `  ${JSON.stringify(ch)}: [${w}, [${r.slice(top, bottom + 1).join(', ')}]],`);
  writeFileSync(join(here, 'glyphs.js'), `// 字幕、片名用到的字：[寬, 每一列一個整數（最左邊的點是最高位）]，每個字都是 ${bottom - top + 1} 列。
// 由 render.mjs --glyphs 從俐方體 11 號（Cubic 11，自由字型，https://github.com/ACh-K/Cubic-11）描下來，不要手改。
export const ROWS = ${bottom - top + 1};
export const GLYPHS = {
${list.join('\n')}
};
`);
  console.log(`glyphs.js：${rows.length} 個字`);
}
