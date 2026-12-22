// 做 assets/piano/ 的鋼琴音檔：node tools/piano.mjs <Steinway-Sons-Model-B 資料夾>
//
// 錄音是美國愛荷華大學電子音樂工作室的 Musical Instrument Samples（史坦威 Model B，https://theremin.music.uiowa.edu/MIS.html，
// 寫明可以下載、用在任何專案，沒有限制），整理在 https://github.com/chyhhwen/Steinway-Sons-Model-B。
// 原始檔 1 GB 多，這裡每隔大三度挑一個音（中間的音由 js/piano.js 升降最多兩個半音），找到琴槌敲下去的地方剪開、
// 每個音調成一樣大聲、結尾淡出，存成單聲道 MP3（每種瀏覽器都放得出來）：assets/piano/<力道>/<MIDI 音高>.mp3。
//
// 要用哪些音寫在 js/piano.js 的 SAMPLES。轉 MP3 用 Windows 內建的編碼器，所以只能在 Windows 跑；做好的檔案有放進 git，平常不用跑。
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAMPLES } from '../js/piano.js';

const FOLDER = { mf: '中聲-mf', ff: '大聲-ff' };
const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
/**
 * 素材庫裡 mf 的 G7 到 C8 標錯了：六個檔案實際上都低一個半音（量過頻率；ff 的是對的）。
 * 所以 Ab7 要拿標成 A7 的那個；C8 沒有對的可以用，改拿 ff 的
 */
const INSTEAD = { mf104: ['mf', 105], mf108: ['ff', 108] };
const BITRATE = 64000;
/** 每個音調成多大聲（最大聲的 0.1 秒，照耳朵的感覺加權之後的 RMS）；最高不能超過 PEAK */
const LOUD = 0.11;
const PEAK = 0.89;
/** 剪在敲下去之前多久、開頭淡入（秒） */
const LEAD = 0.004, FADE_IN = 0.003;
/** 高音很快就沒聲音了，剩下的都是底噪：從比較前面就開始淡出。整段的最後幾成是淡出 */
const fadeOf = m => (m >= 96 ? 0.9 : m >= 80 ? 0.6 : 0.25);
/** 濾掉多低的聲音（赫茲）：房間、錄音機的低頻雜音，小聲的音放大之後會跑出來 */
const rumbleOf = m => (m < 48 ? 25 : m < 72 ? 50 : 120);
/** 最高的兩個八度照真的鋼琴慢慢小聲一點，不然太刺耳 */
const tiltOf = m => 10 ** (-Math.max(0, (m - 84) / 24) * 5 / 20);

const source = process.argv[2];
if (!source || !existsSync(join(source, FOLDER.mf))) {
  console.error('用法：node tools/piano.mjs <Steinway-Sons-Model-B 資料夾>');
  process.exit(1);
}
const out = resolve(fileURLToPath(new URL('../assets/piano', import.meta.url)));
const temp = mkdtempSync(join(tmpdir(), 'piano-'));

/** 讀 AIFF（16 位元、立體聲），只拿比較大聲的那個聲道：兩支麥克風位置不一樣，混在一起聲音會變薄 */
function readAiff(file) {
  const b = readFileSync(file);
  let channels = 1, count = 0, rate = 44100, data = 0;
  for (let p = 12; p + 8 <= b.length;) {
    const id = b.toString('latin1', p, p + 4), size = b.readUInt32BE(p + 4), at = p + 8;
    if (id === 'COMM') {
      channels = b.readUInt16BE(at);
      count = b.readUInt32BE(at + 2);
      if (b.readUInt16BE(at + 6) !== 16) throw new Error(`${file}：只看得懂 16 位元的`);
      rate = (b.readUInt32BE(at + 10) / 2 ** 31) * 2 ** ((b.readUInt16BE(at + 8) & 0x7fff) - 16383);   // 80 位元浮點數
    }
    if (id === 'SSND') data = at + 8 + b.readUInt32BE(at);
    p = at + size + (size & 1);
  }
  const sides = Array.from({ length: channels }, (_, c) => Float32Array.from({ length: count }, (_, i) => b.readInt16BE(data + (i * channels + c) * 2) / 32768));
  const energy = x => x.subarray(0, rate * 2).reduce((e, v) => e + v * v, 0);
  return { x: sides.reduce((a, c) => (energy(c) > energy(a) ? c : a)), rate };
}

const peakOf = x => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

/** 琴槌敲下去的地方：從一定有聲音的地方往回找，退到只剩底噪為止 */
function strike(x, rate) {
  const peak = peakOf(x), sure = x.findIndex(v => Math.abs(v) >= peak * 0.1), before = x.subarray(0, Math.max(0, sure - Math.round(rate * 0.04)));
  const noise = Math.max(peak * 0.004, 3.5 * Math.sqrt(before.reduce((e, v) => e + v * v, 0) / Math.max(1, before.length)));
  const w = Math.round(rate * 0.002);
  let i = sure;
  while (i > w && peakOf(x.subarray(i - w, i)) > noise) i -= w >> 1;
  return i;
}

const biquad = ([b0, b1, b2, a1, a2]) => s => {
  const y = new Float32Array(s.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < s.length; i++) {
    y[i] = b0 * s[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    [x2, x1, y2, y1] = [x1, s[i], y1, y[i]];
  }
  return y;
};
/** 只留 f 赫茲以上的 */
function highpass(f, rate) {
  const w = (2 * Math.PI * f) / rate, alpha = Math.sin(w) / Math.SQRT2, c = Math.cos(w), a0 = 1 + alpha;
  return biquad([(1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, (-2 * c) / a0, (1 - alpha) / a0]);
}

/** 照耳朵的感覺（ITU-R BS.1770 的 K 加權，低音聽起來比較小聲）最大聲的 0.1 秒有多大聲 */
function loudness(x, rate) {
  const k = biquad([1, -2, 1, -1.99004745483398, 0.99007225036621])(
    biquad([1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585])(x));
  const w = Math.round(rate * 0.1);
  let most = 0;
  for (let i = 0; i + w <= k.length; i += w >> 2) {
    let e = 0;
    for (let j = i; j < i + w; j++) e += k[j] ** 2;
    most = Math.max(most, Math.sqrt(e / w));
  }
  return most;
}

function wav(x, rate) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write('RIFF', 0, 'latin1');
  b.writeUInt32LE(36 + x.length * 2, 4);
  b.write('WAVEfmt ', 8, 'latin1');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36, 'latin1');
  b.writeUInt32LE(x.length * 2, 40);
  x.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2));
  return b;
}

const jobs = [];
for (const [layer, notes] of Object.entries(SAMPLES)) {
  mkdirSync(join(out, layer), { recursive: true });
  for (const [midi, seconds] of Object.entries(notes)) {
    const [force, key] = INSTEAD[layer + midi] ?? [layer, midi], octave = Math.floor(key / 12) - 1;
    const { x, rate } = readAiff(join(source, FOLDER[force], `第${octave}組`, `Piano.${force}.${NAMES[key % 12]}${octave}.aiff`));
    const clean = highpass(rumbleOf(midi), rate)(x), start = Math.max(0, strike(clean, rate) - Math.round(LEAD * rate));
    const note = clean.slice(start, start + Math.round(seconds * rate)), fade = seconds * fadeOf(midi);
    const gain = Math.min((LOUD * tiltOf(midi)) / loudness(note, rate), PEAK / peakOf(note));
    for (let i = 0; i < note.length; i++) {
      const t = i / rate, left = (note.length - i) / rate;
      note[i] *= gain * Math.min(1, t / FADE_IN) * (left < fade ? Math.sin((Math.PI / 2) * (left / fade)) ** 2 : 1);
    }
    const file = join(temp, `${layer}-${midi}.wav`);
    writeFileSync(file, wav(note, rate));
    jobs.push(`${file}|${join(out, layer)}|${midi}.mp3`);
    console.log(`${layer} ${midi}：從 ${(start / rate).toFixed(2)} 秒剪 ${seconds} 秒，放大 ${gain.toFixed(1)} 倍`);
  }
}
writeFileSync(join(temp, 'jobs.txt'), jobs.join('\r\n'), 'utf8');
writeFileSync(join(temp, 'encode.ps1'), `\uFEFF
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
[void][Windows.Media.Transcoding.MediaTranscoder, Windows.Media.Transcoding, ContentType = WindowsRuntime]
[void][Windows.Media.MediaProperties.MediaEncodingProfile, Windows.Media.MediaProperties, ContentType = WindowsRuntime]
[void][Windows.Media.MediaProperties.AudioEncodingProperties, Windows.Media.MediaProperties, ContentType = WindowsRuntime]
$methods = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
$ofResult = $methods | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1
$ofProgress = $methods | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncActionWithProgress\`1' } | Select-Object -First 1
function Wait-Result($op, $type) { $t = $ofResult.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(); $t.Result }
foreach ($job in Get-Content -Encoding UTF8 -LiteralPath (Join-Path $PSScriptRoot 'jobs.txt')) {
  $wav, $dir, $name = $job.Split('|')
  $from = Wait-Result ([Windows.Storage.StorageFile]::GetFileFromPathAsync($wav)) ([Windows.Storage.StorageFile])
  $folder = Wait-Result ([Windows.Storage.StorageFolder]::GetFolderFromPathAsync($dir)) ([Windows.Storage.StorageFolder])
  $to = Wait-Result ($folder.CreateFileAsync($name, [Windows.Storage.CreationCollisionOption]::ReplaceExisting)) ([Windows.Storage.StorageFile])
  $profile = [Windows.Media.MediaProperties.MediaEncodingProfile]::CreateMp3([Windows.Media.MediaProperties.AudioEncodingQuality]::Medium)
  $profile.Audio = [Windows.Media.MediaProperties.AudioEncodingProperties]::CreateMp3(44100, 1, ${BITRATE})
  $ready = Wait-Result ([Windows.Media.Transcoding.MediaTranscoder]::new().PrepareFileTranscodeAsync($from, $to, $profile)) ([Windows.Media.Transcoding.PrepareTranscodeResult])
  if (-not $ready.CanTranscode) { throw "$name：$($ready.FailureReason)" }
  $ofProgress.MakeGenericMethod([double]).Invoke($null, @($ready.TranscodeAsync())).Wait()
}
`, 'utf8');
execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(temp, 'encode.ps1')], { stdio: 'inherit' });
rmSync(temp, { recursive: true });
console.log(`做好 ${jobs.length} 個，在 ${out}`);
