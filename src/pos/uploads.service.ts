// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/uploads.service.ts
//
// Product photos on the Railway volume, and — since phase F10 of
// TechDocs/POS_QR_MENU_FEEDBACK.md (§11.2) — a THUMBNAIL beside each raster
// one: `<uuid>.t.webp`, 264×264 (three times the 88 px the guest's card shows),
// made by `sharp` at upload time and once at boot for the files that predate
// it. The card loads the thumbnail, the dish's sheet still loads the full
// photo. Nothing is recorded in the database: the server keeps the set of
// thumbnails it has seen on disk, and `thumbUrlOf` answers from that set.
//
// Every photo is also stripped of what it says about itself beyond its
// pixels — the GPS position, the phone, the hour (image-metadata.ts, track ПШ
// phase ПШ1-В): an upload before it is answered, and the photos already on the
// volume once at boot, each replaced only after its pixels were compared.
//
// And every photo gets SIZES beside it for a page that shows it larger than a
// card: `<uuid>.s480.webp`, `.s960.webp`, `.s1600.webp`, the long side fitted
// into the box (ПШ1-В, TechDocs/POS_ONLINE_STORE_PREMIUM.md §16.2) — made
// after the upload is answered, one file at a time (retried after a minute and
// after five when that fails or the volume is short of space), and for the
// photos that predate them at boot. Like the thumbnails, nothing goes into the
// database: the server remembers each photo's size and its sizes (`imageSetOf`).

import { createWriteStream } from 'fs';
import { access, mkdir, open, readFile, readdir, rename, statfs, unlink, writeFile } from 'fs/promises';
import path from 'path';
import { pipeline } from 'stream/promises';
import { randomUUID } from 'crypto';
import { fileURLToPath } from 'url';
import type { MultipartFile } from '@fastify/multipart';
import sharp from 'sharp';
import { logger } from '../logger.js';
import { jpegHeadNeedsStrip, stripImageMetadata } from './image-metadata.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const POS_UPLOADS_DIR = path.join(__dirname, '..', '..', 'data', 'pos-uploads');
export const POS_UPLOADS_PREFIX = '/pos-uploads';

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const MAX_BYTES = 5 * 1024 * 1024;
const TOO_LARGE = 'Файл більше 5 МБ';

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

export async function ensureUploadsDir(): Promise<void> {
  await mkdir(POS_UPLOADS_DIR, { recursive: true });
}

// ── thumbnails (F10) ─────────────────────────────────────────────────

/** The card shows 88 CSS px; three times that keeps a 3× phone screen sharp. */
export const THUMB_SIZE = 264;
export const THUMB_SUFFIX = '.t.webp';
const THUMB_QUALITY = 80;
const RASTER_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);

/** The thumbnails known to exist on disk, by file name — filled at boot and by every one made since. */
const knownThumbs = new Set<string>();

/** `<uuid>.jpg` → `<uuid>.t.webp`; a thumbnail's own name maps to itself. */
export function thumbNameOf(filename: string): string {
  if (filename.endsWith(THUMB_SUFFIX)) return filename;
  const ext = path.extname(filename);
  return `${ext ? filename.slice(0, -ext.length) : filename}${THUMB_SUFFIX}`;
}

/**
 * The thumbnail's URL for a product's `image_url`, or null: only for a file
 * of the uploads directory whose thumbnail the server has seen. A demo SVG
 * under `/demo-*`, an https picture or a file still without one gets null,
 * and the card then loads the picture itself, as before.
 */
export function thumbUrlOf(imageUrl: string | null | undefined): string | null {
  if (!imageUrl || !imageUrl.startsWith(`${POS_UPLOADS_PREFIX}/`)) return null;
  const file = imageUrl.slice(POS_UPLOADS_PREFIX.length + 1);
  if (!file || file.includes('/') || file.endsWith(THUMB_SUFFIX)) return null;
  const thumb = thumbNameOf(file);
  return knownThumbs.has(thumb) ? `${POS_UPLOADS_PREFIX}/${thumb}` : null;
}

/** Whether a file of the uploads directory is a photo a thumbnail is made for (not a thumbnail, not an SVG). */
function isRasterPhoto(filename: string): boolean {
  return (
    !filename.endsWith(THUMB_SUFFIX) &&
    !SIZE_RE.test(filename) &&
    RASTER_EXT.has(path.extname(filename).toLowerCase())
  );
}

/**
 * Make the thumbnail of one uploaded photo: a 264×264 cover crop as WebP,
 * the first frame of a GIF. Returns its file name, or null when it could not
 * be made — a failure here NEVER fails the upload that asked for it; the
 * card simply loads the full picture, and the next boot's backfill tries
 * again.
 */
export async function makeThumb(filename: string): Promise<string | null> {
  if (!isRasterPhoto(filename)) return null;
  const thumb = thumbNameOf(filename);
  try {
    await sharp(path.join(POS_UPLOADS_DIR, filename), { animated: false })
      .rotate()
      .resize(THUMB_SIZE, THUMB_SIZE, { fit: 'cover' })
      .webp({ quality: THUMB_QUALITY })
      .toFile(path.join(POS_UPLOADS_DIR, thumb));
    knownThumbs.add(thumb);
    return thumb;
  } catch (error) {
    logger.warn('Thumbnail not made', { filename, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

/**
 * What a boot pass looks at. Production passes nothing: the whole directory.
 * A test names its own files, because the uploads directory is shared with
 * the test files running beside it — a whole-directory pass there would sweep
 * their half-written files and cut sizes of photos they are about to delete.
 */
export interface UploadsPassOptions {
  only?: (filename: string) => boolean;
}

/**
 * Once at boot: read the uploads directory, remember every thumbnail that is
 * there, and make the ones missing for photos uploaded before F10 (one file
 * at a time — `sharp` has its own thread pool and the volume is small). Safe
 * to run again: a second pass makes nothing.
 */
export async function backfillThumbs(options: UploadsPassOptions = {}): Promise<{ had: number; made: number; failed: number }> {
  await ensureUploadsDir();
  const all = await readdir(POS_UPLOADS_DIR);
  const present = new Set(all);
  const files = options.only ? all.filter(options.only) : all;
  let had = 0;
  for (const f of files) if (f.endsWith(THUMB_SUFFIX)) { knownThumbs.add(f); had += 1; }
  let made = 0;
  let failed = 0;
  for (const f of files) {
    if (!isRasterPhoto(f) || present.has(thumbNameOf(f))) continue;
    if (await makeThumb(f)) made += 1;
    else failed += 1;
  }
  return { had, made, failed };
}

/** Test seam: forget the thumbnails seen so far (the directory itself is left alone). */
export function resetKnownThumbs(): void {
  knownThumbs.clear();
}

export async function saveProductImage(file: MultipartFile): Promise<{ url: string; filename: string }> {
  const mime = file.mimetype;
  if (!ALLOWED_MIME.has(mime)) {
    throw new Error('Дозволені формати: JPEG, PNG, WebP, GIF');
  }

  const ext =
    EXT_BY_MIME[mime] ?? (path.extname(file.filename || '').toLowerCase() || '.jpg');
  const filename = `${randomUUID()}${ext}`;
  const dest = path.join(POS_UPLOADS_DIR, filename);

  await ensureUploadsDir();

  let size = 0;
  const source = file.file;
  source.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size > MAX_BYTES) {
      source.destroy(new Error(TOO_LARGE));
    }
  });

  try {
    await pipeline(source, createWriteStream(dest));

    // `truncated` is set by the multipart layer when it hit its own file-size
    // limit. It is a boolean flag, not an error — throwing it directly left the
    // route reporting "Unknown error" (errorMessage only unwraps Error).
    if (source.truncated) {
      throw new Error(TOO_LARGE);
    }
  } catch (error) {
    // Whatever went wrong, a partial file is already on the volume. Drop it —
    // nothing references it and nothing would ever clean it up.
    await unlink(dest).catch(() => undefined);
    throw error;
  }

  // No GPS position, phone or hour on a photo anyone can open; then the
  // card's thumbnail (F10). Neither ever fails the upload.
  await stripStoredPhoto(filename);
  await makeThumb(filename);
  // The sizes after the answer: a phone's photo takes a second to cut.
  sizesAfterUpload(filename);

  return {
    filename,
    url: `${POS_UPLOADS_PREFIX}/${filename}`,
  };
}

/**
 * What an image buffer really is, read from its first bytes — never from a
 * header someone else sent. `null` for anything that is not one of the four
 * formats the uploads directory serves.
 */
export function sniffImageMime(buffer: Buffer): string | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buffer.length >= 12 && buffer.toString('latin1', 0, 4) === 'RIFF' && buffer.toString('latin1', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  if (buffer.length >= 6 && /^GIF8[79]a$/.test(buffer.toString('latin1', 0, 6))) return 'image/gif';
  return null;
}

/**
 * An image the server fetched itself (a menu import, TechDocs/POS_ONBOARDING.md
 * O2) rather than one a browser uploaded: the same directory, size limit and
 * formats as `saveProductImage`, with the type taken from the bytes.
 */
export async function saveImageBuffer(buffer: Buffer): Promise<{ url: string; filename: string }> {
  if (buffer.length > MAX_BYTES) throw new Error(TOO_LARGE);
  const mime = sniffImageMime(buffer);
  if (!mime || !ALLOWED_MIME.has(mime)) throw new Error('Дозволені формати: JPEG, PNG, WebP, GIF');
  const filename = `${randomUUID()}${EXT_BY_MIME[mime]}`;
  await ensureUploadsDir();
  await writeFile(path.join(POS_UPLOADS_DIR, filename), buffer);
  await stripStoredPhoto(filename);
  await makeThumb(filename);
  sizesAfterUpload(filename);
  return { filename, url: `${POS_UPLOADS_PREFIX}/${filename}` };
}

// ── What a photo says about itself (track ПШ, phase ПШ1-В) ──────────────────

/**
 * A file written before it takes its real name — a stripped photo or a size:
 * a dot name, which `/pos-uploads` never hands out. A pass interrupted
 * mid-write leaves one, which the next boot sweeps.
 */
const TEMP_RE = /^\..+\.(strip|s\d+\.webp)\.tmp$/;
/** How much of a JPEG the boot pass reads to see whether it has anything to take out. */
const HEAD_BYTES = 256 * 1024;

export type StripOutcome = 'clean' | 'stripped' | 'kept' | 'failed';

/**
 * The same picture, as `sharp` draws it (turned by its orientation, at most
 * 512 px): what must not change when metadata leaves a file.
 */
async function samePixels(before: Buffer, after: Buffer): Promise<boolean> {
  const draw = (b: Buffer) =>
    sharp(b, { animated: false })
      .rotate()
      .resize(512, 512, { fit: 'inside', withoutEnlargement: true })
      .raw()
      .toBuffer({ resolveWithObject: true });
  const [a, b] = await Promise.all([draw(before), draw(after)]);
  return (
    a.info.width === b.info.width &&
    a.info.height === b.info.height &&
    a.info.channels === b.info.channels &&
    a.data.equals(b.data)
  );
}

/**
 * Take the metadata out of one stored photo, in place: the stripped bytes go
 * to a temporary file and replace the photo only when its pixels are the same.
 * `clean` — nothing to take out; `kept` — a structure not read with certainty
 * (left as it is); `failed` — the check or the write failed (left as it is).
 * Never throws.
 */
export async function stripStoredPhoto(filename: string): Promise<StripOutcome> {
  const file = path.join(POS_UPLOADS_DIR, filename);
  const tmp = path.join(POS_UPLOADS_DIR, `.${filename}.strip.tmp`);
  try {
    const before = await readFile(file);
    const result = stripImageMetadata(before);
    if (!result) return 'kept';
    if (!result.changed) return 'clean';
    if (!(await samePixels(before, result.buffer))) {
      logger.warn('Photo metadata not stripped: the pixels would change', { filename });
      return 'failed';
    }
    await writeFile(tmp, result.buffer);
    await rename(tmp, file);
    return 'stripped';
  } catch (error) {
    await unlink(tmp).catch(() => undefined);
    logger.warn('Photo metadata not stripped', { filename, error: error instanceof Error ? error.message : String(error) });
    return 'failed';
  }
}

/** The first bytes of a file (all of it when it is shorter). */
async function readHead(file: string, bytes: number): Promise<Buffer> {
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * Once at boot, before the thumbnails: every photo on the volume loses its
 * metadata, one file at a time. A JPEG is judged by its first 256 KB, so a
 * second boot reads heads only; temporary files an interrupted pass left are
 * removed. Safe to run again: a second pass strips nothing.
 */
export async function stripUploadsMetadata(
  options: UploadsPassOptions = {}
): Promise<{ checked: number; stripped: number; kept: number; failed: number }> {
  await ensureUploadsDir();
  const files = await readdir(POS_UPLOADS_DIR, { withFileTypes: true });
  const out = { checked: 0, stripped: 0, kept: 0, failed: 0 };
  for (const entry of files) {
    if (!entry.isFile()) continue;
    if (options.only && !options.only(entry.name)) continue;
    const name = entry.name;
    if (TEMP_RE.test(name)) {
      await unlink(path.join(POS_UPLOADS_DIR, name)).catch(() => undefined);
      continue;
    }
    if (!isRasterPhoto(name)) continue;
    out.checked += 1;
    try {
      const head = await readHead(path.join(POS_UPLOADS_DIR, name), HEAD_BYTES);
      if (jpegHeadNeedsStrip(head) === false) continue;
    } catch {
      out.failed += 1;
      continue;
    }
    const outcome = await stripStoredPhoto(name);
    if (outcome === 'stripped') out.stripped += 1;
    else if (outcome === 'kept') out.kept += 1;
    else if (outcome === 'failed') out.failed += 1;
  }
  return out;
}

// ── Sizes (track ПШ, phase ПШ1-В) ────────────────────────────────────────────

/** The boxes a photo's long side is fitted into: a card on a 3× phone, a product photo, a large screen. */
export const IMAGE_SIZES = [480, 960, 1600] as const;
const LARGEST_BOX = IMAGE_SIZES[IMAGE_SIZES.length - 1];
const SIZE_QUALITY = 80;
const SIZE_RE = /\.s\d+\.webp$/;
/** Below this much free space on the volume no size is cut — checked before every photo, at upload and at boot. */
const MIN_FREE_BYTES = 500 * 1024 * 1024;
/** A breath between two photos of the boot pass, so requests are not kept waiting. */
const PASS_PAUSE_MS = 50;
/** An upload whose sizes could not be cut (or found no room) is tried again after these; then the next boot does it. */
const RETRY_DELAYS_MS: readonly number[] = [60_000, 5 * 60_000];
/** How often «no room» is said in the log while it lasts. */
const NO_ROOM_LOG_MS = 10 * 60_000;

// One photo at a time is the queue's doing. The threads libvips gives one
// picture are left as they are: `sharp.concurrency` is process-wide, so
// lowering it would also slow what a request waits for — an upload's own
// thumbnail and metadata check, the guest menu's link picture.

interface ImageInfo {
  /** The photo as it is shown: after its orientation is applied. */
  width: number;
  height: number;
  /** The sizes on disk, by box, with the width each came out at. */
  sizes: Array<{ box: number; width: number }>;
}

/** What the server knows of each photo of the volume, by file name. */
const knownImages = new Map<string, ImageInfo>();

/** `<uuid>.jpg` → `<uuid>.s960.webp`. */
export function sizeNameOf(filename: string, box: number): string {
  const ext = path.extname(filename);
  return `${ext ? filename.slice(0, -ext.length) : filename}.s${box}.webp`;
}

export interface ImageSet {
  /** The photo itself. */
  url: string;
  /** Its width and height as shown (orientation applied). */
  width: number;
  height: number;
  /**
   * The pictures a page may choose from, narrowest first, with their widths —
   * never empty, and the widest always shows the whole photo: the 1600 size,
   * or the photo itself when it is no larger than that (a 4032 px original
   * never is) or when a size it needs is missing (no room on the volume, a
   * size that could not be read).
   */
  sizes: Array<{ url: string; width: number }>;
}

/** The boxes a photo needs: those its long side is larger than. */
function boxesFor(width: number, height: number): number[] {
  return IMAGE_SIZES.filter((box) => Math.max(width, height) > box);
}

/** Whether every size a photo needs is on disk. */
function hasEverySize(info: ImageInfo): boolean {
  return boxesFor(info.width, info.height).every((box) => info.sizes.some((s) => s.box === box));
}

/**
 * Everything a page needs to draw a photo of the volume at the size it
 * shows it, or null — a demo SVG, an https picture, a file the server has
 * not read yet (the page then loads `image_url`, as before).
 */
export function imageSetOf(imageUrl: string | null | undefined): ImageSet | null {
  if (!imageUrl || !imageUrl.startsWith(`${POS_UPLOADS_PREFIX}/`)) return null;
  const file = imageUrl.slice(POS_UPLOADS_PREFIX.length + 1);
  if (!file || file.includes('/')) return null;
  const info = knownImages.get(file);
  if (!info) return null;
  const sizes = info.sizes.map((s) => ({ url: `${POS_UPLOADS_PREFIX}/${sizeNameOf(file, s.box)}`, width: s.width }));
  if (Math.max(info.width, info.height) <= LARGEST_BOX || !hasEverySize(info)) {
    sizes.push({ url: imageUrl, width: info.width });
  }
  sizes.sort((a, b) => a.width - b.width);
  return { url: imageUrl, width: info.width, height: info.height, sizes };
}

/** The photo's width and height as shown, read from its header. */
async function shownSize(file: string): Promise<{ width: number; height: number } | null> {
  const meta = await sharp(file, { animated: false }).metadata();
  if (meta.autoOrient?.width && meta.autoOrient?.height) return { width: meta.autoOrient.width, height: meta.autoOrient.height };
  if (!meta.width || !meta.height) return null;
  return (meta.orientation ?? 1) >= 5 ? { width: meta.height, height: meta.width } : { width: meta.width, height: meta.height };
}

/** What the sizes on disk say about a photo: the ones there, with their widths read from their headers. */
async function sizesOnDisk(filename: string, shown: { width: number; height: number }): Promise<ImageInfo> {
  const sizes: ImageInfo['sizes'] = [];
  for (const box of boxesFor(shown.width, shown.height)) {
    const meta = await sharp(path.join(POS_UPLOADS_DIR, sizeNameOf(filename, box)))
      .metadata()
      .catch(() => null);
    if (meta?.width) sizes.push({ box, width: meta.width });
  }
  return { ...shown, sizes };
}

/** Test seam: the free space below which no size is cut (null — back to 500 MB). */
let minFreeBytes = MIN_FREE_BYTES;
export function setMinFreeBytesForTests(bytes: number | null): void {
  minFreeBytes = bytes ?? MIN_FREE_BYTES;
}

let noRoomSaidAt = 0;

/** Whether the volume has room for more sizes; says so in the log, at most every ten minutes, when it has not. */
async function roomForSizes(): Promise<boolean> {
  const space = await statfs(POS_UPLOADS_DIR).catch(() => null);
  if (!space) return true;
  const free = space.bavail * space.bsize;
  if (free >= minFreeBytes) return true;
  if (Date.now() - noRoomSaidAt >= NO_ROOM_LOG_MS) {
    noRoomSaidAt = Date.now();
    logger.warn('Photo sizes: less than 500 MB free on the volume, none cut', { free_mb: Math.floor(free / 1024 / 1024) });
  }
  return false;
}

/**
 * What became of one photo's sizes: `made`; `no-room` — the volume is short
 * of space (the photo is known with the sizes it has, itself the widest
 * choice); `failed` — logged; `gone` — the photo is no longer there.
 */
export type SizesOutcome = 'made' | 'no-room' | 'failed' | 'gone';

/**
 * Make the sizes of one photo the volume holds and remember them. The photo
 * is decoded once (turned by its orientation, at the largest box it needs)
 * and each size is cut from that; each file is written under a dot name and
 * then renamed, so a half-written size is never served, and a failure takes
 * its temporary file away. Never throws.
 */
async function makeSizes(filename: string): Promise<SizesOutcome> {
  const src = path.join(POS_UPLOADS_DIR, filename);
  let tmp: string | null = null;
  try {
    const shown = await shownSize(src);
    if (!shown) {
      logger.warn('Photo sizes not made: the photo says no width or height', { filename });
      return 'failed';
    }
    if (!(await roomForSizes())) {
      knownImages.set(filename, await sizesOnDisk(filename, shown));
      return 'no-room';
    }
    const boxes = boxesFor(shown.width, shown.height);
    const sizes: ImageInfo['sizes'] = [];
    if (boxes.length > 0) {
      const largest = boxes[boxes.length - 1];
      const base = await sharp(src, { animated: false })
        .rotate()
        .resize(largest, largest, { fit: 'inside', withoutEnlargement: true })
        .raw()
        .toBuffer({ resolveWithObject: true });
      const raw = { raw: { width: base.info.width, height: base.info.height, channels: base.info.channels } };
      for (const box of boxes) {
        const name = sizeNameOf(filename, box);
        tmp = path.join(POS_UPLOADS_DIR, `.${name}.tmp`);
        const out = await sharp(base.data, raw)
          .resize(box, box, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: SIZE_QUALITY })
          .toFile(tmp);
        await rename(tmp, path.join(POS_UPLOADS_DIR, name));
        tmp = null;
        sizes.push({ box, width: out.width });
      }
    }
    knownImages.set(filename, { ...shown, sizes });
    return 'made';
  } catch (error) {
    if (tmp) await unlink(tmp).catch(() => undefined);
    if (!(await access(src).then(() => true, () => false))) return 'gone';
    logger.warn('Photo sizes not made', { filename, error: error instanceof Error ? error.message : String(error) });
    return 'failed';
  }
}

/** One photo at a time, uploads, their retries and the boot pass alike. */
let sizeQueue: Promise<unknown> = Promise.resolve();
/** Retries waiting for their time — `whenSizesIdle` waits for them too. */
const pendingRetries = new Set<Promise<unknown>>();
let retryDelays = RETRY_DELAYS_MS;

/** Test seam: how long an upload's retries wait (null — back to one and five minutes). */
export function setSizeRetryDelaysForTests(delays: number[] | null): void {
  retryDelays = delays ?? RETRY_DELAYS_MS;
}

function enqueue(filename: string, attempt: number | null): Promise<SizesOutcome> {
  if (!isRasterPhoto(filename)) return Promise.resolve('failed');
  const job = sizeQueue.then(async () => {
    const outcome = await makeSizes(filename);
    if (attempt !== null && (outcome === 'failed' || outcome === 'no-room') && attempt < retryDelays.length) {
      retryLater(filename, attempt);
    }
    return outcome;
  });
  sizeQueue = job.catch(() => undefined);
  return job;
}

function retryLater(filename: string, attempt: number): void {
  const wait = new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, retryDelays[attempt]);
    timer.unref?.();
  });
  const retry = wait.then(() => enqueue(filename, attempt + 1));
  pendingRetries.add(retry);
  void retry.finally(() => pendingRetries.delete(retry));
}

/**
 * Make a photo's sizes after whatever is already being made; resolves with
 * what became of them. With `retry` (an upload), a failure or a full volume
 * is tried again after a minute and after five; the boot pass leaves it to the
 * next boot.
 */
export function queueSizes(filename: string, options: { retry?: boolean } = {}): Promise<SizesOutcome> {
  return enqueue(filename, options.retry ? 0 : null);
}

/** Resolves once every size asked for so far is made, retries included (tests; a graceful stop could wait on it too). */
export async function whenSizesIdle(): Promise<void> {
  for (;;) {
    const queue = sizeQueue;
    await queue;
    if (pendingRetries.size > 0) {
      await Promise.all(pendingRetries);
      continue;
    }
    if (queue === sizeQueue) return;
  }
}

/**
 * Whether an upload cuts its sizes: always, except under vitest unless a test
 * asks (`setUploadSizesForTests`) — the test files that upload a photo share
 * one directory and would leave its sizes behind, cut after they cleaned up.
 */
let sizesOnUpload = !process.env.VITEST;
export function setUploadSizesForTests(on: boolean): void {
  sizesOnUpload = on;
}

function sizesAfterUpload(filename: string): void {
  if (sizesOnUpload) void queueSizes(filename, { retry: true });
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Once at boot, after the thumbnails: read every photo's size and the sizes it
 * has, and make the ones missing — one photo at a time, with a breath between
 * two. A photo that finds no room on the volume is known with the sizes it
 * has (`skipped`), itself the widest choice. Safe to run again: a second pass
 * makes nothing.
 */
export async function backfillSizes(
  options: UploadsPassOptions = {}
): Promise<{ had: number; made: number; failed: number; skipped: number }> {
  await ensureUploadsDir();
  const all = await readdir(POS_UPLOADS_DIR);
  const present = new Set(all);
  const files = options.only ? all.filter(options.only) : all;
  const out = { had: 0, made: 0, failed: 0, skipped: 0 };
  for (const f of files) {
    if (!isRasterPhoto(f)) continue;
    let shown: { width: number; height: number } | null;
    try {
      shown = await shownSize(path.join(POS_UPLOADS_DIR, f));
    } catch {
      shown = null;
    }
    if (!shown) {
      out.failed += 1;
      continue;
    }
    if (boxesFor(shown.width, shown.height).every((box) => present.has(sizeNameOf(f, box)))) {
      knownImages.set(f, await sizesOnDisk(f, shown));
      out.had += 1;
      continue;
    }
    const outcome = await queueSizes(f);
    if (outcome === 'made') {
      out.made += 1;
      await pause(PASS_PAUSE_MS);
    } else if (outcome === 'no-room') out.skipped += 1;
    else out.failed += 1;
  }
  return out;
}

/** Test seam: forget what is known of the photos (the directory itself is left alone). */
export function resetKnownImages(): void {
  knownImages.clear();
}
