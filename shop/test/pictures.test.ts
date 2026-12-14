// A product photo drawn from the copies the server made of it (track ПШ,
// phase ПШ1-В): `pictureOf` turns the API's `image` into `src` + `srcset`,
// and a page without copies draws its photo as before.

import { describe, expect, it } from 'vitest';
import { StorefrontApi } from '../src/api.js';
import { pictureOf, preloadPicture } from '../src/pages.js';
import { buildServer } from '../src/server.js';
import type { ShopImage, ShopProduct } from '../src/types.js';
import { DRESS, NO_TEMPLATES, fakeApi } from './fixtures.js';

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

  it('passes by anything of the wrong shape rather than throw — an API of another version', () => {
    const junk = {
      ...upright,
      sizes: [null, 'a.webp', 7, { url: 5, width: 480 }, { url: '/pos-uploads/a.s960.webp' }, { url: '/pos-uploads/a.s480.webp', width: 360 }],
    } as unknown as ShopImage;
    expect(pictureOf(ctx, junk, 360)?.srcset).toBe('https://api.example.test/pos-uploads/a.s480.webp 360w');
    expect(pictureOf(ctx, { ...upright, sizes: 'a.webp' } as unknown as ShopImage, 360)).toBeNull();
    expect(pictureOf(ctx, 'a.jpg' as unknown as ShopImage, 360)).toBeNull();
    // A photo whose size is not said is never called wide.
    expect(pictureOf(ctx, { ...upright, width: undefined, height: null } as unknown as ShopImage, 360)?.wide).toBe(false);
  });

  it('is null without copies — an older API, a photo the server does not hold, or nothing usable', () => {
    expect(pictureOf(ctx, undefined, 360)).toBeNull();
    expect(pictureOf(ctx, null, 360)).toBeNull();
    expect(pictureOf(ctx, { ...upright, sizes: [] }, 360)).toBeNull();
    expect(pictureOf(ctx, { ...upright, sizes: [{ url: 'javascript:x', width: 480 }] }, 360)).toBeNull();
  });

  describe('copies only (a card)', () => {
    const original = { url: '/pos-uploads/a.jpg', width: 3024 };

    it('leaves out a 4032 px original the API lists because a copy is missing', () => {
      // No room on the volume: the API lists only the photo itself.
      expect(pictureOf(ctx, { ...upright, sizes: [original] }, 360, { copiesOnly: true })).toBeNull();
      // One copy could not be read: the photo itself stands in for the wider ones.
      expect(
        pictureOf(ctx, { ...upright, sizes: [{ url: '/pos-uploads/a.s480.webp', width: 360 }, original] }, 360, { copiesOnly: true })
      ).toEqual({
        src: 'https://api.example.test/pos-uploads/a.s480.webp',
        srcset: 'https://api.example.test/pos-uploads/a.s480.webp 360w',
        wide: false,
      });
      // A page that is not a card still takes it, as it took the original before.
      expect(pictureOf(ctx, { ...upright, sizes: [original] }, 720)?.src).toBe('https://api.example.test/pos-uploads/a.jpg');
    });

    it('keeps a photo no larger than the largest copy, which the server serves whole', () => {
      const small = {
        url: '/pos-uploads/b.jpg',
        width: 1600,
        height: 1200,
        sizes: [
          { url: '/pos-uploads/b.s480.webp', width: 480 },
          { url: '/pos-uploads/b.s960.webp', width: 960 },
          { url: '/pos-uploads/b.jpg', width: 1600 },
        ],
      };
      expect(pictureOf(ctx, small, 360, { copiesOnly: true })?.srcset).toBe(
        'https://api.example.test/pos-uploads/b.s480.webp 480w, https://api.example.test/pos-uploads/b.s960.webp 960w, https://api.example.test/pos-uploads/b.jpg 1600w'
      );
    });

    it('trusts no original whose size is not said, and nothing wider than the largest copy', () => {
      const unsized = { url: '/pos-uploads/a.jpg', sizes: [{ url: '/pos-uploads/a.jpg', width: 1200 }] } as unknown as ShopImage;
      expect(pictureOf(ctx, unsized, 360, { copiesOnly: true })).toBeNull();
      expect(pictureOf(ctx, { ...upright, sizes: [{ url: '/pos-uploads/other.jpg', width: 2400 }] }, 360, { copiesOnly: true })).toBeNull();
    });
  });
});

describe('preloadPicture', () => {
  it('has no href, so a browser that reads no imagesrcset loads nothing it would throw away', () => {
    const picture = pictureOf(ctx, { url: '/a.jpg', width: 3, height: 4, sizes: [{ url: '/pos-uploads/a.s480.webp', width: 360 }] }, 360);
    const link = String(preloadPicture({ preload: { picture: picture!, sizes: '100vw' } }));
    expect(link).toContain('<link rel="preload" as="image" imagesrcset="https://api.example.test/pos-uploads/a.s480.webp 360w" imagesizes="100vw" fetchpriority="high">');
    expect(link).not.toContain('href=');
    expect(String(preloadPicture({ preload: null }))).toBe('');
  });
});

// The pages as an API older than ПШ1-В draws them: no `image` at all, so every
// photo is what it was before — the card on its thumbnail, a product page on
// the photo itself, and no preload.
describe('a page without copies', () => {
  const CONFIG = { apiBase: 'https://api.example.test', publicBase: 'https://shop.example.test', port: 0 };
  const { image: _image, ...plain } = DRESS;
  const OLD: ShopProduct = { ...plain, name: 'Сукня' };

  /** The store on its own template («Evelin»), or — with an empty registry — on the base pages. */
  function server(product: ShopProduct, templates?: typeof NO_TEMPLATES) {
    const fake = fakeApi({
      '/api/pos/public/shop/evelin/catalog': { status: 200, body: { products: [product], page: 1, pages: 1, total: 1 } },
      '/api/pos/public/shop/evelin/products/7': { status: 200, body: product },
    });
    return buildServer({ config: CONFIG, api: new StorefrontApi(CONFIG.apiBase, fake.fetchImpl), templates });
  }

  it('the base product page draws the photo itself', async () => {
    const res = await server(OLD, NO_TEMPLATES).inject({ url: '/evelin/p/7' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain(
      '<div class="gallery"><img src="https://api.example.test/pos-uploads/dress.jpg" alt="Сукня" width="640" height="640"></div>'
    );
    expect(res.body).not.toContain('srcset');
    expect(res.body).not.toContain('as="image"');
  });

  it('an «Evelin» card draws its thumbnail and the product page the photo itself', async () => {
    const home = await server(OLD).inject({ url: '/evelin/' });
    expect(home.statusCode).toBe(200);
    expect(home.body).toContain(
      '<span class="ev-pic"><img src="https://api.example.test/pos-uploads/dress.t.webp" alt="Сукня" loading="lazy" width="264" height="330"></span>'
    );
    expect(home.body).not.toContain('srcset');

    const product = await server(OLD).inject({ url: '/evelin/p/7' });
    expect(product.statusCode).toBe(200);
    expect(product.body).toContain(
      '<div class="ev-gallery"><img src="https://api.example.test/pos-uploads/dress.jpg" alt="Сукня" width="640" height="800"></div>'
    );
    expect(product.body).not.toContain('srcset');
    expect(product.body).not.toContain('as="image"');
  });

  it('an «Evelin» card whose copies are not made yet keeps its thumbnail, never the 3–5 MB original', async () => {
    const waiting: ShopProduct = { ...OLD, image: { url: '/pos-uploads/dress.jpg', width: 3024, height: 4032, sizes: [{ url: '/pos-uploads/dress.jpg', width: 3024 }] } };
    const home = await server(waiting).inject({ url: '/evelin/' });
    expect(home.body).toContain(
      '<span class="ev-pic"><img src="https://api.example.test/pos-uploads/dress.t.webp" alt="Сукня" loading="lazy" width="264" height="330"></span>'
    );
    expect(home.body).not.toContain('dress.jpg 3024w');
  });
});
