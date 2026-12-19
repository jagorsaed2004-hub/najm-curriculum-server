import crypto from "node:crypto";
import zlib from "node:zlib";

/**
 * Development placeholder media (brief §7 test 26).
 * Deterministic per asset ID: same ID → identical bytes → identical sha256, so re-seeding never churns caches.
 * Not for release builds: these files only exist so Unity can exercise download + hash verification + playback.
 */

function idHash(id: string): Buffer {
  return crypto.createHash("sha256").update(id).digest();
}

/** 0.3 s mono 16-bit PCM WAV: a quiet tone whose pitch comes from the ID (so devs can hear that clips differ), with fades. */
export function placeholderWav(id: string, seconds = 0.3, sampleRate = 16000): Uint8Array {
  const h = idHash(id);
  const freq = 380 + (h.readUInt16BE(0) % 420); // 380–800 Hz
  const n = Math.round(seconds * sampleRate);
  const fade = Math.round(0.03 * sampleRate);
  const amp = 0.12 * 32767;
  const dataBytes = n * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < n; i++) {
    const env = Math.min(1, i / fade, (n - 1 - i) / fade);
    const v = Math.round(amp * env * Math.sin((2 * Math.PI * freq * i) / sampleRate));
    buf.writeInt16LE(v, 44 + i * 2);
  }
  return new Uint8Array(buf);
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(data: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

/** size×size RGB PNG, soft pastel color from the ID, with a lighter centered disc so it reads as "a picture card". */
export function placeholderPng(id: string, size = 256): Uint8Array {
  const h = idHash(id);
  const pastel = (b: number) => 140 + (b % 100); // 140–239: soft, never black
  const bg = [pastel(h[0]!), pastel(h[1]!), pastel(h[2]!)] as const;
  const fg = bg.map((c) => Math.min(255, c + 40));
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const r2 = (size * 0.3) ** 2;
  const c0 = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    const row = y * (size * 3 + 1);
    raw[row] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const inside = (x - c0) ** 2 + (y - c0) ** 2 <= r2;
      const px = inside ? fg : bg;
      const o = row + 1 + x * 3;
      raw[o] = px[0]!;
      raw[o + 1] = px[1]!;
      raw[o + 2] = px[2]!;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const png = Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  return new Uint8Array(png);
}
