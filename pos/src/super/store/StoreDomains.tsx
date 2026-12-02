// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useState } from 'react';
import { DOMAIN_STEPS, addressText, sharedShopUrl, storefrontUrl } from '../lib/storeDomains';
import { superApi, superErrorText, type SuperStoreDomain, type SuperStoreRow } from '../superApi';
import { Button } from '../ui/Button';
import { INPUT } from '../ui/classes';
import { Pill } from '../ui/Pill';
import { toast } from '../ui/toast';
import { useConfirm } from '../ui/useConfirm';

/**
 * «Домени вітрини» (ІМ6): the hosts that answer for this store's storefront,
 * and which one it lives at. Only here — the owner never writes a domain,
 * because a host here makes the storefront service answer for that address.
 * `null` domains — still reading; a server older than ІМ6 (404) says so.
 */
export function StoreDomains({ store }: { store: SuperStoreRow }) {
  const [domains, setDomains] = useState<SuperStoreDomain[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [host, setHost] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, confirmSheet] = useConfirm();

  useEffect(() => {
    let live = true;
    superApi
      .storeDomains(store.id)
      .then((list) => live && setDomains(list))
      .catch((err) => {
        if (!live) return;
        const status = (err as { response?: { status?: number } })?.response?.status;
        setLoadError(status === 404 ? 'Сервер ще не знає доменів вітрини — оновіть API.' : superErrorText(err));
      });
    return () => {
      live = false;
    };
  }, [store.id]);

  async function run(work: () => Promise<SuperStoreDomain[]>, done: string): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      setDomains(await work());
      toast(done);
      return true;
    } catch (err) {
      setError(superErrorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add() {
    const typed = host.trim();
    if (!typed) return;
    if (await run(() => superApi.addStoreDomain(store.id, typed), `Домен додано: ${typed}`)) setHost('');
  }

  async function makePrimary(domain: SuperStoreDomain) {
    const yes = await confirm({
      title: `Зробити ${domain.host} основним?`,
      message: `Сторінки shop.the-live.shop/${store.slug} та інших доменів вестимуть на ${domain.host}. Робіть це, коли домен уже відкривається — інакше покупці потраплять на адресу, що не працює. Кошик покупця на старій адресі не переїде.`,
      confirmLabel: 'Зробити основним',
      tone: 'primary',
    });
    if (yes) await run(() => superApi.setPrimaryDomain(store.id, domain.id, true), `Основний домен: ${domain.host}`);
  }

  async function unmakePrimary(domain: SuperStoreDomain) {
    const yes = await confirm({
      title: `Зняти «основний» з ${domain.host}?`,
      message: `Вітрина знову житиме на shop.the-live.shop/${store.slug}; ${domain.host} відкриватиме її як є.`,
      confirmLabel: 'Зняти',
      tone: 'primary',
    });
    if (yes) await run(() => superApi.setPrimaryDomain(store.id, domain.id, false), 'Основного домену немає');
  }

  async function remove(domain: SuperStoreDomain) {
    const yes = await confirm({
      title: `Прибрати ${domain.host}?`,
      message: domain.is_primary
        ? `Це основний домен: вітрина повернеться на shop.the-live.shop/${store.slug}, а ${domain.host} перестане її відкривати. Запис у Cloudflare і домен у Railway приберіть окремо.`
        : `${domain.host} перестане відкривати вітрину. Запис у Cloudflare і домен у Railway приберіть окремо.`,
      confirmLabel: 'Прибрати',
      tone: 'danger',
    });
    if (yes) await run(() => superApi.removeStoreDomain(store.id, domain.id), `Домен прибрано: ${domain.host}`);
  }

  const primary = domains?.find((d) => d.is_primary)?.host ?? null;

  return (
    <section
      aria-label="Домени вітрини"
      className="space-y-4 rounded-card bg-white p-5 shadow-[0_0_0_1px_rgb(var(--sq-divider-rgb))]"
    >
      <div className="space-y-1">
        <h3 className="text-[15px] font-bold text-sq-blue">Домени вітрини</h3>
        {domains && (
          <p className="text-[15px] text-sq-secondary">
            {addressText(store.slug, primary, domains.length)}{' '}
            <a
              href={storefrontUrl(store.slug, primary)}
              target="_blank"
              rel="noreferrer noopener"
              className="font-semibold text-sq-blue hover:underline"
            >
              Відкрити вітрину
            </a>
          </p>
        )}
      </div>

      {loadError ? (
        <p role="alert" className="text-[15px] text-sq-danger">
          {loadError}
        </p>
      ) : domains === null ? (
        <p className="text-[15px] text-sq-muted">Завантаження…</p>
      ) : (
        <>
          {domains.length > 0 && (
            <ul className="divide-y divide-sq-divider/70" aria-label="Домени">
              {domains.map((domain) => (
                <li key={domain.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5" data-testid={`domain-${domain.host}`}>
                  <a
                    href={`https://${domain.host}/`}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="min-w-0 flex-1 break-all font-semibold text-sq-text hover:underline"
                  >
                    {domain.host}
                  </a>
                  {domain.is_primary ? <Pill tone="ok">основний</Pill> : <Pill>додатковий</Pill>}
                  {domain.is_primary ? (
                    <Button variant="link" disabled={busy} onClick={() => void unmakePrimary(domain)}>
                      Зняти «основний»
                    </Button>
                  ) : (
                    <Button variant="link" disabled={busy} onClick={() => void makePrimary(domain)}>
                      Зробити основним
                    </Button>
                  )}
                  <Button variant="dangerLink" disabled={busy} onClick={() => void remove(domain)}>
                    Прибрати
                  </Button>
                </li>
              ))}
            </ul>
          )}

          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void add();
            }}
          >
            <label className="min-w-0 flex-1 space-y-1">
              <span className="block text-[13px] font-semibold text-sq-secondary">Новий домен</span>
              <input
                aria-label="Новий домен"
                value={host}
                onChange={(e) => setHost(e.target.value)}
                placeholder="myshop.com.ua"
                autoComplete="off"
                spellCheck={false}
                className={INPUT}
              />
            </label>
            <Button type="submit" variant="primary" disabled={busy || !host.trim()}>
              {busy ? 'Зберігаю…' : 'Додати'}
            </Button>
          </form>
          {error && (
            <p role="alert" className="text-[15px] text-sq-danger">
              {error}
            </p>
          )}

          <details className="text-[14px] text-sq-secondary">
            <summary className="cursor-pointer font-semibold text-sq-blue">Як підключити домен</summary>
            <ol className="mt-2 list-decimal space-y-1 pl-5">
              {DOMAIN_STEPS.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <p className="mt-2">
              Спільна адреса магазину: <span className="font-semibold">{sharedShopUrl(store.slug)}</span> — вона працює завжди.
            </p>
          </details>
        </>
      )}
      {confirmSheet}
    </section>
  );
}
