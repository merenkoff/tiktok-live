// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Оплата карткою на сайті» — the owner's page (ОП4-Б,
// TechDocs/POS_ONLINE_PAYMENT.md §17.3). Five blocks, each with its own
// «Зберегти», each sending only its own field:
//   1. the acquirer — LiqPay or plata by mono, where the server knows both — and
//      its keys (write-only), saved together, and «Перевірити ключі»;
//   2. the switch, with the server's `blocked` sentence;
//   3. when the receipt is made (`receipt_at`, ОП-Д19);
//   4. the test link, with test keys only (ОП-Д18);
//   5. the state child payment cards: the MCC chosen from the server's
//      appendix 1 (ОП-Д28, ОП-Д29) and the two switches.
// A save's answer is the whole view: the block saved follows it, the other
// blocks keep what is typed in them. Refusals are the server's words.

import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { PageHeader } from '@pos/platform/ui';
import { Sheet } from '../components/Sheet';
import { useLeaveGuard } from '../lib/useLeaveGuard';
import { checkKeys, getSettings, saveSettings } from '../lib/settingsApi';
import { serverMessage, storeCode } from '../lib/hostPlatform';
import { wordsOf } from '../lib/acquirers';
import {
  RECEIPT_WORDS,
  acquirersOf,
  blockWords,
  canSaveKeys,
  canSwitchOn,
  clearPatch,
  dirtyBlocks,
  draftOf,
  keysHint,
  keysState,
  mccOptions,
  patchOf,
  programsHint,
  summaryText,
  testLink,
  type Block,
  type Draft,
  type ProgramsDraft,
} from '../lib/draft';
import type { AcquiringView, ReceiptAt } from '../lib/types';

type Busy = Block | 'check' | 'clear' | null;

const SECONDARY =
  'min-h-[44px] rounded-xl border border-sq-divider bg-white px-4 font-semibold text-sq-heading disabled:opacity-50';

function Alert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="mt-3 rounded-xl bg-[rgba(220,53,69,.08)] px-3 py-2 text-[14px] text-sq-danger">
      {children}
    </p>
  );
}

/**
 * The draft after a save: the block saved, and every block that held nothing
 * of its own, follow the server; a block still being typed keeps its typing.
 */
function rebase(before: AcquiringView, next: AcquiringView, draft: Draft, saved: Block | null): Draft {
  const fresh = draftOf(next);
  const dirty = new Set(dirtyBlocks(before, draft));
  const keep = (block: Block) => block !== saved && dirty.has(block);
  return {
    provider: keep('keys') ? draft.provider : fresh.provider,
    token: keep('keys') ? draft.token : fresh.token,
    tokenTesting: keep('keys') ? draft.tokenTesting : fresh.tokenTesting,
    publicKey: keep('keys') ? draft.publicKey : fresh.publicKey,
    privateKey: keep('keys') ? draft.privateKey : fresh.privateKey,
    enabled: keep('enabled') ? draft.enabled : fresh.enabled,
    receiptAt: keep('receipt') ? draft.receiptAt : fresh.receiptAt,
    programs: keep('programs') ? draft.programs : fresh.programs,
  };
}

export function SettingsPage() {
  const navigate = useNavigate();
  const [view, setView] = useState<AcquiringView | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [errors, setErrors] = useState<Partial<Record<Block | 'check' | 'clear', string>>>({});
  const [said, setSaid] = useState<Partial<Record<Block | 'check', string>>>({});
  const [busy, setBusy] = useState<Busy>(null);
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const [askClear, setAskClear] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    getSettings()
      .then((v) => {
        setView(v);
        setDraft(draftOf(v));
      })
      .catch((e) => setLoadError(serverMessage(e, 'Не вдалося прочитати налаштування оплати.')));
  }, []);

  const dirty = view && draft ? dirtyBlocks(view, draft) : [];
  useLeaveGuard(dirty.length > 0, setLeaveTo);

  function edit(patch: Partial<Draft>, block: Block) {
    setDraft((d) => (d ? { ...d, ...patch } : d));
    setErrors((e) => ({ ...e, [block]: undefined }));
    setSaid((s) => ({ ...s, [block]: undefined }));
  }

  function editPrograms(patch: Partial<ProgramsDraft>) {
    if (!draft) return;
    edit({ programs: { ...draft.programs, ...patch } }, 'programs');
  }

  /** One server call; its answer replaces the view, the draft rebased on it. */
  async function run(kind: Exclude<Busy, null>, call: () => Promise<AcquiringView>, saved: Block | null): Promise<boolean> {
    if (busy || !view || !draft) return false;
    setBusy(kind);
    setErrors((e) => ({ ...e, [kind]: undefined }));
    try {
      const next = await call();
      setDraft((d) => (d ? rebase(view, next, d, saved) : d));
      setView(next);
      const words =
        next.notice ??
        (kind === 'check' ? wordsOf(next.provider).acceptedNow : kind === 'clear' ? 'Ключі прибрано, оплату вимкнено.' : 'Збережено.');
      setSaid((s) => ({ ...s, [kind === 'clear' ? 'keys' : kind]: words }));
      return true;
    } catch (e) {
      setErrors((x) => ({ ...x, [kind]: serverMessage(e, 'Не вдалося зберегти. Спробуйте ще раз.') }));
      return false;
    } finally {
      setBusy(null);
    }
  }

  const save = (block: Block) =>
    draft && view ? run(block, () => saveSettings(patchOf(block, draft, view.provider)), block) : Promise.resolve(false);

  async function copyLink(link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  const code = storeCode();
  const acquirers = view ? acquirersOf(view) : [];
  const chosen = wordsOf(draft?.provider ?? 'liqpay');
  const changing = Boolean(view && draft && draft.provider !== view.provider);

  return (
    <div className="max-w-3xl text-sq-text">
      <PageHeader
        title="Оплата карткою на сайті"
        subtitle={`Покупець платить карткою на ${view ? wordsOf(view.provider).page : 'сторінці банку'} одразу після замовлення. Гроші приходять на рахунок магазину.`}
      />
      {loadError && <Alert>{loadError}</Alert>}
      {!view && !loadError && <p className="text-sq-muted">Завантаження…</p>}

      {view && draft && (
        <div className="space-y-4">
          <p
            role="status"
            data-testid="online-pay-summary"
            className={`rounded-xl px-3 py-2 text-[15px] ${view.ready ? 'bg-[rgba(40,167,69,.10)] text-sq-heading' : 'bg-sq-bg text-sq-secondary'}`}
          >
            {summaryText(view)}
          </p>

          {/* 1. Keys */}
          <section className="sq-card p-4" data-testid="online-pay-keys">
            {acquirers.length > 1 && (
              <fieldset className="mb-4" data-testid="online-pay-acquirer">
                <legend className="mb-1 font-semibold text-sq-heading">Через кого приймати оплату</legend>
                {acquirers.map((a) => (
                  <label key={a.id} className="flex min-h-[44px] items-center gap-3">
                    <input
                      type="radio"
                      name="online-pay-acquirer"
                      checked={draft.provider === a.id}
                      disabled={busy !== null}
                      onChange={() => edit({ provider: a.id }, 'keys')}
                    />
                    <span>{a.title}</span>
                  </label>
                ))}
              </fieldset>
            )}
            <h2 className="font-semibold text-sq-heading">{chosen.heading}</h2>
            {changing ? (
              <p className="mt-1 text-[14px] text-sq-secondary">
                {chosen.none}
                {view.secrets_set &&
                  ` Після збереження ${wordsOf(view.provider).keys} буде прибрано, оплата вимкнеться до перевірки, а MCC для карток дитячих виплат треба буде дізнатися в нового банку.`}
              </p>
            ) : (
              <p className="mt-1 text-[14px] text-sq-secondary">
                {view.public_key && <span className="font-mono text-sq-text">{view.public_key}</span>}
                {view.public_key ? ' · ' : ''}
                {keysState(view)}
              </p>
            )}
            <form
              noValidate
              className="mt-3 space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void save('keys');
              }}
            >
              {draft.provider === 'mono' ? (
                <>
                  <label className="block">
                    <span className="block text-[13px] text-sq-muted mb-1">Токен (X-Token)</span>
                    <input
                      className="sq-input w-full font-mono"
                      type="password"
                      autoComplete="new-password"
                      spellCheck={false}
                      value={draft.token}
                      placeholder={view.secrets_set && !changing ? 'Порожньо — лишити збережений' : ''}
                      onChange={(e) => edit({ token: e.target.value }, 'keys')}
                    />
                  </label>
                  {draft.token.trim() && (
                    <fieldset>
                      <legend className="text-[13px] text-sq-muted">Який це токен</legend>
                      <label className="flex min-h-[44px] items-center gap-3">
                        <input
                          type="radio"
                          name="online-pay-token"
                          checked={draft.tokenTesting === false}
                          onChange={() => edit({ tokenTesting: false }, 'keys')}
                        />
                        <span>Справжній, з web.monobank.ua</span>
                      </label>
                      <label className="flex min-h-[44px] items-center gap-3">
                        <input
                          type="radio"
                          name="online-pay-token"
                          checked={draft.tokenTesting === true}
                          onChange={() => edit({ tokenTesting: true }, 'keys')}
                        />
                        <span>Тестовий, з api.monobank.ua: гроші не списуються</span>
                      </label>
                    </fieldset>
                  )}
                  <p className="text-[13px] text-sq-muted">
                    Чек пробиває ваш ПРРО з цієї каси. Не вмикайте фіскалізацію для цього еквайрингу в monobank, інакше на
                    одну оплату буде два чеки.
                  </p>
                </>
              ) : (
                <>
                  <label className="block">
                    <span className="block text-[13px] text-sq-muted mb-1">Публічний ключ (public_key)</span>
                    <input
                      className="sq-input w-full font-mono"
                      autoComplete="off"
                      spellCheck={false}
                      value={draft.publicKey}
                      placeholder={view.secrets_set && !changing ? 'Порожньо — лишити збережений' : 'sandbox_i… або i…'}
                      onChange={(e) => edit({ publicKey: e.target.value }, 'keys')}
                    />
                  </label>
                  <label className="block">
                    <span className="block text-[13px] text-sq-muted mb-1">Приватний ключ (private_key)</span>
                    <input
                      className="sq-input w-full font-mono"
                      type="password"
                      autoComplete="new-password"
                      spellCheck={false}
                      value={draft.privateKey}
                      placeholder={view.secrets_set && !changing ? 'Порожньо — лишити збережений' : ''}
                      onChange={(e) => edit({ privateKey: e.target.value }, 'keys')}
                    />
                  </label>
                </>
              )}
              {keysHint(draft) && <p className="text-[13px] text-sq-danger">{keysHint(draft)}</p>}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  className="pos-btn-primary min-h-[44px] rounded-xl px-5"
                  disabled={busy !== null || !dirty.includes('keys') || !canSaveKeys(draft)}
                >
                  {busy === 'keys' ? 'Зберігаємо…' : 'Зберегти ключі'}
                </button>
                <button
                  type="button"
                  className={SECONDARY}
                  disabled={busy !== null || !view.secrets_set || dirty.includes('keys')}
                  onClick={() => void run('check', checkKeys, null)}
                >
                  {busy === 'check' ? 'Перевіряємо…' : 'Перевірити ключі'}
                </button>
                {view.secrets_set && (
                  <button
                    type="button"
                    className="ml-auto min-h-[44px] px-2 text-[14px] font-semibold text-sq-danger disabled:opacity-50"
                    disabled={busy !== null}
                    onClick={() => setAskClear(true)}
                  >
                    Прибрати ключі
                  </button>
                )}
              </div>
              {dirty.includes('keys') && view.secrets_set && (
                <p className="text-[13px] text-sq-muted">Спершу збережіть нові ключі, потім перевірте їх.</p>
              )}
            </form>
            {errors.keys && <Alert>{errors.keys}</Alert>}
            {errors.check && <Alert>{errors.check}</Alert>}
            {errors.clear && <Alert>{errors.clear}</Alert>}
            {(said.keys || said.check) && (
              <p className="mt-3 text-[14px] text-sq-secondary">{said.check ?? said.keys}</p>
            )}
          </section>

          {/* 2. The switch */}
          <section className="sq-card p-4" data-testid="online-pay-switch">
            <label className="flex items-center gap-3">
              <input
                type="checkbox"
                checked={draft.enabled}
                disabled={busy !== null || (!draft.enabled && !canSwitchOn(view))}
                onChange={(e) => edit({ enabled: e.target.checked }, 'enabled')}
              />
              <span className="font-semibold text-sq-heading">Пропонувати оплату карткою на сайті</span>
            </label>
            {!canSwitchOn(view) && (
              <p className="mt-2 text-[14px] text-sq-muted">{wordsOf(view.provider).switchAfter}</p>
            )}
            {view.blocked && <p className="mt-2 text-[14px] text-sq-danger">{view.blocked.text}</p>}
            <p className="mt-2 text-[13px] text-sq-muted">
              Спосіб «Карткою на сайті» покупець побачить, коли його відмічено в налаштуваннях «Інтернет-магазину».
            </p>
            <div className="mt-3 flex items-center gap-3">
              <button
                type="button"
                className="pos-btn-primary min-h-[44px] rounded-xl px-5"
                disabled={busy !== null || !dirty.includes('enabled')}
                onClick={() => void save('enabled')}
              >
                {busy === 'enabled' ? 'Зберігаємо…' : 'Зберегти'}
              </button>
              {said.enabled && <span className="text-[14px] text-sq-secondary">{said.enabled}</span>}
            </div>
            {errors.enabled && <Alert>{errors.enabled}</Alert>}
          </section>

          {/* 3. When the receipt is made */}
          <section className="sq-card p-4" data-testid="online-pay-receipt">
            <h2 className="font-semibold text-sq-heading mb-2">Коли пробивається чек</h2>
            {(Object.keys(RECEIPT_WORDS) as ReceiptAt[]).map((at) => (
              <label key={at} className="flex items-start gap-3 py-1.5">
                <input
                  type="radio"
                  name="online-pay-receipt"
                  className="mt-1"
                  checked={draft.receiptAt === at}
                  disabled={busy !== null}
                  onChange={() => edit({ receiptAt: at }, 'receipt')}
                />
                <span>
                  <span className="block font-medium text-sq-heading">{RECEIPT_WORDS[at].title}</span>
                  <span className="block text-[14px] text-sq-secondary">{RECEIPT_WORDS[at].text}</span>
                </span>
              </label>
            ))}
            <div className="mt-3 flex items-center gap-3">
              <button
                type="button"
                className="pos-btn-primary min-h-[44px] rounded-xl px-5"
                disabled={busy !== null || !dirty.includes('receipt')}
                onClick={() => void save('receipt')}
              >
                {busy === 'receipt' ? 'Зберігаємо…' : 'Зберегти'}
              </button>
              {said.receipt && <span className="text-[14px] text-sq-secondary">{said.receipt}</span>}
            </div>
            {errors.receipt && <Alert>{errors.receipt}</Alert>}
          </section>

          {/* 4. The test link — test keys only */}
          {view.testing && view.test_token && code && (
            <section className="sq-card p-4" data-testid="online-pay-test-link">
              <h2 className="font-semibold text-sq-heading">Тестова оплата</h2>
              <p className="mt-1 text-[14px] text-sq-secondary">
                З тестовими ключами оплату карткою бачить лише той, хто відкрив сайт за цим посиланням. Гроші не
                списуються, чек не пробивається. Не надсилайте його покупцям.
              </p>
              <p className="mt-3 break-all rounded-xl bg-sq-bg px-3 py-2 font-mono text-[13px]">
                {testLink(code, view.test_token)}
              </p>
              <div className="mt-3 flex items-center gap-3">
                <button type="button" className={SECONDARY} onClick={() => void copyLink(testLink(code, view.test_token!))}>
                  Копіювати
                </button>
                {copied && <span className="text-[14px] text-sq-secondary">Скопійовано</span>}
              </div>
            </section>
          )}

          {/* 5. The state child payment cards */}
          <section className="sq-card p-4" data-testid="online-pay-child-cards">
            <h2 className="font-semibold text-sq-heading">Картки дитячих виплат</h2>
            <p className="mt-1 text-[14px] text-sq-secondary">
              Виплата до року, «єЯсла», «Пакунок школяра» й гроші за «пакунок малюка» витрачаються лише в магазинах,
              яким банк-еквайр установив MCC з додатка 1 до Порядку № 1751. Обмеження перевіряє банк покупця за MCC. Якщо
              банк поставив інший MCC, ці картки не пройдуть — навіть з увімкненим перемикачем.
            </p>
            {!view.child_card_list ? (
              <p className="mt-3 text-[14px] text-sq-muted">Сервер ще не знає переліку MCC — це з’явиться з його оновленням.</p>
            ) : (
              <form
                noValidate
                className="mt-3 space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void save('programs');
                }}
              >
                <label className="block">
                  <span className="block text-[13px] text-sq-muted mb-1">MCC магазину — як у кабінеті банку</span>
                  <select
                    className="sq-input w-full"
                    value={draft.programs.mcc}
                    onChange={(e) => editPrograms({ mcc: e.target.value })}
                  >
                    <option value="">— не обрано —</option>
                    {mccOptions(view.child_card_list, draft.programs.mcc).map((o) => (
                      <option key={o.mcc} value={o.mcc}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="flex flex-wrap gap-3">
                  <label className="block">
                    <span className="block text-[13px] text-sq-muted mb-1">Коли перевірили в банку</span>
                    <input
                      className="sq-input"
                      type="date"
                      value={draft.programs.checkedOn}
                      onChange={(e) => editPrograms({ checkedOn: e.target.value })}
                    />
                  </label>
                  <label className="block min-w-[240px] flex-1">
                    <span className="block text-[13px] text-sq-muted mb-1">Хто підтвердив (примітка)</span>
                    <input
                      className="sq-input w-full"
                      maxLength={500}
                      value={draft.programs.note}
                      onChange={(e) => editPrograms({ note: e.target.value })}
                    />
                  </label>
                </div>
                <label className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={draft.programs.childCards}
                    onChange={(e) => editPrograms({ childCards: e.target.checked })}
                  />
                  <span className="font-medium text-sq-heading">Приймаємо картки дитячих виплат</span>
                </label>
                {draft.programs.childCards && (
                  <div className="ml-7 space-y-2">
                    <label className="flex items-center gap-3">
                      <input
                        type="checkbox"
                        checked={draft.programs.oldPacket}
                        onChange={(e) => editPrograms({ oldPacket: e.target.checked })}
                      />
                      <span>Старі картки «Пакунок малюка»</span>
                    </label>
                    <p className="text-[13px] text-sq-muted">
                      Рахунки, відкриті до 16.05.2026, платять лише в магазинах, внесених до переліку до 31.12.2025.
                    </p>
                    {draft.programs.oldPacket && (
                      <label className="block">
                        <span className="block text-[13px] text-sq-muted mb-1">
                          Коли банк підтвердив, що магазин у переліку
                        </span>
                        <input
                          className="sq-input"
                          type="date"
                          value={draft.programs.listedOn}
                          onChange={(e) => editPrograms({ listedOn: e.target.value })}
                        />
                      </label>
                    )}
                  </div>
                )}
                {programsHint(draft.programs, view.child_card_list) && (
                  <p className="text-[13px] text-sq-danger">{programsHint(draft.programs, view.child_card_list)}</p>
                )}
                <div className="flex items-center gap-3">
                  <button
                    type="submit"
                    className="pos-btn-primary min-h-[44px] rounded-xl px-5"
                    disabled={busy !== null || !dirty.includes('programs')}
                  >
                    {busy === 'programs' ? 'Зберігаємо…' : 'Зберегти'}
                  </button>
                  {said.programs && <span className="text-[14px] text-sq-secondary">{said.programs}</span>}
                </div>
                <p className="text-[12px] text-sq-muted">
                  Перелік: {view.child_card_list.act}. Прочитано {view.child_card_list.read_on.split('-').reverse().join('.')}
                  .{' '}
                  <a className="text-sq-blue" href={view.child_card_list.source_url} target="_blank" rel="noreferrer">
                    Текст на zakon.rada.gov.ua
                  </a>
                </p>
              </form>
            )}
            {errors.programs && <Alert>{errors.programs}</Alert>}
          </section>

          {dirty.length > 0 && (
            <p className="text-[14px] text-sq-secondary" data-testid="online-pay-unsaved">
              Не збережено: {blockWords(dirty, draft)}
            </p>
          )}
        </div>
      )}

      {askClear && view && (
        <Sheet title={wordsOf(view.provider).clearTitle} onClose={() => setAskClear(false)} testId="online-pay-clear">
          <p className="mb-5 text-[14px] text-sq-secondary">
            Оплата карткою на сайті вимкнеться. Щоб увімкнути її знову, доведеться ввести ключі й перевірити їх.
          </p>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              className="pos-btn-primary min-h-[48px] rounded-xl px-6"
              onClick={() => {
                setAskClear(false);
                void run('clear', () => saveSettings(clearPatch(view)), 'keys');
              }}
            >
              Прибрати
            </button>
            <button type="button" className={SECONDARY} onClick={() => setAskClear(false)}>
              Залишити
            </button>
          </div>
        </Sheet>
      )}

      {leaveTo !== null && (
        <Sheet title="Піти без збереження?" onClose={() => setLeaveTo(null)} testId="online-pay-leave">
          <p className="mb-5 text-[14px] text-sq-secondary">
            Не збережено: {draft ? blockWords(dirty, draft) : ''}. У кожного блоку своя кнопка «Зберегти».
          </p>
          <div className="flex flex-col gap-2">
            <button type="button" className="pos-btn-primary min-h-[48px] rounded-xl px-6" onClick={() => setLeaveTo(null)}>
              Залишитися
            </button>
            <button
              type="button"
              className={SECONDARY}
              onClick={() => {
                const to = leaveTo;
                setLeaveTo(null);
                // A router navigation is not a click: the guard does not stop it.
                navigate(to);
              }}
            >
              Піти без збереження
            </button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
