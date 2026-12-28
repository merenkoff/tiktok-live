// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Контакти й логотип» on the online store's page (track ПШ, ПШ1-Б PR2,
// decision ПШ-Д24): the store's public profile — the same one a café's QR
// menu shows — as the storefront uses it: the logo (favicon, the picture of a
// shared link), the phone, mail, address and the channels in the footer.
//
// Pure: the draft the form edits, what a save sends, what the footer will
// link. The server checks every field and builds the messenger addresses
// itself (`src/pos/public-menu/profile.ts`); here we only decide what changed,
// because a field left out of the patch is left alone — so this form can
// never wipe the opening hours or the Google link a café card wrote.

/** The part of `GET /store/profile` this form reads. A server without the messengers (before 147) sends neither. */
export interface StoreProfileView {
  available: boolean;
  logo_url: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  instagram: string | null;
  facebook: string | null;
  tiktok: string | null;
  telegram?: string | null;
  viber?: string | null;
}

export const CONTACT_FIELDS = [
  'phone',
  'email',
  'address',
  'tiktok',
  'instagram',
  'telegram',
  'viber',
  'facebook',
] as const;

export type ContactField = (typeof CONTACT_FIELDS)[number];

/** What the form edits: the logo as the stored path (or a fresh upload's), every other field as text. */
export interface ContactsDraft {
  logo_url: string | null;
  fields: Record<ContactField, string>;
}

export function draftOf(view: StoreProfileView): ContactsDraft {
  const fields = {} as Record<ContactField, string>;
  for (const key of CONTACT_FIELDS) fields[key] = view[key] ?? '';
  return { logo_url: view.logo_url, fields };
}

/**
 * The patch for `PATCH /store/profile`: only what differs from the saved
 * profile, an emptied field as `null`. Nothing changed — `null`, nothing to send.
 */
export function contactsPatch(saved: StoreProfileView, draft: ContactsDraft): Record<string, string | null> | null {
  const patch: Record<string, string | null> = {};
  for (const key of CONTACT_FIELDS) {
    const next = draft.fields[key].trim();
    if (next !== (saved[key] ?? '')) patch[key] = next === '' ? null : next;
  }
  if (draft.logo_url !== saved.logo_url) patch.logo_url = draft.logo_url;
  return Object.keys(patch).length > 0 ? patch : null;
}

/** The channels the footer will link, in its own order, from what the form holds now. */
export function footerChannels(draft: ContactsDraft): string[] {
  const names: Array<[ContactField, string]> = [
    ['tiktok', 'TikTok'],
    ['instagram', 'Instagram'],
    ['telegram', 'Telegram'],
    ['viber', 'Viber'],
    ['facebook', 'Facebook'],
  ];
  return names.filter(([key]) => draft.fields[key].trim() !== '').map(([, name]) => name);
}

export const LOGO_MAX_BYTES = 5 * 1024 * 1024;
export const LOGO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

/** Why a picked file cannot be the logo, or null when it can. */
export function logoProblem(file: { type: string; size: number }): string | null {
  if (!LOGO_TYPES.includes(file.type)) return 'Логотип: JPEG, PNG, WebP або GIF.';
  if (file.size > LOGO_MAX_BYTES) return 'Логотип більший за 5 МБ. Стисніть картинку й спробуйте ще раз.';
  return null;
}

/** The parts of the «Інтернет-магазин» page that differ from what the server holds, in the owner's words. */
export function unsavedParts(settings: boolean, contacts: boolean, content = false): string[] {
  return [
    settings ? 'налаштування сайту' : null,
    contacts ? 'контакти й логотип' : null,
    content ? 'вміст вітрини' : null,
  ].filter((part): part is string => part !== null);
}
