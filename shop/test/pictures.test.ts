// A product photo drawn from the copies the server made of it (track ПШ,
// phase ПШ1-В): `pictureOf` turns the API's `image` into `src` + `srcset`,
// and a page without copies draws its photo as before.

import { describe, expect, it } from 'vitest';
import { pictureOf } from '../src/pages.js';

const ctx = { apiBase: 'https://api.example.test' };

describe('pictureOf', () => {
  const upright = {
    url: '/pos-uploads/a.jpg',
    width: 3024,
    height: 4032,
    // Out of order on purpose: the page sorts them.
    sizes: [
      { url: '/pos-uploads/a.s960.webp', width: 720 },
      { url: '/pos-uploads/a.s480.webp', width: 360 },
      { url: '/pos-uploads/a.s1600.webp', width: 1200 },
    ],
  };

  it('lists every copy as an absolute address with its width, narrowest first', () => {
    expect(pictureOf(ctx, upright, 360)?.srcset).toBe(
      'https://api.example.test/pos-uploads/a.s480.webp 360w, https://api.example.test/pos-uploads/a.s960.webp 720w, https://api.example.test/pos-uploads/a.s1600.webp 1200w'
    );
  });

  it('takes as src the narrowest copy at least as wide as asked, else the widest', () => {
    expect(pictureOf(ctx, upright, 360)?.src).toBe('https://api.example.test/pos-uploads/a.s480.webp');
    expect(pictureOf(ctx, upright, 700)?.src).toBe('https://api.example.test/pos-uploads/a.s960.webp');
    expect(pictureOf(ctx, upright, 2000)?.src).toBe('https://api.example.test/pos-uploads/a.s1600.webp');
  });

  it('says a photo wider than tall is wide, an upright one is not', () => {
    expect(pictureOf(ctx, upright, 360)?.wide).toBe(false);
    expect(pictureOf(ctx, { ...upright, width: 4032, height: 3024 }, 360)?.wide).toBe(true);
  });

  it('drops an address that is neither ours nor https, and a width that is not a whole number', () => {
    const picture = pictureOf(
      ctx,
      {
        ...upright,
        sizes: [
          { url: 'javascript:alert(1)', width: 480 },
          { url: 'http://elsewhere.test/a.webp', width: 600 },
          { url: '/pos-uploads/a.s960.webp', width: 720.5 },
          { url: 'https://cdn.example.test/a.webp', width: 800 },
        ],
      },
      360
    );
    expect(picture?.srcset).toBe('https://cdn.example.test/a.webp 800w');
  });

  it('is null without copies — an older API, a photo the server does not hold, or nothing usable', () => {
    expect(pictureOf(ctx, undefined, 360)).toBeNull();
    expect(pictureOf(ctx, null, 360)).toBeNull();
    expect(pictureOf(ctx, { ...upright, sizes: [] }, 360)).toBeNull();
    expect(pictureOf(ctx, { ...upright, sizes: [{ url: 'javascript:x', width: 480 }] }, 360)).toBeNull();
  });
});
