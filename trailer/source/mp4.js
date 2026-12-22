// 把 WebCodecs 壓好的影格和聲音包成 MP4（H.264 + AAC）。moov 放在最前面，網頁可以邊下載邊播。
// 只做這部片用得到的：每一格一樣長、沒有 B 影格、一條影像一條聲音。格式見 ISO/IEC 14496-12、-14、-15。

const text = s => [...s].map(c => c.charCodeAt(0));
const u16 = v => [v >> 8 & 255, v & 255], u24 = v => [v >> 16 & 255, v >> 8 & 255, v & 255], u32 = v => [v / 2 ** 24 & 255, v >> 16 & 255, v >> 8 & 255, v & 255];
const many = (list, f) => { const out = new Uint8Array(list.length * 4), d = new DataView(out.buffer); list.forEach((v, i) => d.setUint32(i * 4, f ? f(v) : v)); return out; };

function box(type, ...parts) {
  const list = parts.map(p => (p instanceof Uint8Array ? p : Uint8Array.from(p))), size = 8 + list.reduce((n, p) => n + p.length, 0), out = new Uint8Array(size);
  out.set([...u32(size), ...text(type)]);
  let at = 8;
  for (const p of list) { out.set(p, at); at += p.length; }
  return out;
}
const full = (type, version, flags, ...parts) => box(type, [version, ...u24(flags)], ...parts);
const MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].flatMap(u32);

/** MP4 描述子（esds 裡的） */
const descriptor = (tag, body) => [tag, 0x80, 0x80, 0x80, body.length, ...body];

/** 連續一樣的合成 [幾個, 多長] */
function runs(list) {
  const out = [];
  for (const v of list) { if (out.at(-1)?.[1] === v) out.at(-1)[0]++; else out.push([1, v]); }
  return out;
}

/**
 * video：{ width, height, fps, description（avcC）, chunks: [{ data, key }] }
 * audio：{ rate, channels, description（AudioSpecificConfig）, bitrate, skip（編碼器開頭多塞的樣本數）, length（真正有幾個樣本）, chunks: [{ data }] }（每塊 1024 個樣本）
 * 回傳 Blob
 */
export function mp4({ video, audio }) {
  const SCALE = 60000, step = SCALE / video.fps, seconds = video.chunks.length / video.fps, MOVIE = 1000;
  // 交錯放：影像半秒、聲音半秒……
  const pieces = [], tracks = [
    { list: video.chunks, time: i => i / video.fps, spots: [], id: 1 },
    { list: audio.chunks, time: i => (i * 1024 - audio.skip) / audio.rate, spots: [], id: 2 },
  ];
  const next = [0, 0];
  for (let t = 0.5; next[0] < video.chunks.length || next[1] < audio.chunks.length; t += 0.5) {
    tracks.forEach((track, k) => {
      const first = next[k];
      while (next[k] < track.list.length && track.time(next[k]) < t) next[k]++;
      if (next[k] > first) { track.spots.push({ piece: pieces.length, count: next[k] - first }); pieces.push(track.list.slice(first, next[k]).map(c => c.data)); }
    });
  }
  const sizes = pieces.map(p => p.reduce((n, d) => n + d.length, 0));

  const moov = base => {
    const offsets = [];
    let at = base;
    for (const s of sizes) { offsets.push(at); at += s; }
    const table = (track, entry, durations, keys) => box('stbl',
      full('stsd', 0, 0, u32(1), entry),
      full('stts', 0, 0, u32(runs(durations).length), runs(durations).flatMap(([n, d]) => [...u32(n), ...u32(d)])),
      ...(keys ? [full('stss', 0, 0, u32(keys.length), many(keys))] : []),
      full('stsc', 0, 0, ...(() => {
        const list = track.spots.map((s, i) => [i + 1, s.count]).filter(([, n], i, all) => i === 0 || all[i - 1][1] !== n);
        return [u32(list.length), list.flatMap(([first, n]) => [...u32(first), ...u32(n), ...u32(1)])];
      })()),
      full('stsz', 0, 0, u32(0), u32(track.list.length), many(track.list, c => c.data.length)),
      full('stco', 0, 0, u32(track.spots.length), many(track.spots, s => offsets[s.piece])));
    const avc = box('avc1', [0, 0, 0, 0, 0, 0], u16(1), new Array(16).fill(0), u16(video.width), u16(video.height), u32(0x480000), u32(0x480000), u32(0), u16(1), new Array(32).fill(0), u16(24), [0xff, 0xff],
      box('avcC', video.description), box('colr', text('nclx'), u16(1), u16(1), u16(1), [0]), box('pasp', u32(1), u32(1)));
    const asc = [...audio.description], esds = full('esds', 0, 0, descriptor(3, [...u16(0), 0, ...descriptor(4, [0x40, 0x15, ...u24(6144), ...u32(audio.bitrate), ...u32(audio.bitrate), ...descriptor(5, asc)]), ...descriptor(6, [2])]));
    const mp4a = box('mp4a', [0, 0, 0, 0, 0, 0], u16(1), new Array(8).fill(0), u16(audio.channels), u16(16), u32(0), u16(audio.rate), u16(0), esds);
    const dinf = () => box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1)));
    const head = (id, sound, w, h) => full('tkhd', 0, 3, u32(0), u32(0), u32(id), u32(0), u32(Math.round(seconds * MOVIE)), new Array(8).fill(0), u16(0), u16(0), u16(sound ? 0x100 : 0), u16(0), MATRIX, u32(w * 65536), u32(h * 65536));
    const trim = (length, from) => box('edts', full('elst', 0, 0, u32(1), u32(length), u32(from), u16(1), u16(0)));
    const zh = [0x55, 0xc4];                                                                    // und
    return box('moov',
      full('mvhd', 0, 0, u32(0), u32(0), u32(MOVIE), u32(Math.round(seconds * MOVIE)), u32(0x10000), u16(0x100), new Array(10).fill(0), MATRIX, new Array(24).fill(0), u32(3)),
      box('trak', head(1, false, video.width, video.height), trim(Math.round(seconds * MOVIE), 0), box('mdia',
        full('mdhd', 0, 0, u32(0), u32(0), u32(SCALE), u32(video.chunks.length * step), zh, u16(0)),
        full('hdlr', 0, 0, u32(0), text('vide'), new Array(12).fill(0), text('video\0')),
        box('minf', full('vmhd', 0, 1, new Array(8).fill(0)), dinf(), table(tracks[0], avc, video.chunks.map(() => step), video.chunks.flatMap((c, i) => (c.key ? [i + 1] : [])))))),
      box('trak', head(2, true, 0, 0), trim(Math.round(Math.min(seconds, audio.length / audio.rate) * MOVIE), audio.skip), box('mdia',
        full('mdhd', 0, 0, u32(0), u32(0), u32(audio.rate), u32(audio.chunks.length * 1024), zh, u16(0)),
        full('hdlr', 0, 0, u32(0), text('soun'), new Array(12).fill(0), text('sound\0')),
        box('minf', full('smhd', 0, 0, new Array(4).fill(0)), dinf(), table(tracks[1], mp4a, audio.chunks.map(() => 1024), null)))));
  };
  const ftyp = box('ftyp', text('isom'), u32(0x200), text('isomiso2avc1mp41')), total = sizes.reduce((a, b) => a + b, 0), head = moov(0);
  return new Blob([ftyp, moov(ftyp.length + head.length + 8), Uint8Array.from([...u32(total + 8), ...text('mdat')]), ...pieces.flat()], { type: 'video/mp4' });
}
