// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/__tests__/pos.uploads.service.test.ts
//
// The only POS service with no database behind it — it writes product photos
// onto the Railway volume. Worth pinning: the MIME allowlist, the extension it
// picks (the stored name must not inherit whatever the client sent), the 5 MB
// cap, and that every accepted upload lands under POS_UPLOADS_DIR with a
// non-guessable name. Since F10 (TechDocs/POS_QR_MENU_FEEDBACK.md §11.2) also
// the thumbnail made beside every raster photo, and the boot-time backfill;
// since ПШ1-В the metadata (GPS, phone, hour) taken out of every stored photo —
// the format rules themselves are pos.image-metadata.test.ts — and the sizes
// a product page draws (`.s480/.s960/.s1600.webp`).

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'crypto';
import { readdir, readFile, rm, stat, writeFile } from 'fs/promises';
import path from 'path';
import { Readable } from 'stream';
import sharp from 'sharp';
import type { MultipartFile } from '@fastify/multipart';
import {
  IMAGE_SIZES,
  POS_UPLOADS_DIR,
  POS_UPLOADS_PREFIX,
  THUMB_SIZE,
  THUMB_SUFFIX,
  backfillSizes,
  backfillThumbs,
  ensureUploadsDir,
  imageSetOf,
  queueSizes,
  resetKnownImages,
  sizeNameOf,
  resetKnownThumbs,
  saveImageBuffer,
  saveProductImage,
  setMinFreeBytesForTests,
  setSizeRetryDelaysForTests,
  setUploadSizesForTests,
  stripUploadsMetadata,
  thumbNameOf,
  thumbUrlOf,
  whenSizesIdle,
} from '../pos/uploads.service.js';

const written: string[] = [];

/**
 * A boot pass that looks only at this test's own files: the uploads directory
 * is shared with the test files running beside this one.
 */
const ownFiles = (name: string) => {
  const stem = name.replace(/\.[^.]+$/, '');
  return { only: (f: string) => f.includes(stem) };
};

/** Minimal stand-in for the @fastify/multipart file part. */
function fakeFile(
  opts: { mimetype: string; filename?: string; body?: Buffer; truncated?: boolean }
): MultipartFile {
  const stream = Readable.from([opts.body ?? Buffer.from('binary-image-bytes')]);
  (stream as Readable & { truncated?: boolean }).truncated = opts.truncated ?? false;
  return {
    mimetype: opts.mimetype,
    filename: opts.filename ?? 'upload.bin',
    file: stream,
  } as unknown as MultipartFile;
}

async function save(opts: Parameters<typeof fakeFile>[0]) {
  const saved = await saveProductImage(fakeFile(opts));
  written.push(saved.filename);
  return saved;
}

afterAll(async () => {
  await whenSizesIdle();
  await Promise.all(
    written
      .flatMap((f) => [f, thumbNameOf(f), ...IMAGE_SIZES.map((box) => sizeNameOf(f, box))])
      .map((f) => rm(path.join(POS_UPLOADS_DIR, f), { force: true }))
  );
});

/** A real picture, so `sharp` has something to shrink: a flat 600×400. */
const realPng = () =>
  sharp({ create: { width: 600, height: 400, channels: 3, background: { r: 200, g: 40, b: 40 } } }).png().toBuffer();

/** What the oversize upload of the «no partial file» test is made of. */
const OVERSIZE_BYTE = 0x41;

/**
 * Files that appeared in the uploads folder since `before` and carry the bytes
 * of a rejected upload — all `OVERSIZE_BYTE`, or the start of `marker`. Every
 * other new file belongs to a test file running beside this one (it may be gone
 * again by the time it is read, or still empty) and is passed by.
 */
async function rejectedLeftovers(before: Set<string>, marker: Buffer): Promise<string[]> {
  const found: string[] = [];
  for (const name of await readdir(POS_UPLOADS_DIR)) {
    if (before.has(name)) continue;
    const head = (await readFile(path.join(POS_UPLOADS_DIR, name)).catch(() => null))?.subarray(0, marker.length);
    if (!head?.length) continue;
    if (head.every((byte) => byte === OVERSIZE_BYTE) || marker.subarray(0, head.length).equals(head)) found.push(name);
  }
  return found.sort();
}

describe('POS uploads service', () => {
  it('creates the uploads directory idempotently', async () => {
    await ensureUploadsDir();
    await ensureUploadsDir();
    expect((await stat(POS_UPLOADS_DIR)).isDirectory()).toBe(true);
  });

  it('writes the bytes it was given and returns a URL under the public prefix', async () => {
    const body = Buffer.from('the actual jpeg bytes');
    const saved = await save({ mimetype: 'image/jpeg', body });

    expect(saved.url).toBe(`${POS_UPLOADS_PREFIX}/${saved.filename}`);
    const onDisk = await readFile(path.join(POS_UPLOADS_DIR, saved.filename));
    expect(onDisk.equals(body)).toBe(true);
  });

  it.each([
    ['image/jpeg', '.jpg'],
    ['image/png', '.png'],
    ['image/webp', '.webp'],
    ['image/gif', '.gif'],
  ])('stores %s as %s regardless of the uploaded name', async (mimetype, ext) => {
    const saved = await save({ mimetype, filename: 'evil.php' });
    expect(path.extname(saved.filename)).toBe(ext);
  });

  it('never reuses the client filename — the stored name is a fresh UUID', async () => {
    const a = await save({ mimetype: 'image/png', filename: 'photo.png' });
    const b = await save({ mimetype: 'image/png', filename: 'photo.png' });

    expect(a.filename).not.toBe(b.filename);
    expect(a.filename).not.toContain('photo');
    expect(a.filename).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.png$/
    );
  });

  it.each(['application/pdf', 'image/svg+xml', 'text/html', 'application/octet-stream'])(
    'rejects %s',
    async (mimetype) => {
      await expect(saveProductImage(fakeFile({ mimetype }))).rejects.toThrow(
        'Дозволені формати: JPEG, PNG, WebP, GIF'
      );
    }
  );

  it('aborts an upload larger than 5 MB', async () => {
    const tooBig = Buffer.alloc(5 * 1024 * 1024 + 1, 0x41);
    await expect(
      saveProductImage(fakeFile({ mimetype: 'image/jpeg', body: tooBig }))
    ).rejects.toThrow('Файл більше 5 МБ');
  });

  it('accepts a file exactly at the 5 MB limit', async () => {
    const saved = await save({
      mimetype: 'image/jpeg',
      body: Buffer.alloc(5 * 1024 * 1024, 0x41),
    });
    expect((await stat(path.join(POS_UPLOADS_DIR, saved.filename))).size).toBe(
      5 * 1024 * 1024
    );
  });

  it('rejects a stream the multipart layer marked truncated', async () => {
    await expect(
      saveProductImage(fakeFile({ mimetype: 'image/jpeg', truncated: true }))
    ).rejects.toThrow('Файл більше 5 МБ');
  });

  it('leaves no partial file behind when an upload is rejected', async () => {
    // The folder is shared: eight other test files upload into it and vitest
    // runs them beside this one, so a listing taken before and after is not
    // this test's alone — in CI on 2026-11-20 a neighbour's photo landed
    // between the two and failed a pull request that touched no upload code.
    // So the test looks for what ITS two rejected uploads would have left,
    // by their own bytes, among the files that are new (`rejectedLeftovers`).
    const oversize = Buffer.alloc(5 * 1024 * 1024 + 1, OVERSIZE_BYTE);
    const marker = Buffer.from(`rejected-upload-${randomUUID()}`);
    const before = new Set(await readdir(POS_UPLOADS_DIR));

    await expect(saveProductImage(fakeFile({ mimetype: 'image/jpeg', body: oversize }))).rejects.toThrow();
    await expect(
      saveProductImage(fakeFile({ mimetype: 'image/jpeg', body: marker, truncated: true }))
    ).rejects.toThrow();

    expect(await rejectedLeftovers(before, marker)).toEqual([]);
  });

  it('would notice such a file: the leftover check finds the rejected bytes and passes a neighbour\u2019s photo by', async () => {
    // The assertion above is worth something only if it can fail.
    const marker = Buffer.from(`rejected-upload-${randomUUID()}`);
    const before = new Set(await readdir(POS_UPLOADS_DIR));
    const plant = async (body: Buffer) => {
      const name = `${randomUUID()}.jpg`;
      written.push(name);
      await writeFile(path.join(POS_UPLOADS_DIR, name), body);
      return name;
    };
    const truncated = await plant(marker);
    const partialOversize = await plant(Buffer.alloc(4096, OVERSIZE_BYTE));
    await plant(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('a neighbour\u2019s photo')]));
    await plant(Buffer.alloc(0));

    expect(await rejectedLeftovers(before, marker)).toEqual([truncated, partialOversize].sort());
  });
});

describe('the cards’ thumbnails (F10)', () => {
  it('names a thumbnail after its photo, and answers a URL only for an upload whose thumbnail it has seen', () => {
    expect(thumbNameOf('ab12.jpg')).toBe(`ab12${THUMB_SUFFIX}`);
    expect(thumbNameOf('ab12.PNG')).toBe(`ab12${THUMB_SUFFIX}`);
    expect(thumbNameOf(`ab12${THUMB_SUFFIX}`)).toBe(`ab12${THUMB_SUFFIX}`);
    expect(thumbUrlOf(null)).toBeNull();
    expect(thumbUrlOf('/demo-cafe/latte.svg')).toBeNull();
    expect(thumbUrlOf('https://cdn.example.com/photo.jpg')).toBeNull();
    expect(thumbUrlOf(`${POS_UPLOADS_PREFIX}/never-seen.jpg`)).toBeNull();
    expect(thumbUrlOf(`${POS_UPLOADS_PREFIX}/../etc/passwd`)).toBeNull();
    expect(thumbUrlOf(`${POS_UPLOADS_PREFIX}/x${THUMB_SUFFIX}`)).toBeNull();
  });

  it('makes a 264×264 WebP beside a photo the server fetched itself, and says so through thumbUrlOf', async () => {
    const saved = await saveImageBuffer(await realPng());
    written.push(saved.filename);
    const thumb = thumbNameOf(saved.filename);
    const meta = await sharp(path.join(POS_UPLOADS_DIR, thumb)).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['webp', THUMB_SIZE, THUMB_SIZE]);
    expect(thumbUrlOf(saved.url)).toBe(`${POS_UPLOADS_PREFIX}/${thumb}`);
  });

  it('makes one for a browser upload too — a GIF from its first frame — and never fails the upload over it', async () => {
    const gif = await sharp({ create: { width: 300, height: 300, channels: 3, background: { r: 10, g: 120, b: 10 } } }).gif().toBuffer();
    const animated = await save({ mimetype: 'image/gif', body: gif });
    const meta = await sharp(path.join(POS_UPLOADS_DIR, thumbNameOf(animated.filename))).metadata();
    expect([meta.format, meta.width, meta.height, meta.pages ?? 1]).toEqual(['webp', THUMB_SIZE, THUMB_SIZE, 1]);
    expect(thumbUrlOf(animated.url)).toMatch(new RegExp(`${THUMB_SUFFIX.replace('.', '\\.')}$`));

    // Bytes that are not a picture at all: the upload lands as before, the card loads the file itself.
    const garbage = await save({ mimetype: 'image/jpeg', body: Buffer.from('not a jpeg at all') });
    expect((await readFile(path.join(POS_UPLOADS_DIR, garbage.filename))).toString()).toBe('not a jpeg at all');
    await expect(stat(path.join(POS_UPLOADS_DIR, thumbNameOf(garbage.filename)))).rejects.toThrow();
    expect(thumbUrlOf(garbage.url)).toBeNull();
  });

  it('backfills the photos that predate it at boot, remembers the ones there, and makes nothing on a second pass', async () => {
    await ensureUploadsDir();
    const name = `backfill-${Date.now()}.png`;
    written.push(name);
    await writeFile(path.join(POS_UPLOADS_DIR, name), await realPng());
    resetKnownThumbs();
    expect(thumbUrlOf(`${POS_UPLOADS_PREFIX}/${name}`)).toBeNull();

    const first = await backfillThumbs(ownFiles(name));
    expect(first).toEqual({ had: 0, made: 1, failed: 0 });
    expect(thumbUrlOf(`${POS_UPLOADS_PREFIX}/${name}`)).toBe(`${POS_UPLOADS_PREFIX}/${thumbNameOf(name)}`);

    resetKnownThumbs();
    const again = await backfillThumbs(ownFiles(name));
    expect(again).toEqual({ had: 1, made: 0, failed: 0 });
    // Re-read from disk, so a thumbnail made by an earlier boot is known without being remade.
    expect(thumbUrlOf(`${POS_UPLOADS_PREFIX}/${name}`)).toBe(`${POS_UPLOADS_PREFIX}/${thumbNameOf(name)}`);
  });
});

describe('no GPS position, phone or hour on a stored photo (ПШ1-В)', () => {
  const PHONE = 'TestPhone 15 Pro';

  /** A JPEG taken sideways (orientation 6) whose Exif names the phone and has a GPS block. */
  async function phoneJpeg(): Promise<Buffer> {
    const jpeg = await sharp({ create: { width: 40, height: 30, channels: 3, background: { r: 200, g: 60, b: 90 } } })
      .jpeg()
      .toBuffer();
    const tiff = Buffer.alloc(8 + 2 + 3 * 12 + 4 + 18 + 2 + 12 + 4);
    tiff.write('MM', 0, 'latin1');
    tiff.writeUInt16BE(42, 2);
    tiff.writeUInt32BE(8, 4);
    tiff.writeUInt16BE(3, 8);
    const data = 8 + 2 + 3 * 12 + 4; // after IFD0
    const gpsAt = data + 18;
    [
      [0x010f, 2, PHONE.length + 1, data], // Make → its text below
      [0x0112, 3, 1, 6 << 16], // Orientation 6, left-justified
      [0x8825, 4, 1, gpsAt], // GPSInfo
    ].forEach(([tag, type, count, value], k) => {
      const o = 10 + k * 12;
      tiff.writeUInt16BE(tag, o);
      tiff.writeUInt16BE(type, o + 2);
      tiff.writeUInt32BE(count, o + 4);
      tiff.writeUInt32BE(value, o + 8);
    });
    tiff.write(`${PHONE}\0`, data, 'latin1');
    tiff.writeUInt16BE(1, gpsAt); // one GPS tag: GPSLatitudeRef «N»
    tiff.writeUInt16BE(0x0001, gpsAt + 2);
    tiff.writeUInt16BE(2, gpsAt + 4);
    tiff.writeUInt32BE(2, gpsAt + 6);
    tiff.write('N\0', gpsAt + 10, 'latin1');
    const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
    const app1 = Buffer.from([0xff, 0xe1, 0, 0]);
    app1.writeUInt16BE(body.length + 2, 2);
    return Buffer.concat([jpeg.subarray(0, 2), app1, body, jpeg.subarray(2)]);
  }

  const hasPhone = (b: Buffer) => b.includes(Buffer.from(PHONE, 'latin1'));

  it('takes it out of a photo the server fetched itself, keeps it turned, and makes its thumbnail', async () => {
    const source = await phoneJpeg();
    expect(hasPhone(source)).toBe(true);
    const saved = await saveImageBuffer(source);
    written.push(saved.filename);
    const stored = await readFile(path.join(POS_UPLOADS_DIR, saved.filename));
    expect(hasPhone(stored)).toBe(false);
    expect((await sharp(stored).metadata()).orientation).toBe(6);
    expect(thumbUrlOf(saved.url)).toBe(`${POS_UPLOADS_PREFIX}/${thumbNameOf(saved.filename)}`);
  });

  it('takes it out of a browser upload before answering', async () => {
    const saved = await save({ mimetype: 'image/jpeg', filename: 'IMG_0001.JPG', body: await phoneJpeg() });
    const stored = await readFile(path.join(POS_UPLOADS_DIR, saved.filename));
    expect(hasPhone(stored)).toBe(false);
    expect((await sharp(stored).metadata()).orientation).toBe(6);
    // No temporary file left behind.
    expect((await readdir(POS_UPLOADS_DIR)).filter((f) => f.includes(saved.filename) && f.endsWith('.tmp'))).toEqual([]);
  });

  it('cleans the photos already on the volume at boot, once, and sweeps a pass’s leftovers', async () => {
    await ensureUploadsDir();
    const name = `strip-${Date.now()}.jpg`;
    const leftover = `.${name}.strip.tmp`;
    written.push(name);
    await writeFile(path.join(POS_UPLOADS_DIR, name), await phoneJpeg());
    await writeFile(path.join(POS_UPLOADS_DIR, leftover), Buffer.from('half-written'));

    const first = await stripUploadsMetadata(ownFiles(name));
    expect(first.stripped).toBe(1);
    const stored = await readFile(path.join(POS_UPLOADS_DIR, name));
    expect(hasPhone(stored)).toBe(false);
    expect((await sharp(stored).metadata()).orientation).toBe(6);
    await expect(stat(path.join(POS_UPLOADS_DIR, leftover))).rejects.toThrow();

    const before = await stat(path.join(POS_UPLOADS_DIR, name));
    await stripUploadsMetadata(ownFiles(name));
    const after = await stat(path.join(POS_UPLOADS_DIR, name));
    expect(after.mtimeMs).toBe(before.mtimeMs); // nothing left to take out: not rewritten
  });
});

describe('the sizes a product page draws (ПШ1-В)', () => {
  // Under vitest an upload cuts no sizes unless a test asks — this block does.
  beforeAll(() => setUploadSizesForTests(true));
  afterAll(() => setUploadSizesForTests(false));
  afterEach(() => {
    setMinFreeBytesForTests(null);
    setSizeRetryDelaysForTests(null);
  });

  const bigPng = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: '#a06030' } }).png().toBuffer();

  /** A photo taken sideways like a phone's: stored 4000×3000 with orientation 6, shown 3000×4000. */
  const sidewaysPhoto = async () =>
    sharp(await sharp({ create: { width: 4000, height: 3000, channels: 3, background: { r: 230, g: 190, b: 200 } } }).jpeg({ quality: 70 }).toBuffer())
      .withMetadata({ orientation: 6 })
      .jpeg({ quality: 70 })
      .toBuffer();

  async function widthOf(name: string) {
    const meta = await sharp(path.join(POS_UPLOADS_DIR, name)).metadata();
    return [meta.width, meta.height, meta.format];
  }

  it('fits the long side into 480, 960 and 1600 after the upload is answered, turned upright, and lists them', async () => {
    const source = await sidewaysPhoto();
    expect((await sharp(source).metadata()).orientation).toBe(6);
    const saved = await saveImageBuffer(source);
    written.push(saved.filename);
    expect(imageSetOf(saved.url)).toBeNull(); // the answer did not wait for them
    await whenSizesIdle();

    const set = imageSetOf(saved.url)!;
    expect(set.url).toBe(saved.url);
    expect([set.width, set.height]).toEqual([3000, 4000]); // upright, as a page shows it
    expect(set.sizes.map((s) => s.width)).toEqual([360, 720, 1200]);
    expect(set.sizes.map((s) => s.url)).toEqual(IMAGE_SIZES.map((box) => `${POS_UPLOADS_PREFIX}/${sizeNameOf(saved.filename, box)}`));
    // The 4000 px original is never among them.
    expect(set.sizes.some((s) => s.url === saved.url)).toBe(false);
    for (const box of IMAGE_SIZES) {
      const [sw, sh, format] = await widthOf(sizeNameOf(saved.filename, box));
      expect(format).toBe('webp');
      expect(sh).toBe(box); // turned upright: the height is the long side
      expect(sw).toBe((box * 3) / 4);
    }
  });

  it('never enlarges: a small photo gets the boxes it is larger than, and is itself the largest choice', async () => {
    const small = await sharp({ create: { width: 800, height: 600, channels: 3, background: '#3060a0' } }).jpeg().toBuffer();
    const saved = await saveImageBuffer(small);
    written.push(saved.filename);
    await whenSizesIdle();
    const set = imageSetOf(saved.url)!;
    expect(set.sizes).toEqual([
      { url: `${POS_UPLOADS_PREFIX}/${sizeNameOf(saved.filename, 480)}`, width: 480 },
      { url: saved.url, width: 800 },
    ]);
    await expect(stat(path.join(POS_UPLOADS_DIR, sizeNameOf(saved.filename, 960)))).rejects.toThrow();
  });

  it('knows nothing of a picture that is not a photo of the volume', () => {
    expect(imageSetOf(null)).toBeNull();
    expect(imageSetOf('/demo-cafe/latte.svg')).toBeNull();
    expect(imageSetOf('https://cdn.example.com/photo.jpg')).toBeNull();
    expect(imageSetOf(`${POS_UPLOADS_PREFIX}/never-uploaded.jpg`)).toBeNull();
  });

  it('makes the missing ones at boot, reads the ones there on the next, and never treats a size as a photo', async () => {
    await ensureUploadsDir();
    const name = `sizes-${Date.now()}.png`;
    written.push(name);
    await writeFile(path.join(POS_UPLOADS_DIR, name), await sharp({ create: { width: 1200, height: 1000, channels: 3, background: '#a06030' } }).png().toBuffer());
    const leftover = `.${sizeNameOf(name, 480)}.tmp`;
    await writeFile(path.join(POS_UPLOADS_DIR, leftover), Buffer.from('half-written'));
    resetKnownImages();

    const first = await backfillSizes(ownFiles(name));
    expect(first).toEqual({ had: 0, made: 1, failed: 0, skipped: 0 });
    const url = `${POS_UPLOADS_PREFIX}/${name}`;
    expect(imageSetOf(url)?.sizes.map((s) => s.width)).toEqual([480, 960, 1200]);
    const madeAt = (await stat(path.join(POS_UPLOADS_DIR, sizeNameOf(name, 960)))).mtimeMs;

    resetKnownImages();
    const again = await backfillSizes(ownFiles(name));
    expect(again).toEqual({ had: 1, made: 0, failed: 0, skipped: 0 });
    expect(imageSetOf(url)?.sizes.map((s) => s.width)).toEqual([480, 960, 1200]);
    expect((await stat(path.join(POS_UPLOADS_DIR, sizeNameOf(name, 960)))).mtimeMs).toBe(madeAt);

    // A size gets no thumbnail and no sizes of its own; a pass's leftover is swept.
    await backfillThumbs(ownFiles(name));
    await expect(stat(path.join(POS_UPLOADS_DIR, thumbNameOf(sizeNameOf(name, 480))))).rejects.toThrow();
    await expect(stat(path.join(POS_UPLOADS_DIR, sizeNameOf(sizeNameOf(name, 960), 480)))).rejects.toThrow();
    await stripUploadsMetadata(ownFiles(name));
    await expect(stat(path.join(POS_UPLOADS_DIR, leftover))).rejects.toThrow();
  });

  it('a pass looks only at the files it is given: another test file\u2019s photo and half-written size are left alone', async () => {
    await ensureUploadsDir();
    const mine = `pass-mine-${Date.now()}.png`;
    const theirs = `pass-theirs-${Date.now()}.png`;
    written.push(mine, theirs);
    await writeFile(path.join(POS_UPLOADS_DIR, mine), await bigPng(700, 500));
    await writeFile(path.join(POS_UPLOADS_DIR, theirs), await bigPng(700, 500));
    const theirTmp = `.${sizeNameOf(theirs, 480)}.tmp`;
    await writeFile(path.join(POS_UPLOADS_DIR, theirTmp), Buffer.from('being written'));
    try {
      await stripUploadsMetadata(ownFiles(mine));
      await backfillSizes(ownFiles(mine));
      await expect(stat(path.join(POS_UPLOADS_DIR, theirTmp))).resolves.toBeTruthy();
      await expect(stat(path.join(POS_UPLOADS_DIR, sizeNameOf(theirs, 480)))).rejects.toThrow();
      await expect(stat(path.join(POS_UPLOADS_DIR, sizeNameOf(mine, 480)))).resolves.toBeTruthy();
    } finally {
      await rm(path.join(POS_UPLOADS_DIR, theirTmp), { force: true });
    }
  });

  it('with no room on the volume cuts nothing, and the photo itself is the widest choice — never an empty list', async () => {
    await ensureUploadsDir();
    const name = `noroom-${Date.now()}.png`;
    written.push(name);
    await writeFile(path.join(POS_UPLOADS_DIR, name), await bigPng(2000, 1500));
    setMinFreeBytesForTests(Number.MAX_SAFE_INTEGER);

    expect(await backfillSizes(ownFiles(name))).toEqual({ had: 0, made: 0, failed: 0, skipped: 1 });
    const url = `${POS_UPLOADS_PREFIX}/${name}`;
    expect(imageSetOf(url)).toEqual({ url, width: 2000, height: 1500, sizes: [{ url, width: 2000 }] });
    await expect(stat(path.join(POS_UPLOADS_DIR, sizeNameOf(name, 480)))).rejects.toThrow();
  });

  it('lists the photo itself beside the sizes it has when one it needs cannot be read', async () => {
    await ensureUploadsDir();
    const name = `unreadable-${Date.now()}.png`;
    written.push(name);
    await writeFile(path.join(POS_UPLOADS_DIR, name), await bigPng(1200, 1000));
    expect((await backfillSizes(ownFiles(name))).made).toBe(1);
    await writeFile(path.join(POS_UPLOADS_DIR, sizeNameOf(name, 960)), Buffer.from('not a webp'));
    resetKnownImages();

    expect((await backfillSizes(ownFiles(name))).had).toBe(1);
    const url = `${POS_UPLOADS_PREFIX}/${name}`;
    expect(imageSetOf(url)?.sizes).toEqual([
      { url: `${POS_UPLOADS_PREFIX}/${sizeNameOf(name, 480)}`, width: 480 },
      { url, width: 1200 },
    ]);
  });

  it('tries an upload\u2019s sizes again when there was no room, and makes them once there is', async () => {
    await ensureUploadsDir();
    const name = `retry-room-${Date.now()}.png`;
    written.push(name);
    await writeFile(path.join(POS_UPLOADS_DIR, name), await bigPng(1000, 800));
    setSizeRetryDelaysForTests([100]);
    setMinFreeBytesForTests(Number.MAX_SAFE_INTEGER);

    expect(await queueSizes(name, { retry: true })).toBe('no-room');
    setMinFreeBytesForTests(null);
    await whenSizesIdle(); // the retry included
    expect(imageSetOf(`${POS_UPLOADS_PREFIX}/${name}`)?.sizes.map((s) => s.width)).toEqual([480, 960, 1000]);
  });

  it('tries a failed cut again, leaving no temporary file, and gives up on a photo that is gone', async () => {
    await ensureUploadsDir();
    const name = `retry-fail-${Date.now()}.jpg`;
    written.push(name);
    await writeFile(path.join(POS_UPLOADS_DIR, name), Buffer.from('not a jpeg yet'));
    const readable = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#3060a0' } }).jpeg().toBuffer();
    setSizeRetryDelaysForTests([150, 300]);

    expect(await queueSizes(name, { retry: true })).toBe('failed');
    expect((await readdir(POS_UPLOADS_DIR)).filter((f) => f.includes(name) && f.endsWith('.tmp'))).toEqual([]);
    // The photo becomes readable before the retry: it gets its sizes.
    await writeFile(path.join(POS_UPLOADS_DIR, name), readable);
    await whenSizesIdle();
    expect(imageSetOf(`${POS_UPLOADS_PREFIX}/${name}`)?.sizes.map((s) => s.width)).toEqual([480, 900]);

    expect(await queueSizes(`gone-${Date.now()}.jpg`, { retry: true })).toBe('gone');
    await whenSizesIdle(); // nothing to wait for: a photo that is gone is not tried again
  });
});
