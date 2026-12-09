// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Контакти й логотип» — the store's public profile as the storefront shows
// it (track ПШ, ПШ1-Б PR2, decision ПШ-Д24): the logo, the phone, mail and
// address, and the channels in the footer. Its own form and its own save:
// it writes `PATCH /store/profile`, not the shop's settings, and sends only
// the fields it changed (`contactsPatch`).

import { useEffect, useRef, useState } from 'react';
import { contactsPatch, draftOf, footerChannels, logoProblem, type ContactField, type ContactsDraft, type StoreProfileView } from '../lib/contacts';
import { serverMessage, statusOf, uploadUrl } from '../lib/hostPlatform';
import { getProfile, saveProfile, uploadLogo } from '../lib/profileApi';

interface FieldSpec {
  key: ContactField;
  label: string;
  placeholder: string;
  hint?: string;
  type?: 'tel' | 'email';
  max: number;
}

const ABOUT: FieldSpec[] = [
  { key: 'phone', label: 'Телефон', placeholder: '+380 67 123 45 67', type: 'tel', max: 40 },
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

type State = 'loading' | 'ready' | 'unavailable' | 'error';

export function ContactsSection() {
  const [state, setState] = useState<State>('loading');
  const [saved, setSaved] = useState<StoreProfileView | null>(null);
  const [draft, setDraft] = useState<ContactsDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    getProfile()
      .then((view) => {
        if (!view.available) {
          setState('unavailable');
          return;
        }
        setSaved(view);
        setDraft(draftOf(view));
        setState('ready');
      })
      .catch((e) => {
        // A server older than the profile for online stores answers 404 / 409.
        const status = statusOf(e);
        setState(status === 404 || status === 409 ? 'unavailable' : 'error');
      });
  }, []);

  function setField(key: ContactField, value: string) {
    setDraft((current) => (current ? { ...current, fields: { ...current.fields, [key]: value } } : current));
    setNotice(null);
  }

  async function onFile(file: File | undefined) {
    if (!file || !draft) return;
    const problem = logoProblem(file);
    setError(problem);
    setNotice(null);
    if (problem) return;
    setUploading(true);
    try {
      const { url } = await uploadLogo(file);
      // Only stored so far: it becomes the logo when the form is saved.
      setDraft((current) => (current ? { ...current, logo_url: url } : current));
    } catch (e) {
      setError(serverMessage(e, 'Не вдалося завантажити логотип.'));
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  const patch = saved && draft ? contactsPatch(saved, draft) : null;

  async function save() {
    if (!patch) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const view = await saveProfile(patch);
      setSaved(view);
      setDraft(draftOf(view));
      setNotice('Збережено. На сайті — протягом хвилини.');
    } catch (e) {
      setError(serverMessage(e, 'Не вдалося зберегти контакти.'));
    } finally {
      setBusy(false);
    }
  }

  if (state === 'loading') return null;

  return (
    <section className="sq-card p-4 mt-4" aria-labelledby="contacts-title">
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
        <form
          className="mt-4 space-y-4"
          // The server checks every field and says what is wrong in words.
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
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
                onChange={(e) => void onFile(e.target.files?.[0])}
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="sq-btn-quiet"
                  disabled={busy || uploading}
                  onClick={() => fileInput.current?.click()}
                >
                  {uploading ? 'Завантаження…' : draft.logo_url ? 'Змінити логотип' : 'Додати логотип'}
                </button>
                {draft.logo_url && (
                  <button
                    type="button"
                    className="sq-btn-quiet text-sq-danger"
                    disabled={busy || uploading}
                    onClick={() => setDraft({ ...draft, logo_url: null })}
                  >
                    Прибрати
                  </button>
                )}
              </div>
              <span className="text-[12px] text-sq-muted">JPEG, PNG, WebP або GIF · до 5 МБ · краще квадратний</span>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {ABOUT.map((spec) => (
              <Field key={spec.key} spec={spec} value={draft.fields[spec.key]} onChange={setField} />
            ))}
          </div>

          <h3 className="pt-1 font-semibold text-sq-heading">Де нас знайти</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {CHANNELS.map((spec) => (
              <Field key={spec.key} spec={spec} value={draft.fields[spec.key]} onChange={setField} />
            ))}
          </div>

          <p className="text-[13px] text-sq-muted" data-testid="contacts-footer">
            {footerChannels(draft).length > 0
              ? `У підвалі сайту: ${footerChannels(draft).join(' · ')}`
              : 'У підвалі сайту поки немає жодного посилання.'}
          </p>

          {error && (
            <p role="alert" className="rounded-xl bg-[rgba(220,53,69,.08)] px-3 py-2 text-[14px] text-sq-danger">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="rounded-xl bg-sq-selected px-3 py-2 text-[14px]">
              {notice}
            </p>
          )}
          <button
            type="submit"
            className="pos-btn-primary min-h-[48px] rounded-xl px-6"
            disabled={busy || uploading || !patch}
          >
            {busy ? 'Зберігаємо…' : 'Зберегти контакти'}
          </button>
        </form>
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
