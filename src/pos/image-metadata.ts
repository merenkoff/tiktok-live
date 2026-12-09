// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/image-metadata.ts
//
// What a photo says about itself beyond its pixels — the GPS position where it
// was taken, the phone, the hour, an editor's history — taken out of the file
// WITHOUT re-encoding it. A phone writes all of that into every picture, and
// `/pos-uploads` hands every product photo to anyone who has its address (the
// storefront API, the guest menu and the product page all print it), so the
// server keeps only what the picture needs to look the same:
//
//   - JPEG: APP0 (JFIF), APP2 ICC_PROFILE (an iPhone's Display P3 colours),
//     APP14 (Adobe colour transform) and every segment the decoder reads; the
//     orientation survives as a minimal Exif of one tag, so a photo taken
//     sideways does not lie down. Everything else — Exif, XMP, IPTC, MPF,
//     comments, any other APPn, and what follows the end of the image (a
//     second picture such as an HDR gain map) — goes.
//   - PNG: eXIf (kept as a minimal one when it turns the picture), the text
//     chunks and tIME go; colour and density chunks stay.
//   - WebP: the EXIF (minimal when it turns the picture) and XMP chunks go,
//     and VP8X's flags follow.
//   - GIF and anything unrecognised is left as it is.
//
// The scan bytes are copied untouched, so the decoded pixels are the same —
// which the caller still checks before it replaces a file on the volume
// (uploads.service.ts). Pure: no file system, no `sharp`.

export interface StripResult {
  buffer: Buffer;
  /** False when there was nothing to take out (the same buffer comes back). */
  changed: boolean;
}

/**
 * The file with its metadata taken out, or null when its structure is not one
 * this module reads with certainty (unknown format, a truncated or malformed
 * file) — the caller then keeps the file as it is.
 */
export function stripImageMetadata(buffer: Buffer): StripResult | null {
  if (isJpeg(buffer)) return stripJpeg(buffer);
  if (isPng(buffer)) return stripPng(buffer);
  if (isWebp(buffer)) return stripWebp(buffer);
  return null;
}

/**
 * Whether the first bytes of a JPEG already show metadata to take out (the
 * segments before the first scan), so a pass over a full volume need not read
 * whole files it would leave alone. `null` when the head cannot tell: not a
 * JPEG, or the first scan lies beyond it.
 */
export function jpegHeadNeedsStrip(head: Buffer): boolean | null {
  if (!isJpeg(head)) return null;
  let i = 2;
  while (i + 4 <= head.length) {
    if (head[i] !== 0xff) return null;
    const marker = head[i + 1];
    if (marker === 0xff) { i += 1; continue; }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    if (marker === 0xd9) return false;
    const length = head.readUInt16BE(i + 2);
    if (length < 2) return null;
    if (marker === 0xda) return false;
    if (i + 2 + length > head.length) return null;
    const verdict = jpegSegmentVerdict(marker, head.subarray(i + 4, i + 2 + length));
    if (verdict === null) return null;
    if (verdict.drop) return true;
    i += 2 + length;
  }
  return null;
}

// ── JPEG ─────────────────────────────────────────────────────────────────────

const EXIF_HEADER = Buffer.from('Exif\0\0', 'latin1');
const ICC_HEADER = Buffer.from('ICC_PROFILE\0', 'latin1');

function isJpeg(b: Buffer): boolean {
  return b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
}

/**
 * What to do with one segment: keep it, or drop it (an Exif segment tells the
 * orientation it carried). Null for an Exif segment whose orientation cannot
 * be read — dropping it might turn the picture, so the file is left alone.
 */
function jpegSegmentVerdict(marker: number, body: Buffer): { drop: boolean; orientation?: number } | null {
  if (marker === 0xfe) return { drop: true }; // COM
  if (marker < 0xe0 || marker > 0xef) return { drop: false }; // not APPn: the decoder's own
  if (marker === 0xe0 || marker === 0xee) return { drop: false }; // JFIF / Adobe
  if (marker === 0xe2) return { drop: !startsWith(body, ICC_HEADER) };
  if (marker === 0xe1 && startsWith(body, EXIF_HEADER)) {
    const tiff = body.subarray(EXIF_HEADER.length);
    const orientation = readTiffOrientation(tiff);
    if (orientation === null) return null;
    // Already what this module writes: nothing to take out.
    if (orientation !== 1 && tiff.equals(minimalTiff(orientation))) return { drop: false };
    return { drop: true, orientation };
  }
  return { drop: true }; // XMP, IPTC, MPF, a maker's own APPn
}

function stripJpeg(b: Buffer): StripResult | null {
  const parts: Buffer[] = [b.subarray(0, 2)];
  let changed = false;
  let orientation = 1;
  let exifAt = -1;
  let scanFrom = -1; // start of entropy-coded data being copied as it is
  let i = 2;
  let ended = false;
  while (i < b.length) {
    if (scanFrom >= 0) {
      if (b[i] !== 0xff) { i += 1; continue; }
      if (i + 1 >= b.length) return null;
      const next = b[i + 1];
      if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) { i += 2; continue; }
      if (next === 0xff) { i += 1; continue; }
      parts.push(b.subarray(scanFrom, i));
      scanFrom = -1;
    }
    if (b[i] !== 0xff || i + 1 >= b.length) return null;
    const marker = b[i + 1];
    if (marker === 0xff) { i += 1; continue; } // fill byte
    if (marker === 0xd9) {
      parts.push(b.subarray(i, i + 2));
      if (i + 2 < b.length) changed = true; // a second picture or junk after the end
      ended = true;
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push(b.subarray(i, i + 2));
      i += 2;
      continue;
    }
    if (i + 4 > b.length) return null;
    const length = b.readUInt16BE(i + 2);
    if (length < 2 || i + 2 + length > b.length) return null;
    const verdict = jpegSegmentVerdict(marker, b.subarray(i + 4, i + 2 + length));
    if (verdict === null) return null;
    if (verdict.drop) {
      changed = true;
      if (verdict.orientation !== undefined && exifAt < 0) {
        orientation = verdict.orientation;
        exifAt = parts.length;
      }
    } else {
      parts.push(b.subarray(i, i + 2 + length));
    }
    i += 2 + length;
    if (marker === 0xda) scanFrom = i;
  }
  if (!ended) return null; // no end of image: truncated, leave it
  if (!changed) return { buffer: b, changed: false };
  if (orientation !== 1) {
    const tiff = minimalTiff(orientation);
    const segment = Buffer.alloc(4 + EXIF_HEADER.length + tiff.length);
    segment[0] = 0xff;
    segment[1] = 0xe1;
    segment.writeUInt16BE(2 + EXIF_HEADER.length + tiff.length, 2);
    EXIF_HEADER.copy(segment, 4);
    tiff.copy(segment, 4 + EXIF_HEADER.length);
    // Right after SOI or JFIF/APP0 — where the Exif segment it replaces stood.
    parts.splice(exifAt >= 0 ? exifAt : 1, 0, segment);
  }
  return { buffer: Buffer.concat(parts), changed: true };
}

// ── TIFF (the inside of an Exif block) ───────────────────────────────────────

/**
 * The Orientation tag (0x0112) of IFD0: 1–8, 1 when the block has none, null
 * when the block itself is not readable.
 */
export function readTiffOrientation(tiff: Buffer): number | null {
  if (tiff.length < 8) return null;
  const order = tiff.toString('latin1', 0, 2);
  const le = order === 'II';
  if (!le && order !== 'MM') return null;
  const u16 = (at: number) => (le ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const u32 = (at: number) => (le ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
  if (u16(2) !== 42) return null;
  const ifd = u32(4);
  if (ifd + 2 > tiff.length) return null;
  const count = u16(ifd);
  if (ifd + 2 + count * 12 > tiff.length) return null;
  for (let k = 0; k < count; k += 1) {
    const at = ifd + 2 + k * 12;
    if (u16(at) !== 0x0112) continue;
    const value = u16(at + 8);
    return value >= 1 && value <= 8 ? value : 1;
  }
  return 1;
}

/** A big-endian TIFF with one tag, Orientation. */
function minimalTiff(orientation: number): Buffer {
  const t = Buffer.alloc(26);
  t.write('MM', 0, 'latin1');
  t.writeUInt16BE(42, 2);
  t.writeUInt32BE(8, 4); // IFD0 right after the header
  t.writeUInt16BE(1, 8); // one entry
  t.writeUInt16BE(0x0112, 10); // Orientation
  t.writeUInt16BE(3, 12); // SHORT
  t.writeUInt32BE(1, 14); // one value
  t.writeUInt16BE(orientation, 18); // in the value field, left-justified
  t.writeUInt32BE(0, 22); // no next IFD
  return t;
}

// ── PNG ──────────────────────────────────────────────────────────────────────

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_DROP = new Set(['tEXt', 'zTXt', 'iTXt', 'tIME']);

function isPng(b: Buffer): boolean {
  return b.length >= 8 && b.subarray(0, 8).equals(PNG_SIGNATURE);
}

function stripPng(b: Buffer): StripResult | null {
  const parts: Buffer[] = [b.subarray(0, 8)];
  let changed = false;
  let i = 8;
  let ended = false;
  while (i + 12 <= b.length) {
    const length = b.readUInt32BE(i);
    const end = i + 12 + length;
    if (end > b.length) return null;
    const type = b.toString('latin1', i + 4, i + 8);
    if (type === 'eXIf') {
      const orientation = readTiffOrientation(b.subarray(i + 8, i + 8 + length));
      if (orientation === null) return null;
      const minimal = orientation !== 1 ? minimalTiff(orientation) : null;
      if (minimal && b.subarray(i + 8, i + 8 + length).equals(minimal)) {
        parts.push(b.subarray(i, end));
      } else {
        changed = true;
        if (minimal) parts.push(pngChunk('eXIf', minimal));
      }
    } else if (PNG_DROP.has(type)) {
      changed = true;
    } else {
      parts.push(b.subarray(i, end));
    }
    i = end;
    if (type === 'IEND') {
      ended = true;
      break;
    }
  }
  if (!ended) return null;
  if (i < b.length) changed = true; // bytes after IEND
  return changed ? { buffer: Buffer.concat(parts), changed: true } : { buffer: b, changed: false };
}

function pngChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 'latin1');
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
}

let CRC_TABLE: Uint32Array | null = null;

function crc32(data: Buffer): number {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// ── WebP ─────────────────────────────────────────────────────────────────────

const VP8X_EXIF = 0x08;
const VP8X_XMP = 0x04;

function isWebp(b: Buffer): boolean {
  return b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP';
}

function stripWebp(b: Buffer): StripResult | null {
  const riffEnd = 8 + b.readUInt32LE(4);
  if (riffEnd > b.length || riffEnd < 12) return null;
  const chunks: Buffer[] = [];
  let changed = riffEnd < b.length; // bytes after the RIFF container
  let vp8x = -1;
  let keepsExif = false;
  let i = 12;
  while (i + 8 <= riffEnd) {
    const type = b.toString('latin1', i, i + 4);
    const size = b.readUInt32LE(i + 4);
    const end = i + 8 + size + (size & 1);
    if (i + 8 + size > riffEnd) return null;
    const data = b.subarray(i + 8, i + 8 + size);
    if (type === 'EXIF') {
      // Some writers put the JPEG-style «Exif\0\0» before the TIFF block.
      const tiff = startsWith(data, EXIF_HEADER) ? data.subarray(EXIF_HEADER.length) : data;
      const orientation = readTiffOrientation(tiff);
      if (orientation === null) return null;
      const minimal = orientation !== 1 ? minimalTiff(orientation) : null;
      if (minimal && data.equals(minimal)) {
        chunks.push(b.subarray(i, Math.min(end, riffEnd)));
        keepsExif = true;
      } else {
        changed = true;
        if (minimal) {
          chunks.push(riffChunk('EXIF', minimal));
          keepsExif = true;
        }
      }
    } else if (type === 'XMP ') {
      changed = true;
    } else {
      if (type === 'VP8X') vp8x = chunks.length;
      chunks.push(b.subarray(i, Math.min(end, riffEnd)));
    }
    i = end;
  }
  if (!changed) return { buffer: b, changed: false };
  if (vp8x >= 0) {
    const header = Buffer.from(chunks[vp8x]);
    header[8] = (header[8] & ~(VP8X_EXIF | VP8X_XMP)) | (keepsExif ? VP8X_EXIF : 0);
    chunks[vp8x] = header;
  }
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(4 + body.length, 4);
  head.write('WEBP', 8, 'latin1');
  return { buffer: Buffer.concat([head, body]), changed: true };
}

function riffChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(8 + data.length + (data.length & 1));
  chunk.write(type, 0, 'latin1');
  chunk.writeUInt32LE(data.length, 4);
  data.copy(chunk, 8);
  return chunk;
}

function startsWith(b: Buffer, prefix: Buffer): boolean {
  return b.length >= prefix.length && b.subarray(0, prefix.length).equals(prefix);
}
