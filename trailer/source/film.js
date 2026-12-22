// 整部片：把 scenes/ 的每一場照時間接起來，一格一格畫、壓成 H.264，配上 sound.js 的聲音，包成 mp4。
// 給 render.mjs 用的在 window.film。直接打開這一頁（tools/serve.mjs 開專案，看 /trailer/source/）會試播，沒有聲音。
import { Engine } from './engine.js';
import { mp4 } from './mp4.js';
import { makeScenes, FILM_SECONDS } from './scenes/index.js';
import { RATE, soundtrack, stems, wav } from './sound.js';

const FPS = 60;
/** 影片壓成多少（位元／秒）。很大，因為 YouTube 會再壓一次；專案裡的小檔也是拿它再縮的（shrink） */
const BITRATE = 24e6;

const query = new URLSearchParams(location.search), rendering = query.has('render'), [W, H] = (query.get('size') ?? '1280x720').split('x').map(Number);
const canvas = document.querySelector('#screen');
canvas.width = W; canvas.height = H;
const engine = new Engine(canvas, W, H);
const put = async (name, body) => { const r = await fetch(`/${name}`, { method: 'PUT', body }); if (!r.ok) throw new Error(`存不了 ${name}`); };
const picture = (c, type = 'image/png') => (c.convertToBlob ? c.convertToBlob({ type, quality: 0.92 }) : new Promise(ok => c.toBlob(ok, type, 0.92)));

let scenes;
const sceneAt = t => scenes.find(s => t >= s.from && t < s.to) ?? scenes.at(-1);
const draw = (t, samples) => { const s = sceneAt(t); engine.render(s, t - s.from, { samples, fps: FPS }); };

/* ─── 壓影片 ─── */

/** 開一個 H.264 編碼器。frame(來源, 第幾格, 要不要關鍵格, 品質)；done() 回傳 { info, chunks }。steady：不管大小，每一格自己指定品質（0 到 51，越小越好） */
function squeezer(width, height, steady = false) {
  const chunks = [], config = { codec: height > 720 ? 'avc1.64002a' : 'avc1.640020', width, height, ...(steady ? { bitrateMode: 'quantizer' } : { bitrateMode: 'variable', bitrate: BITRATE }), framerate: FPS, latencyMode: 'quality', avc: { format: 'avc' } };
  let info = null, failed = null;
  const encoder = new VideoEncoder({
    output(chunk, meta) {
      if (meta?.decoderConfig) info ??= meta.decoderConfig;
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({ data, key: chunk.type === 'key', at: chunk.timestamp });
    },
    error(e) { failed = e; },
  });
  encoder.configure(config);
  return {
    async frame(source, i, keyFrame, quantizer) {
      if (failed) throw failed;
      const frame = new VideoFrame(source, { timestamp: Math.round(i * 1e6 / FPS), duration: Math.round(1e6 / FPS), alpha: 'discard' });
      encoder.encode(frame, { keyFrame, ...(steady ? { avc: { quantizer } } : {}) });
      frame.close();
      while (encoder.encodeQueueSize > 6) await new Promise(ok => encoder.addEventListener('dequeue', ok, { once: true }));
    },
    async done() {
      await encoder.flush();
      encoder.close();
      if (failed) throw failed;
      return { info, chunks };
    },
  };
}
/** 一場的影格存成一個檔：前面是目錄（JSON），後面是每一格的資料 */
const pack = ({ info, chunks }) => {
  const index = new TextEncoder().encode(JSON.stringify({ description: [...new Uint8Array(info.description)], chunks: chunks.map(c => [c.data.length, c.key ? 1 : 0]) }));
  return new Blob([new Uint32Array([index.length]), index, ...chunks.map(c => c.data)]);
};
async function unpack(name) {
  const res = await fetch(`/~out/${name}`);
  if (!res.ok) throw new Error(`還沒有 ${name}`);
  const b = await res.arrayBuffer(), size = new Uint32Array(b, 0, 1)[0], { description, chunks } = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, size)));
  let at = 4 + size;
  return { description, chunks: chunks.map(([n, key]) => { const data = new Uint8Array(b, at, n); at += n; return { data, key: !!key }; }) };
}

/* ─── 壓聲音 ─── */

async function aac([L, R], bitrate = 192000) {
  const chunks = [];
  let description = null, failed = null;
  const encoder = new AudioEncoder({
    output(chunk, meta) {
      if (meta?.decoderConfig?.description) description ??= new Uint8Array(meta.decoderConfig.description.slice?.(0) ?? meta.decoderConfig.description);
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({ data });
    },
    error(e) { failed = e; },
  });
  encoder.configure({ codec: 'mp4a.40.2', sampleRate: RATE, numberOfChannels: 2, bitrate });
  for (let i = 0; i < L.length; i += 1024) {
    const n = 1024, data = new Float32Array(n * 2);
    data.set(L.subarray(i, i + n), 0);
    data.set(R.subarray(i, i + n), n);
    const block = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(i / RATE * 1e6), data });
    encoder.encode(block);
    block.close();
  }
  await encoder.flush();
  encoder.close();
  if (failed) throw failed;
  return { rate: RATE, channels: 2, description, bitrate, skip: 0, length: L.length, chunks };
}
/** 編碼器在開頭多塞了幾個樣本：放回去解開，跟原本的對對看 */
async function delayOf(blob, [L]) {
  const ctx = new OfflineAudioContext(1, 1, RATE), back = (await ctx.decodeAudioData(await blob.arrayBuffer())).getChannelData(0), from = RATE * 7, n = 8192;
  let best = [0, -Infinity];
  for (let d = -4096; d <= 4096; d++) { let s = 0; for (let i = 0; i < n; i += 2) s += L[from + i] * back[from + i + d]; if (s > best[1]) best = [d, s]; }
  return best[0];
}

/* ─── 接起來 ─── */

/** 算好的每一場（only：只要這幾場） */
const reels = async only => Promise.all(scenes.filter(s => !only || only.includes(s.name)).map(async scene => ({ scene, ...await unpack(`${scene.name}.h264`) })));
/** 一格一格解開 */
async function* unroll(description, chunks) {
  const frames = [];
  let wake = () => {}, failed = null;
  const decoder = new VideoDecoder({ output(f) { frames.push(f); wake(); }, error(e) { failed = e; wake(); } });
  decoder.configure({ codec: 'avc1.64002a', description: Uint8Array.from(description), codedWidth: W, codedHeight: H });
  for (let fed = 0, done = 0; done < chunks.length;) {
    while (fed < chunks.length && fed - done < 24) {
      decoder.decode(new EncodedVideoChunk({ type: chunks[fed].key ? 'key' : 'delta', timestamp: fed * 1000, data: chunks[fed].data }));
      if (++fed === chunks.length) decoder.flush().catch(() => {});
    }
    if (failed) throw failed;
    if (!frames.length) { await new Promise(ok => { wake = ok; }); continue; }
    done++;
    yield frames.shift();
  }
  decoder.close();
}
/** 加上聲音，包成 mp4 */
async function wrap(name, video) {
  if (video.chunks.some((c, i, all) => i && c.at !== undefined && c.at < all[i - 1].at)) throw new Error('影格的順序不對（有 B 影格）');
  const sound = await readWav('sound.wav'), audio = await aac(sound);
  audio.skip = await delayOf(mp4({ video, audio }), sound);
  const blob = mp4({ video, audio });
  await put(name, blob);
  return `${name}：${(video.chunks.length / FPS).toFixed(1)} 秒，${(blob.size / 1e6).toFixed(1)} MB`;
}

/* ─── 給 render.mjs 用的 ─── */

const readWav = async name => {
  const res = await fetch(`/~out/${name}`);
  if (!res.ok) throw new Error(`還沒有 ${name}`);
  const x = new Int16Array(await res.arrayBuffer(), 44), n = x.length >> 1, L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = x[i * 2] / 32768; R[i] = x[i * 2 + 1] / 32768; }
  return [L, R];
};

const film = {
  get scenes() { return scenes; }, seconds: FILM_SECONDS, engine, draw,
  async still(t, samples, name) { draw(t, samples); await put(name, await picture(canvas, name.endsWith('.jpg') ? 'image/jpeg' : 'image/png')); },
  async sheet(from, to, every, samples, name, cols = 5, cell = 400) {
    const n = Math.floor((to - from) / every + 1e-6) + 1, h = Math.round(cell * H / W), c = new OffscreenCanvas(cols * cell, Math.ceil(n / cols) * (h + 14)), g = c.getContext('2d');
    g.fillStyle = '#fff'; g.font = '11px sans-serif';
    for (let i = 0; i < n; i++) { const t = from + i * every, x = (i % cols) * cell, y = Math.floor(i / cols) * (h + 14); draw(t, samples); g.drawImage(canvas, x, y + 14, cell, h); g.fillStyle = '#888'; g.fillText(t.toFixed(2), x + 2, y + 11); }
    await put(name, await picture(c));
  },
  /** 算一場，存成 <名字>.h264 */
  async encode(name, samples) {
    const s = scenes.find(x => x.name === name), n = Math.round((s.to - s.from) * FPS), started = performance.now(), cuts = new Set((s.cuts ?? []).map(t => Math.round(t * FPS)));
    const tape = squeezer(W, H);
    for (let i = 0; i < n; i++) {
      engine.render(s, i / FPS, { samples, fps: FPS });
      await tape.frame(canvas, i, i % (FPS * 2) === 0 || cuts.has(i));
      if (i % 120 === 119) console.log(`  ${name} ${((i + 1) / FPS).toFixed(0)}/${(n / FPS).toFixed(0)} 秒，${((performance.now() - started) / (i + 1)).toFixed(0)} 毫秒一格`);
    }
    const reel = pack(await tape.done());
    await put(`${name}.h264`, reel);
    return `${name}：${n} 格，${((performance.now() - started) / 1000).toFixed(0)} 秒，${(reel.size / 1e6).toFixed(1)} MB`;
  },
  async sound(name) {
    const { channels, lufs, peak, least } = await soundtrack();
    await put(name, wav(channels));
    return `${name}：${lufs.toFixed(1)} LUFS，最高 ${peak.toFixed(1)} dBFS，最多壓 ${least.toFixed(1)} dB`;
  },
  /** 每一場接起來，加上聲音 */
  async join(name, only = null) {
    const parts = await reels(only);
    if (new Set(parts.map(p => p.description.join())).size > 1) throw new Error('每一場的編碼設定不一樣');
    return wrap(name, { width: W, height: H, fps: FPS, description: Uint8Array.from(parts[0].description), chunks: parts.flatMap(p => p.chunks) });
  },
  /** 把算好的每一場縮成小檔，影像大約 megabytes 那麼大。先全部用一樣的品質壓一次，看每一格多難壓；再照 x264 的做法分：特效亂飛的地方壓多一點（反正看不清楚），安靜的、有字的地方壓少一點 */
  async shrink(name, width, height, megabytes, only = null) {
    const parts = await reels(only), c = new OffscreenCanvas(width, height), g = c.getContext('2d'), FIRST = 27, tries = [];
    g.imageSmoothingQuality = 'high';
    const squeeze = async (q, tilt) => {
      const tape = squeezer(width, height, true);
      let i = 0;
      for (const { scene, description, chunks } of parts) {
        const cuts = new Set((scene.cuts ?? []).map(t => Math.round(t * FPS)));
        let k = 0;
        for await (const frame of unroll(description, chunks)) {
          g.drawImage(frame, 0, 0, width, height);
          frame.close();
          const key = k === 0 || cuts.has(k) || i % (FPS * 4) === 0;
          await tape.frame(c, i, key, Math.max(1, Math.min(51, Math.round(q + (tilt?.[i] ?? 0) - (key ? 3 : 0)))));
          i++; k++;
        }
      }
      const out = await tape.done(), size = out.chunks.reduce((n, x) => n + x.data.length, 0) / 1e6;
      tries.push(`${q.toFixed(1)} → ${size.toFixed(1)} MB`);
      return { ...out, size };
    };
    const { chunks: rough } = await squeeze(FIRST), cost = rough.map((x, i) => (x.key ? rough[i + 1] ?? x : x).data.length);
    // 多難壓：前後大約三分之一秒平均。品質加 6，大小大約剩一半
    const hard = cost.map((_, i) => { let sum = 0, all = 0; for (let k = -20; k <= 20; k++) if (cost[i + k]) { const w = Math.exp(-((k / 10) ** 2)); sum += cost[i + k] * w; all += w; } return Math.log2(sum / all); });
    const middle = hard.reduce((a, b) => a + b, 0) / hard.length, tilt = hard.map(v => Math.max(-6, Math.min(6, 2.4 * (v - middle))));
    let q = FIRST + 6 * Math.log2(rough.reduce((n, x, i) => n + x.data.length * 2 ** (-tilt[i] / 6), 0) / 1e6 / megabytes), out = await squeeze(q, tilt);
    if (Math.abs(out.size / megabytes - 1) > 0.05) out = await squeeze(q += 6 * Math.log2(out.size / megabytes), tilt);
    return `品質 ${tries.join('，')}\n${await wrap(name, { width, height, fps: FPS, description: new Uint8Array(out.info.description), chunks: out.chunks })}`;
  },
  /** 聽不到的時候用看的：波形、頻譜（27.5 Hz 到 7 kHz）、音樂（藍）和音效（橘）各多大聲，直線是音效開始的時間 */
  async listen(name) {
    const [{ music, effects, both, mono, hits }, [L, R]] = await Promise.all([stems(), readWav('sound.wav')]), PX = 32, w = Math.ceil(FILM_SECONDS * PX), c = new OffscreenCanvas(w, 640), g = c.getContext('2d'), N = 4096;
    g.fillStyle = '#0b0b12'; g.fillRect(0, 0, w, 640);
    const image = g.createImageData(w, 300), re = new Float32Array(N), im = new Float32Array(N);
    for (let x = 0; x < w; x++) {
      const at = Math.round((x + 0.5) / PX * RATE) - N / 2;
      let top = 0;
      for (let i = 0; i < N; i++) { const v = ((L[at + i] ?? 0) + (R[at + i] ?? 0)) / 2; re[i] = v * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); im[i] = 0; }
      for (let i = Math.round(x / PX * RATE), e = Math.round((x + 1) / PX * RATE); i < e; i++) top = Math.max(top, Math.abs(L[i] ?? 0), Math.abs(R[i] ?? 0));
      fft(re, im);
      for (let y = 0; y < 300; y++) {
        const f = 27.5 * 2 ** ((299 - y) / 300 * 8), k = f * N / RATE, i = Math.floor(k), p = Math.hypot(re[i], im[i]) * (1 - k + i) + Math.hypot(re[i + 1], im[i + 1]) * (k - i), v = Math.max(0, Math.min(1, (20 * Math.log10(p / N * 4 + 1e-9) + 78) / 62));
        image.data.set([255 * v ** 1.2, 210 * v ** 2, 90 + 60 * v - 90 * v * v, 255], (y * w + x) * 4);
      }
      g.fillStyle = '#7fd0a0'; g.fillRect(x, 70 - top * 60, 1, top * 120);
    }
    g.putImageData(image, 0, 140);
    g.fillStyle = 'rgba(255,255,255,.35)';
    for (const t of hits) g.fillRect(Math.round(t * PX), 132, 1, 8);
    const y = v => 640 - Math.max(0, Math.min(190, (v + 50) * 4.4));
    for (const [list, color] of [[music.blocks, '#5aa8ff'], [effects.blocks, '#ff9d3c'], [both.blocks, '#ffffff']]) { g.strokeStyle = color; g.beginPath(); list.forEach((v, i) => g.lineTo((i * 0.1 + 0.2) * PX, y(v))); g.stroke(); }
    g.font = '13px sans-serif';
    for (const s of scenes) { g.fillStyle = 'rgba(255,255,255,.4)'; g.fillRect(s.from * PX, 0, 1, 640); g.fillStyle = '#fff'; g.fillText(s.name, s.from * PX + 4, 12); }
    await put(name, await picture(c));
    return `音樂 ${music.all.toFixed(1)}，音效 ${effects.all.toFixed(1)}，一起 ${both.all.toFixed(1)}，混成單聲道 ${mono.toFixed(1)} LUFS（壓大小聲之前）`;
  },
};
/** 就地做的快速傅立葉轉換 */
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let m = 2; m <= n; m <<= 1) for (let k = 0, a = -2 * Math.PI / m; k < m / 2; k++) {
    const c = Math.cos(a * k), s = Math.sin(a * k);
    for (let i = k; i < n; i += m) { const j = i + m / 2, x = re[j] * c - im[j] * s, y = re[j] * s + im[j] * c; re[j] = re[i] - x; im[j] = im[i] - y; re[i] += x; im[i] += y; }
  }
}
window.film = film;
window.filmReady = (async () => { scenes = await makeScenes(engine); })();

if (!rendering) {
  await window.filmReady;
  const started = performance.now() - Number(query.get('t') ?? 0) * 1000;
  const show = () => { draw(((performance.now() - started) / 1000) % FILM_SECONDS, 1); requestAnimationFrame(show); };
  show();
}
