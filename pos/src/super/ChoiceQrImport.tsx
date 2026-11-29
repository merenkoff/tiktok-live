// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useState } from 'react';
import { SectionHead } from '../components/ui/Page';
import { superApi, superErrorText, type ChoiceQrPlan, type SuperStoreRow } from './superApi';
import { Button } from './ui/Button';
import { INPUT } from './ui/classes';

const CHUNK = 20;
const DAYS: Array<[string, string]> = [
  ['1', 'Пн'], ['2', 'Вт'], ['3', 'Ср'], ['4', 'Чт'], ['5', 'Пт'], ['6', 'Сб'], ['7', 'Нд'],
];

function hoursText(hours: ChoiceQrPlan['place']['hours']): string {
  if (!hours) return 'немає';
  return DAYS.map(([k, d]) => (hours[k] ? `${d} ${hours[k].open}–${hours[k].close}` : `${d} —`)).join(', ');
}

const uah = (cents: number) => `${(cents / 100).toLocaleString('uk-UA')} ₴`;

/**
 * «Імпорт меню з ChoiceQR» (TechDocs/POS_ONBOARDING.md, O2): the menu page's
 * categories, dishes and photos into this store, plus the logo, address and
 * hours where its profile is still empty. Preview first — the numbers come
 * from the server's plan — then the chunks, one request each, so a long menu
 * never outlives a proxy timeout. Running it again creates nothing twice.
 */
export function ChoiceQrImport({ store }: { store: SuperStoreRow }) {
  const [url, setUrl] = useState('');
  const [plan, setPlan] = useState<ChoiceQrPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<{ created: number; skipped: number; photosFailed: string[]; profile: string[] } | null>(null);

  async function preview() {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setPlan(await superApi.previewChoiceQr(store.id, url.trim()));
    } catch (err) {
      setPlan(null);
      setError(superErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function run() {
    if (!plan) return;
    setBusy(true);
    setError(null);
    const sum = { created: 0, skipped: 0, photosFailed: [] as string[], profile: [] as string[] };
    try {
      let offset = 0;
      for (;;) {
        const chunk = await superApi.importChoiceQrChunk(store.id, url.trim(), offset, CHUNK);
        sum.created += chunk.created.length;
        sum.skipped += chunk.skipped_existing;
        sum.photosFailed.push(...chunk.photos_failed);
        if (chunk.profile) sum.profile = chunk.profile;
        setProgress({ done: chunk.next_offset, total: chunk.total });
        if (chunk.done) break;
        offset = chunk.next_offset;
      }
      setResult(sum);
      setPlan(null);
    } catch (err) {
      // What landed stays: running the import again picks up where it stopped.
      setError(`${superErrorText(err)} Створено до збою: ${sum.created}. Запустіть імпорт ще раз — створене не повториться.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4" aria-label="Імпорт меню з ChoiceQR">
      <SectionHead title="Імпорт меню з ChoiceQR" />
      <p className="max-w-3xl text-[15px] leading-relaxed text-sq-secondary">
        Категорії стануть тегами (напої — на бар, решта — на кухню), страви — картками з нульовим залишком, той самий
        напій різного об’єму — варіантами. Фото копіюються до нас. Логотип, адреса, телефон і години роботи заповнюють лише
        порожні поля профілю. Повторний імпорт нічого не дублює.
      </p>
      <div className="flex max-w-3xl flex-wrap gap-2">
        <input
          aria-label="Посилання на меню ChoiceQR"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            setPlan(null);
          }}
          placeholder="https://заклад.choiceqr.com/menu"
          className={`${INPUT} min-w-0 flex-1`}
        />
        <Button disabled={busy || !url.trim()} onClick={() => void preview()}>
          {busy && !progress ? 'Читаю…' : 'Переглянути'}
        </Button>
      </div>

      {error && (
        <p role="alert" className="max-w-3xl text-[15px] text-sq-danger">
          {error}
        </p>
      )}

      {plan && (
        <div className="max-w-3xl space-y-3 rounded-card bg-white p-4 shadow-[0_0_0_1px_rgb(var(--sq-divider-rgb))]" data-testid="choiceqr-plan">
          <p className="text-[15px] text-sq-text">
            <span className="font-semibold">{plan.place.name}</span>
            {plan.place.address ? ` · ${plan.place.address}` : ''} · години: {hoursText(plan.place.hours)} · логотип:{' '}
            {plan.place.logo ? 'є' : 'немає'}
          </p>
          <p className="text-[15px] text-sq-text" data-testid="choiceqr-totals">
            Тегів нових: {plan.totals.tags_new} · карток нових: {plan.totals.products_new} ({plan.totals.variants_new} варіантів) ·
            уже є: {plan.totals.products_existing} · фото: {plan.totals.photos}
          </p>
          <ul className="space-y-1 text-[14px]">
            {plan.tags.map((tag) => (
              <li key={tag.name}>
                <details>
                  <summary className="cursor-pointer text-sq-text">
                    {tag.name} · {tag.station === 'bar' ? 'бар' : 'кухня'} · {tag.products}
                    {tag.exists ? ' · тег уже є' : ''}
                  </summary>
                  <ul className="ml-4 mt-1 space-y-0.5 text-sq-secondary">
                    {plan.products
                      .filter((p) => p.tag === tag.name)
                      .map((p) => (
                        <li key={p.name}>
                          {p.name} — {p.variants.map((v) => `${v.size ?? ''} ${uah(v.price_cents)}`.trim()).join(' / ')}
                          {p.photo_url ? ' · фото' : ''}
                          {p.exists ? ' · уже є' : ''}
                        </li>
                      ))}
                  </ul>
                </details>
              </li>
            ))}
          </ul>
          {plan.warnings.length > 0 && (
            <ul className="space-y-0.5 rounded-sq bg-amber-50 px-3 py-2 text-[14px] text-amber-900">
              {plan.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          <Button variant="primary" disabled={busy || plan.totals.products_new === 0} onClick={() => void run()}>
            {plan.totals.products_new === 0 ? 'Нічого нового' : `Імпортувати ${plan.totals.products_new}`}
          </Button>
        </div>
      )}

      {busy && progress && (
        <div className="max-w-3xl space-y-1" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
          <div className="h-2 overflow-hidden rounded-full bg-sq-empty">
            <div className="h-full bg-sq-blue" style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }} />
          </div>
          <p className="text-[13px] text-sq-muted">
            {progress.done} / {progress.total}
          </p>
        </div>
      )}

      {result && (
        <p role="status" className="max-w-3xl rounded-sq bg-sq-success/10 px-3 py-2 text-[15px] text-sq-text">
          Імпортовано карток: {result.created}
          {result.skipped ? `, уже були: ${result.skipped}` : ''}.
          {result.profile.length ? ` Профіль: ${result.profile.join(', ')}.` : ''}
          {result.photosFailed.length ? ` Без фото: ${result.photosFailed.join(', ')}.` : ''}
        </p>
      )}
    </section>
  );
}
