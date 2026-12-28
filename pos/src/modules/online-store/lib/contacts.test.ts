// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { describe, expect, it } from 'vitest';
import { contactsPatch, draftOf, footerChannels, logoProblem, unsavedParts, type StoreProfileView } from './contacts';

const SAVED: StoreProfileView = {
  available: true,
  logo_url: '/pos-uploads/logo.png',
  address: 'м. Малин, вул. Соборна, 1',
  phone: '+380 67 123 45 67',
  email: null,
  instagram: 'kids.shop',
  facebook: null,
  tiktok: null,
  telegram: 'https://t.me/kids_shop_ua',
  viber: null,
};

describe('the contacts form', () => {
  it('starts from the saved profile, an absent field (an older server) as empty', () => {
    const draft = draftOf({ ...SAVED, telegram: undefined, viber: undefined });
    expect(draft.logo_url).toBe('/pos-uploads/logo.png');
    expect(draft.fields).toMatchObject({ phone: '+380 67 123 45 67', instagram: 'kids.shop', telegram: '', viber: '' });
  });

  it('sends only what changed, an emptied field as null, so it never touches what another card wrote', () => {
    expect(contactsPatch(SAVED, draftOf(SAVED))).toBeNull();
    const draft = draftOf(SAVED);
    draft.fields.tiktok = ' kids.shop ';
    draft.fields.viber = 'https://vb.me/kidsshopua';
    draft.fields.address = '   ';
    expect(contactsPatch(SAVED, draft)).toEqual({
      tiktok: 'kids.shop',
      viber: 'https://vb.me/kidsshopua',
      address: null,
    });
  });

  it('sends the logo only when it is another one, or taken away', () => {
    const draft = draftOf(SAVED);
    draft.logo_url = '/pos-uploads/new.png';
    expect(contactsPatch(SAVED, draft)).toEqual({ logo_url: '/pos-uploads/new.png' });
    draft.logo_url = null;
    expect(contactsPatch(SAVED, draft)).toEqual({ logo_url: null });
  });

  it('names the footer\'s links in the storefront\'s order', () => {
    const draft = draftOf(SAVED);
    draft.fields.tiktok = 'kids.shop';
    expect(footerChannels(draft)).toEqual(['TikTok', 'Instagram', 'Telegram']);
  });

  it('refuses a logo that is not a picture, or too big', () => {
    expect(logoProblem({ type: 'image/png', size: 1000 })).toBeNull();
    expect(logoProblem({ type: 'application/pdf', size: 1000 })).toContain('JPEG');
    expect(logoProblem({ type: 'image/jpeg', size: 6 * 1024 * 1024 })).toContain('5 МБ');
  });

  it('names the parts of the page that are not saved yet', () => {
    expect(unsavedParts(false, false, true)).toEqual(['вміст вітрини']);
    expect(unsavedParts(true, true, true)).toEqual(['налаштування сайту', 'контакти й логотип', 'вміст вітрини']);
    expect(unsavedParts(false, false)).toEqual([]);
    expect(unsavedParts(false, true)).toEqual(['контакти й логотип']);
    expect(unsavedParts(true, true)).toEqual(['налаштування сайту', 'контакти й логотип']);
  });
});
