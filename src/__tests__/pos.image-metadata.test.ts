// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.image-metadata.test.ts
//
// A photo from a phone carries the GPS position where it was taken, the phone
// and the hour; `/pos-uploads` hands every product photo to anyone. These pin
// what stripImageMetadata takes out of a JPEG, PNG and WebP — and what it
// keeps so the picture looks the same: the scan bytes, the colour profile and
// the orientation of a photo taken sideways. The fixtures are made here: a
// picture from `sharp`, with hand-built Exif/XMP/IPTC blocks put into it.

import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { jpegHeadNeedsStrip, readTiffOrientation, stripImageMetadata } from '../pos/image-metadata.js';

const PHONE = 'TestPhone 15 Pro';
const XMP_MARK = 'exif:GPSLatitude';

// ── fixture builders ─────────────────────────────────────────────────────────

interface Entry { tag: number; type: number; count: number; value: Buffer }

const ascii = (tag: number, text: string): Entry => {
  const value = Buffer.from(`${text}\0`, 'latin1');
  return { tag, type: 2, count: value.length, value };
};
const short = (tag: number, n: number): Entry => {
  const value = Buffer.alloc(2);
  value.writeUInt16BE(n);
  return { tag, type: 3, count: 1, value };
};
const rationals = (tag: number, pairs: Array<[number, number]>): Entry => {
  const value = Buffer.alloc(8 * pairs.length);
  pairs.forEach(([a, b], k) => { value.writeUInt32BE(a, 8 * k); value.writeUInt32BE(b, 8 * k + 4); });
  return { tag, type: 5, count: pairs.length, value };
};

/** One big-endian IFD at `at`, its long values after it; returns the bytes and where the next free byte is. */
function ifd(entries: Entry[], at: number): { bytes: Buffer; end: number } {
  const head = Buffer.alloc(2 + entries.length * 12 + 4);
  head.writeUInt16BE(entries.length, 0);
  let data = at + head.length;
  const tails: Buffer[] = [];
  entries.forEach((e, k) => {
    const o = 2 + k * 12;
    head.writeUInt16BE(e.tag, o);
    head.writeUInt16BE(e.type, o + 2);
    head.writeUInt32BE(e.count, o + 4);
    if (e.value.length <= 4) {
      e.value.copy(head, o + 8);
    } else {
      head.writeUInt32BE(data, o + 8);
      const padded = Buffer.concat([e.value, Buffer.alloc(e.value.length & 1)]);
      tails.push(padded);
      data += padded.length;
    }
  });
  return { bytes: Buffer.concat([head, ...tails]), end: data };
}

/** A TIFF block like a phone writes: phone, hour, orientation and a GPS position. */
function phoneTiff(orientation: number): Buffer {
  const header = Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8]);
  const gpsPointer = { tag: 0x8825, type: 4, count: 1, value: Buffer.alloc(4) };
  const ifd0Entries = [ascii(0x010f, PHONE), short(0x0112, orientation), ascii(0x0132, '2026:12:09 10:11:12'), gpsPointer];
  const first = ifd(ifd0Entries, 8);
  gpsPointer.value.writeUInt32BE(first.end);
  const ifd0 = ifd(ifd0Entries, 8);
  const gps = ifd([ascii(0x0001, 'N'), rationals(0x0002, [[50, 1], [27, 1], [1234, 100]]), ascii(0x0003, 'E'), rationals(0x0004, [[30, 1], [31, 1], [0, 1]])], ifd0.end);
  return Buffer.concat([header, ifd0.bytes, gps.bytes]);
}

function jpegSegment(marker: number, body: Buffer): Buffer {
  const s = Buffer.alloc(4);
  s[0] = 0xff;
  s[1] = marker;
  s.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([s, body]);
}

const exifSegment = (orientation: number) =>
  jpegSegment(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), phoneTiff(orientation)]));
const xmpSegment = () =>
  jpegSegment(0xe1, Buffer.from(`http://ns.adobe.com/xap/1.0/\0<x:xmpmeta><rdf:Description ${XMP_MARK}="50,27.2N"/></x:xmpmeta>`, 'latin1'));

/** A small picture, distinct pixels, an iPhone's P3 colour profile. */
async function baseJpeg(progressive = false): Promise<Buffer> {
  return sharp({ create: { width: 64, height: 48, channels: 3, background: { r: 200, g: 120, b: 40 } } })
    .composite([{ input: Buffer.from('<svg width="64" height="48"><rect x="4" y="4" width="20" height="30" fill="#1050c0"/></svg>'), left: 0, top: 0 }])
    .withIccProfile('p3')
    .jpeg({ quality: 90, progressive })
    .toBuffer();
}

/** The base picture with `segments` put right after SOI, and `trailer` after its end. */
function withSegments(jpeg: Buffer, segments: Buffer[], trailer = Buffer.alloc(0)): Buffer {
  return Buffer.concat([jpeg.subarray(0, 2), ...segments, jpeg.subarray(2), trailer]);
}

async function pixels(b: Buffer) {
  return sharp(b).rotate().raw().toBuffer({ resolveWithObject: true });
}

async function expectSamePicture(before: Buffer, after: Buffer) {
  const [a, z] = await Promise.all([pixels(before), pixels(after)]);
  expect([z.info.width, z.info.height, z.info.channels]).toEqual([a.info.width, a.info.height, a.info.channels]);
  expect(z.data.equals(a.data)).toBe(true);
}

const contains = (b: Buffer, text: string) => b.includes(Buffer.from(text, 'latin1'));

// ── PNG / WebP helpers ───────────────────────────────────────────────────────

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let k = 0; k < 8; k += 1) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const c = Buffer.alloc(12 + data.length);
  c.writeUInt32BE(data.length, 0);
  c.write(type, 4, 'latin1');
  data.copy(c, 8);
  c.writeUInt32BE(crc32(c.subarray(4, 8 + data.length)), 8 + data.length);
  return c;
}

/** The PNG with `chunks` put right after IHDR. */
function pngWith(png: Buffer, chunks: Buffer[]): Buffer {
  const ihdrEnd = 8 + 12 + png.readUInt32BE(8);
  return Buffer.concat([png.subarray(0, ihdrEnd), ...chunks, png.subarray(ihdrEnd)]);
}

function pngChunkTypes(png: Buffer): string[] {
  const types: string[] = [];
  for (let i = 8; i + 12 <= png.length; i += 12 + png.readUInt32BE(i)) types.push(png.toString('latin1', i + 4, i + 8));
  return types;
}

function webpChunkTypes(webp: Buffer): string[] {
  const types: string[] = [];
  for (let i = 12; i + 8 <= webp.length; ) {
    const size = webp.readUInt32LE(i + 4);
    types.push(webp.toString('latin1', i, i + 4));
    i += 8 + size + (size & 1);
  }
  return types;
}

// ── JPEG ─────────────────────────────────────────────────────────────────────

describe('stripImageMetadata — JPEG', () => {
  it('takes out the phone, the hour, the GPS position, XMP, IPTC and comments; keeps the colour profile and the turn', async () => {
    const before = withSegments(await baseJpeg(), [
      exifSegment(6),
      xmpSegment(),
      jpegSegment(0xed, Buffer.from('Photoshop 3.0\0 8BIM GPS city', 'latin1')),
      jpegSegment(0xfe, Buffer.from(`shot on ${PHONE}`, 'latin1')),
    ]);
    expect(contains(before, PHONE)).toBe(true);
    const meta = await sharp(before).metadata();
    expect(meta.orientation).toBe(6);

    const result = stripImageMetadata(before);
    expect(result?.changed).toBe(true);
    const after = result!.buffer;
    expect(contains(after, PHONE)).toBe(false);
    expect(contains(after, XMP_MARK)).toBe(false);
    expect(contains(after, 'Photoshop')).toBe(false);
    expect(contains(after, '2026:12:09')).toBe(false);

    const kept = await sharp(after).metadata();
    expect(kept.orientation).toBe(6); // still taken sideways — not lying down
    expect(kept.icc?.length).toBe(meta.icc?.length); // the P3 colours
    // What is left of Exif is one tag: the orientation.
    expect(kept.exif?.length).toBe(6 + 26);
    expect(readTiffOrientation(kept.exif!.subarray(6))).toBe(6);
    expect([kept.width, kept.height]).toEqual([64, 48]);
    await expectSamePicture(before, after);
  });

  it('drops Exif whole when the picture needs no turn', async () => {
    const before = withSegments(await baseJpeg(), [exifSegment(1)]);
    const after = stripImageMetadata(before)!.buffer;
    expect(contains(after, PHONE)).toBe(false);
    const kept = await sharp(after).metadata();
    expect(kept.exif).toBeUndefined();
    expect(kept.orientation).toBeUndefined();
    await expectSamePicture(before, after);
  });

  it('is done once: a stripped photo has nothing left to take out, and its head says so', async () => {
    const before = withSegments(await baseJpeg(), [exifSegment(8), xmpSegment()]);
    expect(jpegHeadNeedsStrip(before)).toBe(true);
    const once = stripImageMetadata(before)!;
    const twice = stripImageMetadata(once.buffer)!;
    expect(twice.changed).toBe(false);
    expect(twice.buffer).toBe(once.buffer);
    expect(jpegHeadNeedsStrip(once.buffer)).toBe(false);
    // A picture with no metadata at all is left as it is.
    const plain = await baseJpeg();
    expect(stripImageMetadata(plain)?.changed).toBe(false);
  });

  it('copies a progressive picture’s scans untouched', async () => {
    const before = withSegments(await baseJpeg(true), [exifSegment(3)]);
    const after = stripImageMetadata(before)!.buffer;
    expect(contains(after, PHONE)).toBe(false);
    expect((await sharp(after).metadata()).isProgressive).toBe(true);
    await expectSamePicture(before, after);
  });

  it('takes out a second picture after the end (an HDR gain map) and its MPF index', async () => {
    const secondary = withSegments(await baseJpeg(), [exifSegment(1)]);
    const before = withSegments(await baseJpeg(), [exifSegment(6), jpegSegment(0xe2, Buffer.from('MPF\0MM\0*', 'latin1'))], secondary);
    const after = stripImageMetadata(before)!.buffer;
    expect(contains(after, 'MPF\0')).toBe(false);
    expect(contains(after, PHONE)).toBe(false);
    expect(after[after.length - 2]).toBe(0xff);
    expect(after[after.length - 1]).toBe(0xd9);
    await expectSamePicture(before, after);
  });

  it('leaves alone what it cannot read with certainty', async () => {
    const jpeg = withSegments(await baseJpeg(), [exifSegment(6)]);
    expect(stripImageMetadata(jpeg.subarray(0, Math.floor(jpeg.length / 2)))).toBeNull(); // truncated
    expect(stripImageMetadata(Buffer.from('binary-image-bytes'))).toBeNull(); // not a picture
    const brokenExif = withSegments(await baseJpeg(), [jpegSegment(0xe1, Buffer.from('Exif\0\0XX\0*junk', 'latin1'))]);
    expect(stripImageMetadata(brokenExif)).toBeNull(); // its turn unknown: never risk laying it down
    expect(jpegHeadNeedsStrip(Buffer.from('GIF89a'))).toBeNull();
    // A head that ends before the first scan cannot tell.
    expect(jpegHeadNeedsStrip(jpeg.subarray(0, 40))).toBeNull();
  });
});

// ── PNG ──────────────────────────────────────────────────────────────────────

describe('stripImageMetadata — PNG', () => {
  it('takes out eXIf and the text chunks, keeps the turn as a minimal eXIf and the colours', async () => {
    const png = await sharp({ create: { width: 30, height: 20, channels: 4, background: { r: 10, g: 200, b: 90, alpha: 0.8 } } })
      .withIccProfile('p3')
      .png()
      .toBuffer();
    const before = pngWith(png, [
      pngChunk('eXIf', phoneTiff(6)),
      pngChunk('tEXt', Buffer.from(`Comment\0${PHONE}`, 'latin1')),
      pngChunk('iTXt', Buffer.from(`XML:com.adobe.xmp\0\0\0\0\0<x ${XMP_MARK}/>`, 'latin1')),
      pngChunk('tIME', Buffer.from([0x07, 0xea, 12, 9, 10, 11, 12])),
    ]);
    const after = stripImageMetadata(before)!.buffer;
    expect(contains(after, PHONE)).toBe(false);
    expect(contains(after, XMP_MARK)).toBe(false);
    const types = pngChunkTypes(after);
    expect(types).toContain('iCCP');
    expect(types).not.toContain('tEXt');
    expect(types).not.toContain('tIME');
    expect(types.filter((t) => t === 'eXIf')).toHaveLength(1);
    expect((await sharp(after).metadata()).orientation).toBe(6);
    await expectSamePicture(before, after);
    expect(stripImageMetadata(after)?.changed).toBe(false);
  });
});

// ── WebP ─────────────────────────────────────────────────────────────────────

describe('stripImageMetadata — WebP', () => {
  it('takes out the EXIF and XMP chunks and clears their flags', async () => {
    const before = await sharp({ create: { width: 40, height: 30, channels: 3, background: { r: 90, g: 30, b: 160 } } })
      .withExif({ IFD0: { Make: PHONE, Copyright: 'someone' } })
      .withXmp(`<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description ${XMP_MARK}="50,27N"/></rdf:RDF></x:xmpmeta>`)
      .webp({ quality: 90 })
      .toBuffer();
    expect(contains(before, PHONE)).toBe(true);
    expect(webpChunkTypes(before)).toEqual(expect.arrayContaining(['VP8X', 'EXIF', 'XMP ']));

    const after = stripImageMetadata(before)!.buffer;
    expect(contains(after, PHONE)).toBe(false);
    expect(contains(after, XMP_MARK)).toBe(false);
    expect(webpChunkTypes(after)).not.toContain('EXIF');
    expect(webpChunkTypes(after)).not.toContain('XMP ');
    const vp8x = 12 + 8; // the flags byte of the first chunk
    expect(after[vp8x] & 0x0c).toBe(0);
    expect(after.readUInt32LE(4)).toBe(after.length - 8);
    const meta = await sharp(after).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    await expectSamePicture(before, after);
    expect(stripImageMetadata(after)?.changed).toBe(false);
  });

  it('leaves a GIF as it is', async () => {
    const gif = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#808080' } }).gif().toBuffer();
    expect(stripImageMetadata(gif)).toBeNull();
  });
});
