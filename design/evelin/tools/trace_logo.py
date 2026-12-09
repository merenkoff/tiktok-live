#!/usr/bin/env python3
# The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
# Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
# Commercial use requires a separate agreement: mer.sergei@gmail.com
"""Evelin Kids brand kit (track ПШ, phase ПШ2 — TechDocs/POS_ONLINE_STORE_PREMIUM.md §14).

One repeatable run turns the only original, `design/evelin/source/logo-original.jpg`
(a 1800×1800 JPEG, decision ПШ-Д26), into everything in `design/evelin/brand/`:

  1. the lettering is traced: the picture is cut into its parts (connected blots of
     ink), each part gets the colour family it is drawn in — plum «Evelin», navy
     «kids» and the text on the circle — its crop is enlarged 4× (Lanczos), its ink
     is measured along the white→colour line, thresholded and traced by `potrace`;
  2. the watercolour garments are NOT traced: they are cut out of the original,
     white going to alpha by its distance to white with a soft edge, enclosed white
     (collars, the bow, the skirt) kept opaque, and the fringe un-mixed from white;
  3. the logos are assembled (wordmark, round logo with the garments as a picture,
     the «E» monogram), favicons and the Open Graph frame are rendered from them;
  4. the palette is measured with k-means on each part and written as
     `tokens.css` + `palette.md` with the WCAG contrast of every text/background pair;
  5. `qa/` gets the overlay of the traced lettering over the original, to be read
     at 400 %.

Tools stay on the machine, never in the repository:

    brew install potrace librsvg            # potrace, rsvg-convert
    python3 -m venv ~/.venvs/evelin-brand
    ~/.venvs/evelin-brand/bin/pip install pillow numpy scipy
    ~/.venvs/evelin-brand/bin/python design/evelin/tools/trace_logo.py

The run is deterministic (fixed k-means seed); running it again rewrites the same files.
"""

from __future__ import annotations

import argparse
import base64
import colorsys
import io
import re
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from scipy.optimize import minimize

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent                      # design/evelin
SRC = ROOT / 'source' / 'logo-original.jpg'
OUT = ROOT / 'brand'

SCALE = 4             # enlargement before tracing
INK_DIST = 40.0       # distance from white that counts as ink when cutting the picture into parts
MIN_PART = 200        # smaller blots are JPEG noise; their pixels still join the nearest part's zone
ZONE_PX = 8           # how far (original px) around a part its anti-aliased edge may reach
GARMENT_AREA = 100_000
SMOOTH = 1.6          # Gaussian radius at 4× before the threshold: irons out JPEG blocks, keeps hairlines
THRESHOLD = 0.5       # half-way between white and the stroke colour
POTRACE = ['-s', '--flat', '-u', '10', '-t', '60', '-a', '1.1', '-O', '0.25']
SEED = 7

# Garment cut-out: the soft rim is RIM_PX wide; coverage below RIM_FLOOR is background noise.
RIM_PX, RIM_IN, RIM_FLOOR = 2.5, 1.5, 0.08
STRONG = 90.0         # distance from white of a stroke pixel (outline, hook) a rim pixel is matted against

WHITE = np.array([255.0, 255.0, 255.0])


# ── small helpers ─────────────────────────────────────────────────────────────

def hex_of(rgb) -> str:
    r, g, b = (int(round(float(c))) for c in rgb)
    return f'#{r:02X}{g:02X}{b:02X}'


def rgb_of(hx: str) -> np.ndarray:
    hx = hx.lstrip('#')
    return np.array([int(hx[i:i + 2], 16) for i in (0, 2, 4)], dtype=float)


def mix(a, b, t: float) -> np.ndarray:
    """t of b into a."""
    return np.asarray(a, float) * (1 - t) + np.asarray(b, float) * t


def luminance(rgb) -> float:
    def ch(c):
        c = c / 255.0
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = (ch(float(c)) for c in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a, b) -> float:
    la, lb = luminance(a), luminance(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)


def hls(rgb):
    return colorsys.rgb_to_hls(*(float(c) / 255 for c in rgb))


def from_hls(h, l, s) -> np.ndarray:
    return np.array(colorsys.hls_to_rgb(h, l, s)) * 255


def run(cmd: list[str]) -> None:
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL)


def need_tools() -> None:
    missing = [t for t in ('potrace', 'rsvg-convert') if shutil.which(t) is None]
    if missing:
        sys.exit(f'missing: {", ".join(missing)} — brew install potrace librsvg')


def kmeans(pts: np.ndarray, k: int, iters: int = 40, seed: int = SEED):
    """Plain k-means with k-means++ seeding; returns centres sorted by size and their shares."""
    rng = np.random.default_rng(seed)
    if len(pts) > 60_000:
        pts = pts[rng.choice(len(pts), 60_000, replace=False)]
    centres = [pts[rng.integers(len(pts))]]
    for _ in range(1, k):
        d2 = ((pts[:, None, :] - np.array(centres)[None]) ** 2).sum(2).min(1)
        centres.append(pts[rng.choice(len(pts), p=d2 / d2.sum())])
    c = np.array(centres, float)
    for _ in range(iters):
        lab = ((pts[:, None, :] - c[None]) ** 2).sum(2).argmin(1)
        new = np.array([pts[lab == j].mean(0) if (lab == j).any() else c[j] for j in range(k)])
        if np.allclose(new, c, atol=0.05):
            c = new
            break
        c = new
    lab = ((pts[:, None, :] - c[None]) ** 2).sum(2).argmin(1)
    counts = np.bincount(lab, minlength=k)
    order = np.argsort(-counts)
    return c[order], counts[order] / counts.sum()


# ── 1. cutting the picture into parts ─────────────────────────────────────────

@dataclass
class Part:
    name: str           # E, velin, kids, ring, dress, romper
    family: str         # plum, navy, garment
    labels: list[int] = field(default_factory=list)
    code: int = 0


def load():
    rgb = np.asarray(Image.open(SRC).convert('RGB')).astype(np.float32)
    dist = np.sqrt(((WHITE - rgb) ** 2).sum(2))
    return rgb, dist


def segment(rgb, dist):
    ink = dist > INK_DIST
    lab, n = ndi.label(ink, structure=np.ones((3, 3)))
    objs = ndi.find_objects(lab)
    areas = ndi.sum(np.ones(lab.shape), lab, np.arange(1, n + 1))
    parts = {name: Part(name, fam) for name, fam in (
        ('E', 'plum'), ('velin', 'plum'), ('kids', 'navy'), ('ring', 'navy'),
        ('dress', 'garment'), ('romper', 'garment'))}
    plum_big = []
    width = rgb.shape[1]
    for i in range(1, n + 1):
        area = areas[i - 1]
        if area < MIN_PART:
            continue
        sl = objs[i - 1]
        cx = (sl[1].start + sl[1].stop) / 2
        if area > GARMENT_AREA:
            parts['dress' if cx < width / 2 else 'romper'].labels.append(i)
            continue
        m = lab[sl] == i
        px, d = rgb[sl][m], dist[sl][m]
        core = px[d >= np.percentile(d, 70)].mean(0)
        if core[0] > core[2]:                      # red over blue: the plum «Evelin»
            plum_big.append((sl[1].start, i, area))
        elif sl[0].stop < rgb.shape[0] * 0.47:    # navy above the garments: «kids»
            parts['kids'].labels.append(i)
        else:                                      # navy below: the text on the circle
            parts['ring'].labels.append(i)
    # «E» is the leftmost large plum blot; the rest of the plum is «velin» and its i-dot.
    big = [p for p in plum_big if p[2] > 10_000]
    e_label = min(big)[1]
    for _, i, _ in plum_big:
        parts['E' if i == e_label else 'velin'].labels.append(i)

    # Zones: every pixel within ZONE_PX of a part belongs to the nearest part, so the
    # anti-aliased rim and faint hairline bits go with their stroke, never with a neighbour.
    seeds = np.zeros(lab.shape, np.int16)
    for code, part in enumerate(parts.values(), 1):
        part.code = code
        for i in part.labels:
            seeds[lab == i] = code
    d, (iy, ix) = ndi.distance_transform_edt(seeds == 0, return_indices=True)
    zone = seeds[iy, ix]
    zone[d > ZONE_PX] = 0
    return parts, zone, lab


# ── 2. palette ────────────────────────────────────────────────────────────────

def measure_palette(rgb, dist, parts, lab):
    def pixels(names, solid=True):
        mask = np.zeros(lab.shape, bool)
        for n in names:
            for i in parts[n].labels:
                mask |= lab == i
        px, d = rgb[mask], dist[mask]
        if solid:   # the inside of the strokes, not their anti-aliased rim
            px = px[d >= np.percentile(d, 60)]
        return px

    found = {}
    report = {}
    for name, names in (('plum', ['E', 'velin']), ('navy', ['kids', 'ring'])):
        c, share = kmeans(pixels(names), 2)
        found[name] = c[0]
        report[name] = list(zip(map(hex_of, c), share))

    def pick(names, k, keep):
        c, share = kmeans(pixels(names, solid=False), k)
        rows = list(zip(c, share))
        report_rows = [(hex_of(cc), s) for cc, s in rows]
        good = [(cc, s) for cc, s in rows if keep(*hls(cc))]
        return max(good, key=lambda r: r[1])[0], report_rows

    # blush: the pink of the dress's bodice — light, reddish
    found['blush'], report['blush'] = pick(
        ['dress'], 7, lambda h, l, s: (h < 0.06 or h > 0.9) and 0.55 < l < 0.9 and s > 0.25)
    # sky: the romper's blue — light-to-mid, blue
    found['sky'], report['sky'] = pick(
        ['romper'], 7, lambda h, l, s: 0.52 < h < 0.62 and 0.5 < l < 0.85 and s > 0.35)
    # wood: the hangers — orange-brown pixels of both garments
    mask = np.zeros(lab.shape, bool)
    for n in ('dress', 'romper'):
        for i in parts[n].labels:
            mask |= lab == i
    px = rgb[mask]
    h, l, s = np.vectorize(lambda r, g, b: colorsys.rgb_to_hls(r / 255, g / 255, b / 255))(
        px[:, 0], px[:, 1], px[:, 2])
    woody = (h > 0.04) & (h < 0.12) & (s > 0.35) & (l > 0.25) & (l < 0.7)
    c, share = kmeans(px[woody], 3)
    found['wood'] = c[0]
    report['wood'] = list(zip(map(hex_of, c), share))
    return found, report


def build_palette(found):
    """Brand colours as measured, neutrals derived from them (see palette.md)."""
    plum, navy, wood = found['plum'], found['navy'], found['wood']
    cream = mix(WHITE, wood, 0.07)
    paper = mix(WHITE, wood, 0.012)
    hue = hls(mix(navy, plum, 0.3))[0]
    ink = from_hls(hue, 0.15, 0.38)
    blush_soft, sky_soft = mix(paper, found['blush'], 0.28), mix(paper, found['sky'], 0.22)
    # muted: the same hue, as light as it can be while staying AA (4.5) on every light ground
    muted = None
    for l in np.arange(0.62, 0.2, -0.005):
        cand = from_hls(hue, l, 0.14)
        if min(contrast(cand, g) for g in (cream, paper, blush_soft, sky_soft)) >= 4.6:
            muted = cand
            break
    pal = {
        'plum': found['plum'], 'navy': navy, 'blush': found['blush'], 'sky': found['sky'],
        'wood': wood, 'cream': cream, 'paper': paper, 'ink': ink, 'muted': muted,
        'blush-soft': blush_soft,
        'sky-soft': sky_soft,
    }
    return {k: rgb_of(hex_of(v)) for k, v in pal.items()}   # round once, use the hex everywhere


# ── 3. tracing ────────────────────────────────────────────────────────────────

@dataclass
class Traced:
    d: str
    matrix: tuple
    bbox: tuple          # x0, y0, x1, y1 in original pixels
    bitmap: np.ndarray   # thresholded 4× bitmap of the crop
    origin: tuple        # crop origin in original pixels


def trace_part(img: Image.Image, zone, part: Part, colour, tmp: Path) -> Traced:
    ys, xs = np.nonzero(zone == part.code)
    pad = 4
    x0, y0 = max(xs.min() - pad, 0), max(ys.min() - pad, 0)
    x1, y1 = min(xs.max() + pad + 1, zone.shape[1]), min(ys.max() + pad + 1, zone.shape[0])
    w, h = x1 - x0, y1 - y0
    big = img.crop((x0, y0, x1, y1)).resize((w * SCALE, h * SCALE), Image.LANCZOS)
    rgb = np.asarray(big).astype(np.float32)
    mask = np.asarray(Image.fromarray((zone[y0:y1, x0:x1] == part.code).astype(np.uint8) * 255)
                      .resize((w * SCALE, h * SCALE), Image.NEAREST)) > 0
    axis = WHITE - colour
    ink = ((WHITE - rgb) @ axis) / (axis @ axis)
    ink = np.clip(ink, 0, 1.2) * mask
    if SMOOTH:
        ink = ndi.gaussian_filter(ink, SMOOTH)
    bitmap = ink >= THRESHOLD
    pbm, svg = tmp / f'{part.name}.pbm', tmp / f'{part.name}.svg'
    Image.fromarray(~bitmap).convert('1').save(pbm)  # potrace traces black
    run(['potrace', *POTRACE, '-o', str(svg), str(pbm)])
    text = svg.read_text()
    vb = [float(v) for v in re.search(r'viewBox="([^"]+)"', text).group(1).split()]
    tr = re.search(r'translate\(([-\d.]+),([-\d.]+)\)\s*scale\(([-\d.]+),([-\d.]+)\)', text)
    tx, ty, sx, sy = (float(v) for v in tr.groups())
    d = ' '.join(re.search(r'<path d="([^"]+)"', text, re.S).group(1).split())
    k = bitmap.shape[1] / vb[2]           # potrace units → 4× pixels
    a, dd = k * sx / SCALE, k * sy / SCALE
    e, f = x0 + k * tx / SCALE, y0 + k * ty / SCALE
    by, bx = np.nonzero(bitmap)
    bbox = (x0 + bx.min() / SCALE, y0 + by.min() / SCALE,
            x0 + (bx.max() + 1) / SCALE, y0 + (by.max() + 1) / SCALE)
    return Traced(d, (a, 0, 0, dd, e, f), bbox, bitmap, (x0, y0))


def path_el(t: Traced, fill: str, extra: str = '') -> str:
    m = ' '.join(f'{v:.6g}' for v in t.matrix)
    return f'<path fill="{fill}" transform="matrix({m})"{extra} d="{t.d}"/>'


def union(*boxes):
    return (min(b[0] for b in boxes), min(b[1] for b in boxes),
            max(b[2] for b in boxes), max(b[3] for b in boxes))


def svg_doc(box, body: str, pad: float, label: str = 'Evelin Kids', square: bool = False) -> str:
    x0, y0, x1, y1 = box
    w, h = x1 - x0, y1 - y0
    if square:
        side = max(w, h)
        x0, y0 = x0 - (side - w) / 2, y0 - (side - h) / 2
        w = h = side
    x0, y0, w, h = x0 - pad, y0 - pad, w + 2 * pad, h + 2 * pad
    vb = f'{x0:.1f} {y0:.1f} {w:.1f} {h:.1f}'
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" width="{w:.0f}" height="{h:.0f}" '
            f'role="img" aria-label="{label}"><title>{label}</title>{body}</svg>\n')


# ── 4. garments ───────────────────────────────────────────────────────────────

def cut_garments(rgb, dist, parts, lab):
    """RGBA cut-outs of the watercolour: the garment opaque, enclosed white kept, a soft rim.

    Inside the garment (its ink with the holes filled) alpha is 1, so the white collar
    stripes, the bow and the skirt stay white on any ground. Across its outer edge a thin
    band (RIM_IN inside, RIM_PX outside) is matted: each rim pixel against the colour of
    the nearest stroke pixel F — coverage = |px − white| / |F − white| — and painted in F,
    so the edge neither glows white on a dark ground nor carries JPEG specks from further out.
    """
    alphas, colours = {}, {}
    for name in ('dress', 'romper'):
        solid = np.isin(lab, parts[name].labels)
        # close hairline gaps in the outline first, or white inside the skirt would leak out
        filled = ndi.binary_fill_holes(ndi.binary_closing(solid, structure=np.ones((3, 3)), iterations=2))
        strong = solid & (dist > STRONG)                   # the strokes themselves, not their blend with white
        _, (iy, ix) = ndi.distance_transform_edt(~strong, return_indices=True)
        fg = rgb[iy, ix]                                   # nearest stroke colour
        cover = np.clip(dist / np.maximum(dist[iy, ix], 1.0), 0, 1)
        cover = np.clip((cover - RIM_FLOOR) / (1 - RIM_FLOOR), 0, 1)
        outside = ndi.distance_transform_edt(~filled)       # 0 inside
        inside = ndi.distance_transform_edt(filled)         # 0 outside
        # the rim: a thin band either side of the garment's outer edge, matted against its stroke
        rim = ((~filled) & (outside <= RIM_PX)) | (filled & (inside <= RIM_IN))
        alpha = np.where(rim, cover, filled.astype(float))
        colour = np.where(rim[..., None], fg, rgb)
        alphas[name], colours[name] = alpha, colour

    def rgba_of(alpha, colour):
        rgba = np.dstack([np.clip(colour, 0, 255), alpha * 255]).round().astype(np.uint8)
        ys, xs = np.nonzero(alpha > 0)
        box = (int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1)
        return Image.fromarray(rgba, 'RGBA').crop(box), box

    images = {name: rgba_of(alphas[name], colours[name]) for name in alphas}
    # both garments together, for the round logo (each pixel from the garment that covers it more)
    dress_wins = (alphas['dress'] >= alphas['romper'])[..., None]
    images['garments'] = rgba_of(np.maximum(alphas['dress'], alphas['romper']),
                                 np.where(dress_wins, colours['dress'], colours['romper']))
    return images


def webp_bytes(im: Image.Image, quality=88) -> bytes:
    buf = io.BytesIO()
    im.save(buf, 'WEBP', quality=quality, method=6, alpha_quality=95)
    return buf.getvalue()


# ── 5. monogram geometry ──────────────────────────────────────────────────────

def enclosing_circle(points: np.ndarray):
    """Smallest circle around the points (numerically, over the hull's extremes)."""
    def worst(c):
        return np.sqrt(((points - c) ** 2).sum(1)).max()
    c0 = (points.min(0) + points.max(0)) / 2
    res = minimize(worst, c0, method='Nelder-Mead', options={'xatol': 0.05, 'fatol': 0.05})
    return res.x, worst(res.x)


def ink_points(t: Traced) -> np.ndarray:
    edge = t.bitmap & ~ndi.binary_erosion(t.bitmap)
    ys, xs = np.nonzero(edge)
    step = max(1, len(xs) // 6000)
    return np.c_[t.origin[0] + xs[::step] / SCALE, t.origin[1] + ys[::step] / SCALE]


# ── main ──────────────────────────────────────────────────────────────────────

def render(svg: Path, png: Path, w: int, h: int | None = None) -> None:
    cmd = ['rsvg-convert', '-w', str(w)] + (['-h', str(h)] if h else []) + [str(svg), '-o', str(png)]
    run(cmd)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--out', type=Path, default=OUT)
    ap.add_argument('--keep-tmp', action='store_true')
    args = ap.parse_args()
    need_tools()
    out: Path = args.out
    (out / 'qa').mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.mkdtemp(prefix='evelin-'))

    img = Image.open(SRC).convert('RGB')
    rgb, dist = load()
    parts, zone, lab = segment(rgb, dist)
    for p in parts.values():
        print(f'part {p.name:7s} {p.family:7s} blots={len(p.labels)}')

    found, report = measure_palette(rgb, dist, parts, lab)
    pal = build_palette(found)
    hx = {k: hex_of(v) for k, v in pal.items()}

    traced = {name: trace_part(img, zone, parts[name], found[parts[name].family], tmp)
              for name in ('E', 'velin', 'kids', 'ring')}

    # Wordmark: «Evelin» + «kids», three colour schemes.
    word_box = union(traced['E'].bbox, traced['velin'].bbox, traced['kids'].bbox)
    schemes = {
        'evelin-wordmark.svg': (hx['plum'], hx['navy']),
        'evelin-wordmark-on-dark.svg': (hex_of(mix(pal['blush'], WHITE, 0.35)),
                                        hex_of(mix(pal['sky'], WHITE, 0.3))),
        'evelin-wordmark-mono.svg': ('currentColor', 'currentColor'),
    }
    for fname, (c1, c2) in schemes.items():
        body = (path_el(traced['E'], c1) + path_el(traced['velin'], c1) + path_el(traced['kids'], c2))
        (out / fname).write_text(svg_doc(word_box, body, pad=6))

    # Garments: cut-outs and the picture inside the round logo.
    garments = cut_garments(rgb, dist, parts, lab)
    for name in ('dress', 'romper'):
        im, _ = garments[name]
        im.save(out / f'{name}.png', optimize=True)
        (out / f'{name}.webp').write_bytes(webp_bytes(im))
    g_im, g_box = garments['garments']
    g_data = base64.b64encode(webp_bytes(g_im, quality=86)).decode()
    g_el = (f'<image x="{g_box[0]}" y="{g_box[1]}" width="{g_box[2] - g_box[0]}" '
            f'height="{g_box[3] - g_box[1]}" href="data:image/webp;base64,{g_data}"/>')

    # Round logo: the lettering as vectors, the garments as a picture.
    round_box = union(word_box, traced['ring'].bbox, (g_box[0], g_box[1], g_box[2], g_box[3]))
    body = (g_el + path_el(traced['E'], hx['plum']) + path_el(traced['velin'], hx['plum'])
            + path_el(traced['kids'], hx['navy']) + path_el(traced['ring'], hx['navy']))
    round_svg = svg_doc(round_box, body, pad=24, square=True)
    (out / 'evelin-round.svg').write_text(round_svg)

    # Monogram: the «E» on a cream disc, fitted by its smallest enclosing circle.
    c, r = enclosing_circle(ink_points(traced['E']))
    def monogram(size: float, ground: str, disc: bool, fill: float, ink: str = hx['plum'],
                 bold: float = 0.0) -> str:
        """`fill` — the E's enclosing circle over the disc's radius (> 1 lets the swash run off
        the disc, clipped); `bold` — extra stroke around the E, in px of the 512 frame, for the
        small sizes where the hairlines vanish."""
        s = (size / 2) * fill / r
        tx, ty = size / 2 - s * c[0], size / 2 - s * c[1]
        extra = ''
        if bold:
            local = bold / (s * abs(traced['E'].matrix[0]))     # the path's own units
            extra = f' stroke="{ink}" stroke-width="{local:.4g}" stroke-linejoin="round"'
        clip_def, clip_use = '', ''
        if fill > 1:
            shape = (f'<circle cx="{size / 2}" cy="{size / 2}" r="{size / 2}"/>' if disc
                     else f'<rect width="{size}" height="{size}"/>')
            clip_def, clip_use = f'<defs><clipPath id="m">{shape}</clipPath></defs>', ' clip-path="url(#m)"'
        g = (f'<g{clip_use}><g transform="matrix({s:.6g} 0 0 {s:.6g} {tx:.6g} {ty:.6g})">'
             f'{path_el(traced["E"], ink, extra)}</g></g>')
        back = (f'<circle cx="{size / 2}" cy="{size / 2}" r="{size / 2}" fill="{ground}"/>' if disc
                else f'<rect width="{size}" height="{size}" fill="{ground}"/>')
        return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" width="{size}" '
                f'height="{size}" role="img" aria-label="Evelin Kids"><title>Evelin Kids</title>'
                f'{clip_def}{back}{g}</svg>\n')

    (out / 'evelin-monogram.svg').write_text(monogram(512, hx['cream'], True, 0.84))
    (out / 'evelin-monogram-plum.svg').write_text(monogram(512, hx['plum'], True, 0.84, hx['cream']))
    # Favicon and app icons: the plum disc with a cream «E». A cream disc vanishes on a white tab
    # at 16–32 px and the hairlines go with it (compared 2026-12-09: cream/plum × fitted/clipped);
    # the plum disc reads on light and dark tabs alike, and the stroke keeps the E legible.
    (out / 'favicon.svg').write_text(monogram(512, hx['plum'], True, 0.96, hx['cream'], bold=10))
    (tmp / 'square.svg').write_text(monogram(512, hx['plum'], False, 0.74, hx['cream'], bold=4))
    render(out / 'favicon.svg', out / 'favicon-32.png', 32)
    render(tmp / 'square.svg', out / 'apple-touch-icon.png', 180)
    render(tmp / 'square.svg', out / 'icon-192.png', 192)      # the E stays inside the 80 % maskable zone
    render(tmp / 'square.svg', out / 'icon-512.png', 512)

    # Open Graph frame: cream ground, the round logo on the left, nothing drawn on the right.
    render(out / 'evelin-round.svg', tmp / 'round-560.png', 580)
    og = Image.new('RGB', (1200, 630), tuple(int(v) for v in pal['cream']))
    logo = Image.open(tmp / 'round-560.png').convert('RGBA')
    og.paste(logo, (40, (630 - logo.height) // 2), logo)
    og.save(out / 'og-evelin.png', optimize=True)

    write_tokens(out, pal)
    write_palette_md(out, pal, report)
    qa(out, img, traced, tmp, hx)

    if args.keep_tmp:
        print('tmp:', tmp)
    else:
        shutil.rmtree(tmp)
    print('done →', out)


# ── tokens and palette ────────────────────────────────────────────────────────

TOKEN_NOTES = {
    'plum': '«Evelin» — акцент, заголовки, кнопка',
    'navy': '«kids», напис по колу — посилання, другий акцент',
    'blush': 'пудрова сукня — тло позначок, ілюстрації (не для тексту)',
    'sky': 'небесний ромпер — тло позначок, ілюстрації (не для тексту)',
    'wood': 'дерев’яні плічка — декор, лінії, дрібні акценти',
    'cream': 'тло сторінки',
    'paper': 'картки, поля форм',
    'ink': 'основний текст',
    'muted': 'другорядний текст: підписи, дати, підказки',
    'blush-soft': 'світле тло блоку (похідне: пудровий + папір)',
    'sky-soft': 'світле тло блоку (похідне: небесний + папір)',
}

PAIRS = [
    ('ink', 'paper'), ('ink', 'cream'), ('ink', 'blush-soft'), ('ink', 'sky-soft'), ('ink', 'blush'), ('ink', 'sky'),
    ('muted', 'paper'), ('muted', 'cream'), ('muted', 'blush-soft'), ('muted', 'sky-soft'),
    ('plum', 'paper'), ('plum', 'cream'), ('plum', 'blush-soft'), ('plum', 'blush'),
    ('navy', 'paper'), ('navy', 'cream'), ('navy', 'sky-soft'), ('navy', 'sky'),
    ('wood', 'paper'), ('wood', 'cream'),
    ('paper', 'plum'), ('paper', 'navy'), ('cream', 'plum'), ('cream', 'navy'), ('paper', 'ink'),
    ('blush', 'paper'), ('sky', 'paper'),
]


def verdict(ratio: float) -> str:
    if ratio >= 7:
        return 'AAA'
    if ratio >= 4.5:
        return 'AA'
    if ratio >= 3:
        return 'лише великий текст (AA ≥ 18 px жирний / 24 px)'
    return 'не для тексту'


def write_tokens(out: Path, pal) -> None:
    lines = ['/* Evelin Kids — кольори бренда (ПШ2). Згенеровано design/evelin/tools/trace_logo.py; не правити руками. */',
             ':root {']
    for k, v in pal.items():
        lines.append(f'  --ev-{k}: {hex_of(v)};{" " * (12 - len(k))}/* {TOKEN_NOTES[k]} */')
    lines.append('}')
    (out / 'tokens.css').write_text('\n'.join(lines) + '\n')


def write_palette_md(out: Path, pal, report) -> None:
    def pct(s):
        return f'{s * 100:.0f} %'
    rows = ['| Токен | Колір | Звідки | Для чого |', '|---|---|---|---|']
    origin = {
        'plum': 'k-means по пікселях «Evelin» (середина штрихів), найбільший кластер',
        'navy': 'k-means по «kids» і напису по колу, найбільший кластер',
        'blush': 'k-means по сукні, найбільший світлий рожевий кластер',
        'sky': 'k-means по ромперу, найбільший світлий синій кластер',
        'wood': 'k-means по оранжево-коричневих пікселях плічок',
        'cream': '7 % дерева в білому',
        'paper': '1,2 % дерева в білому',
        'ink': 'відтінок суміші синього й сливи, темний (L 15 %)',
        'muted': 'той самий відтінок, найсвітліший з AA на кожному світлому тлі',
        'blush-soft': '28 % пудрового в папері',
        'sky-soft': '22 % небесного в папері',
    }
    for k, v in pal.items():
        rows.append(f'| `--ev-{k}` | `{hex_of(v)}` | {origin[k]} | {TOKEN_NOTES[k]} |')
    contrast_rows = ['| Текст | Тло | Контраст | WCAG |', '|---|---|---|---|']
    for fg, bg in PAIRS:
        r = contrast(pal[fg], pal[bg])
        contrast_rows.append(f'| `{fg}` {hex_of(pal[fg])} | `{bg}` {hex_of(pal[bg])} | {r:.2f} : 1 | {verdict(r)} |')
    clusters = []
    for name, rows_ in report.items():
        cl = ', '.join(f'`{h}` {pct(s)}' for h, s in rows_)
        clusters.append(f'- **{name}**: {cl}')
    md = f"""# Палітра «Evelin Kids» (ПШ2)

Згенеровано `design/evelin/tools/trace_logo.py` з `source/logo-original.jpg`; не правити руками — змінити
скрипт і запустити ще раз. Токени для CSS — `tokens.css` (`--ev-*`).

Кольори бренда зняті з самого логотипа: k-means по пікселях кожної його частини (слива — «Evelin», синій —
«kids» і напис по колу, пудровий — сукня, небесний — ромпер, дерево — плічка). Нейтральні дібрані до них:
кремове тло й папір — з краплею «дерева», текст — темний відтінок сливово-синього.

## Токени

{chr(10).join(rows)}

## Контраст (WCAG 2.1)

AA — від 4,5 : 1 для звичайного тексту, від 3 : 1 для великого (≥ 24 px або ≥ 18,66 px жирного) і значків.
Пудровий і небесний — кольори ілюстрацій і тла, текстом ними не пишемо.

{chr(10).join(contrast_rows)}

## Кластери k-means (для перевірки)

{chr(10).join(clusters)}
"""
    (out / 'palette.md').write_text(md)


# ── QA: overlay at 400 % ──────────────────────────────────────────────────────

def qa(out: Path, img: Image.Image, traced, tmp: Path, hx) -> None:
    """The traced wordmark over the original: green line = the vector's edge.

    `qa/overlay.png` — the whole wordmark at 2×; `qa/overlay-400-*.png` — the hairlines at 4×;
    `qa/before-after-*.png` — the original JPEG (enlarged, as is) beside the vector.
    """
    word = union(traced['E'].bbox, traced['velin'].bbox, traced['kids'].bbox)
    full = (int(word[0]) - 10, int(word[1]) - 10, int(word[2]) + 10, int(word[3]) + 10)
    crops = {
        'overlay': (full, 2),
        'overlay-400-e-swash': ((300, 240, 520, 420), 4),
        'overlay-400-e-top': ((560, 170, 790, 330), 4),
        'overlay-400-n-tail': ((1300, 360, 1430, 480), 4),
        'overlay-400-v-hairline': ((770, 260, 1010, 340), 4),
        'overlay-400-kids-left': ((555, 660, 760, 760), 4),
        'overlay-400-kids-right': ((1040, 640, 1200, 760), 4),
    }
    for name, (box, k) in crops.items():
        x0, y0, x1, y1 = box
        w, h = (x1 - x0) * k, (y1 - y0) * k
        body = ''.join(path_el(traced[n], '#000') for n in ('E', 'velin', 'kids'))
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x0} {y0} {x1 - x0} {y1 - y0}" '
               f'width="{w}" height="{h}"><rect x="{x0}" y="{y0}" width="{x1 - x0}" height="{y1 - y0}" '
               f'fill="#fff"/>{body}</svg>')
        (tmp / 'qa.svg').write_text(svg)
        render(tmp / 'qa.svg', tmp / 'qa.png', w, h)
        vec = np.asarray(Image.open(tmp / 'qa.png').convert('L')) < 128
        orig = img.crop(box).resize((w, h), Image.NEAREST if name.startswith('before') else Image.LANCZOS)
        base = np.asarray(orig).astype(np.float32)
        base = 255 - (255 - base) * 0.55                        # the original, faded
        edge = vec & ~ndi.binary_erosion(vec, iterations=1 if k == 2 else 2)
        base[edge] = (0, 170, 90)
        Image.fromarray(base.round().astype(np.uint8)).save(out / 'qa' / f'{name}.png', optimize=True)
        if name != 'overlay':
            jpeg = np.asarray(img.crop(box).resize((w, h), Image.NEAREST))
            ink = rgb_of(hx['navy' if 'kids' in name else 'plum'])
            vimg = np.where(vec[..., None], ink, 255).astype(np.uint8)
            gap = np.full((h, 12, 3), 235, np.uint8)
            side = np.concatenate([jpeg, gap, vimg], axis=1)
            Image.fromarray(side).save(out / 'qa' / f'{name.replace("overlay-400", "before-after")}.png',
                                       optimize=True)


if __name__ == '__main__':
    main()
