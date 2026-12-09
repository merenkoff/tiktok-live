// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Контакти й логотип» — the store's public profile as the storefront shows
// it (track ПШ, ПШ1-Б PR2, decision ПШ-Д24): the logo, the phone, mail and
// address, and the channels in the footer. It writes `PATCH /store/profile`,
// not the shop's settings, and sends only the fields it changed
// (`contactsPatch`) — but it has no button of its own: the page's one
// «Зберегти» saves it with the settings (`lib/useContacts.ts`), so pressing
// one of two buttons can never leave half the page unsaved.

import { useRef } from 'react';
import { footerChannels, type ContactField } from '../lib/contacts';
import { uploadUrl } from '../lib/hostPlatform';
import type { Contacts } from '../lib/useContacts';

interface FieldSpec {
  key: ContactField;
  label: string;
  placeholder: string;
  hint?: string;
  type?: 'tel' | 'email';
  max: number;
}

const ABOUT: FieldSpec[] = [
  // 32 — the server's own limit for a phone (`PHONE_MAX`, src/pos/public-menu/profile.ts).
  { key: 'phone', label: 'Телефон', placeholder: '+380 67 123 45 67', type: 'tel', max: 32 },
  { key: 'email', label: 'Пошта', placeholder: 'shop@example.com', type: 'email', max: 120 },
  { key: 'address', label: 'Адреса (для самовивозу)', placeholder: 'м. Малин, вул. Соборна, 1', max: 200 },
];

const CHANNELS: FieldSpec[] = [
  { key: 'tiktok', label: 'TikTok', placeholder: '@нік', hint: 'Нік або адреса профілю — там, де ефіри.', max: 120 },
  { key: 'instagram', label: 'Instagram', placeholder: '@нік', max: 120 },
  {
    key: 'telegram',
    label: 'Telegram',
    placeholder: 'https://t.me/+… або @назва',
    hint: 'Група: «Запросити за посиланням» → «Копіювати». Канал чи відкрита група — нік.',
    max: 200,
  },
  {
    key: 'viber',
    label: 'Viber',
    placeholder: 'https://invite.viber.com/?g2=…',
    hint: 'У спільноті чи групі: «Поділитися» → «Копіювати посилання».',
    max: 400,
  },
  { key: 'facebook', label: 'Facebook', placeholder: 'назва сторінки', max: 120 },
];

export function ContactsSection({ contacts }: { contacts: Contacts }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const { state, draft, uploading } = contacts;

  if (state === 'loading') return null;

  return (
    <section className="sq-card p-4" aria-labelledby="contacts-title">
      <h2 id="contacts-title" className="font-semibold text-sq-heading">
        Контакти й логотип
      </h2>
      <p className="mt-1 text-[14px] text-sq-muted">
        Те, що покупець бачить унизу кожної сторінки сайту. Логотип стає ще й значком вкладки й картинкою, коли
        посиланням діляться в месенджері. Що не заповнено — того на сайті немає.
      </p>

      {state === 'unavailable' && (
        <p className="mt-3 text-[14px] text-sq-muted">Сервер ще не вміє зберігати контакти магазину — оновлення вже в дорозі.</p>
      )}
      {state === 'error' && (
        <p role="alert" className="mt-3 text-[14px] text-sq-danger">
          Не вдалося прочитати контакти магазину. Оновіть сторінку.
        </p>
      )}

      {state === 'ready' && draft && (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-[14px] bg-sq-sidebar ring-1 ring-inset ring-sq-divider">
              {draft.logo_url ? (
                <img src={uploadUrl(draft.logo_url) ?? undefined} alt="Логотип" className="h-full w-full object-contain" />
              ) : (
                <span className="text-[12px] text-sq-muted">лого</span>
              )}
            </div>
            <div className="flex flex-col gap-1">
              <input
                ref={fileInput}
                data-testid="contacts-logo-file"
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  // Emptied at once — a refused file too — so picking the same
                  // name again (the picture compressed in place) is a change.
                  e.target.value = '';
                  contacts.pickLogo(file);
                }}
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="sq-btn-quiet"
                  disabled={uploading}
                  onClick={() => fileInput.current?.click()}
                >
                  {uploading ? 'Завантаження…' : draft.logo_url ? 'Змінити логотип' : 'Додати логотип'}
                </button>
                {draft.logo_url && (
                  <button
                    type="button"
                    className="sq-btn-quiet text-sq-danger"
                    disabled={uploading}
                    onClick={contacts.removeLogo}
                  >
                    Прибрати
                  </button>
                )}
              </div>
              <span className="text-[12px] text-sq-muted">JPEG, PNG, WebP або GIF · до 5 МБ · краще квадратний</span>
            </div>
          </div>
          {contacts.logoError && (
            <p role="alert" className="rounded-xl bg-[rgba(220,53,69,.08)] px-3 py-2 text-[14px] text-sq-danger">
              {contacts.logoError}
            </p>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            {ABOUT.map((spec) => (
              <Field key={spec.key} spec={spec} value={draft.fields[spec.key]} onChange={contacts.setField} />
            ))}
          </div>

          <h3 className="pt-1 font-semibold text-sq-heading">Де нас знайти</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {CHANNELS.map((spec) => (
              <Field key={spec.key} spec={spec} value={draft.fields[spec.key]} onChange={contacts.setField} />
            ))}
          </div>

          <p className="text-[13px] text-sq-muted" data-testid="contacts-footer">
            {footerChannels(draft).length > 0
              ? `У підвалі сайту: ${footerChannels(draft).join(' · ')}`
              : 'У підвалі сайту поки немає жодного посилання.'}
          </p>
        </div>
      )}
    </section>
  );
}

function Field({
  spec,
  value,
  onChange,
}: {
  spec: FieldSpec;
  value: string;
  onChange: (key: ContactField, value: string) => void;
}) {
  const hintId = spec.hint ? `contacts-hint-${spec.key}` : undefined;
  return (
    <div>
      <label className="block">
        <span className="mb-1 block text-[13px] text-sq-muted">{spec.label}</span>
        <input
          className="sq-input w-full"
          type={spec.type ?? 'text'}
          inputMode={spec.type === 'tel' ? 'tel' : undefined}
          autoComplete="off"
          value={value}
          maxLength={spec.max}
          placeholder={spec.placeholder}
          aria-describedby={hintId}
          onChange={(e) => onChange(spec.key, e.target.value)}
        />
      </label>
      {spec.hint && (
        <span id={hintId} className="mt-1 block text-[12px] text-sq-muted">
          {spec.hint}
        </span>
      )}
    </div>
  );
}
