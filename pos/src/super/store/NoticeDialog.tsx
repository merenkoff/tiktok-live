// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useState } from 'react';
import { Dialog } from '../../modules/products/components/Dialog';
import { superApi, superErrorText, type SuperNoticeAudience, type SuperStoreBilling } from '../superApi';
import { Button } from '../ui/Button';
import { INPUT } from '../ui/classes';
import { Field } from '../ui/Field';

export const NOTICE_MAX = 300;

/** The strip as a till draws it (`LicenseNoticeStrip`), for the dialog's and the card's preview. */
export function NoticePreview({ text }: { text: string }) {
  return (
    <div
      data-testid="notice-preview"
      className="rounded-sq border border-amber-300 bg-amber-100 px-3 py-1.5 text-center text-xs font-medium leading-snug text-amber-900"
    >
      {text || 'Текст натяку'}
    </div>
  );
}

/**
 * «Натяк магазину» (СА8): one line of text the store's own screens show as a
 * strip that cannot be closed — the cabinet, the till and the tablet alike,
 * tills already released included. It is the whole of what the operator can do
 * about a store that uses more than it pays for: the store with a notice sells
 * exactly as before. The text is proposed from what the store is over and is
 * the operator's to rewrite; who sees it is the operator's choice too, and the
 * gentler one — the owner alone — is the default.
 */
export function NoticeDialog({
  billing,
  onDone,
  onClose,
}: {
  billing: SuperStoreBilling;
  onDone: (next: SuperStoreBilling) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(billing.notice?.text ?? billing.suggested_notice);
  const [audience, setAudience] = useState<SuperNoticeAudience>(billing.notice?.audience ?? 'owner');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    if (busy) return;
    if (!text.trim()) {
      setError('Напишіть, що побачить магазин.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onDone(await superApi.setStoreNotice(billing.store_id, { text: text.trim(), audience }));
      onClose();
    } catch (err) {
      setError(superErrorText(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={billing.notice ? 'Змінити натяк' : 'Натяк магазину'}
      description={`«${billing.name}» побачить цей рядок смугою вгорі екрана, яку не можна закрити. Це лише текст: каса, кабінет і модулі працюють як працювали.`}
      onClose={onClose}
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      size="md"
      testId="notice-dialog"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Скасувати
          </Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? 'Надсилаю…' : 'Показати магазину'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {billing.issues.length > 0 ? (
          <div className="rounded-sq bg-amber-50 px-3 py-2 text-[14px] text-amber-900" data-testid="notice-reasons">
            <p className="font-semibold">Що зараз понад оплачене:</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {billing.issues.map((issue) => (
                <li key={`${issue.kind}:${issue.module_id ?? ''}`}>{issue.text}</li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="rounded-sq bg-sq-empty px-3 py-2 text-[14px] text-sq-secondary" data-testid="notice-reasons">
            За обліком магазин зараз нічого не перевищує. Натяк можна надіслати й так — тоді він лишиться, доки ви самі його не знімете, що б
            не записали в облік потім.
          </p>
        )}

        <Field label="Текст" hint={`${text.trim().length} з ${NOTICE_MAX}. Один рядок: смуга на касі вузька.`}>
          <textarea
            aria-label="Текст натяку"
            rows={3}
            value={text}
            maxLength={NOTICE_MAX}
            onChange={(e) => setText(e.target.value)}
            className={`${INPUT} resize-y`}
          />
        </Field>
        {billing.suggested_notice && text !== billing.suggested_notice && (
          <Button variant="link" size="sm" onClick={() => setText(billing.suggested_notice)}>
            Повернути запропонований текст
          </Button>
        )}

        <fieldset>
          <legend className="mb-1 text-[13px] font-semibold text-sq-secondary">Хто побачить</legend>
          <div className="space-y-1.5">
            {(['owner', 'staff'] as const).map((value) => (
              <label key={value} className="flex items-start gap-2 text-[15px] text-sq-text">
                <input type="radio" name="notice-audience" className="mt-1" checked={audience === value} onChange={() => setAudience(value)} />
                <span>
                  {value === 'owner' ? 'Лише власник' : 'Усі співробітники'}
                  <span className="block text-[13px] text-sq-muted">
                    {value === 'owner'
                      ? 'У кабінеті й на касі — тільки коли ввійшов власник. Касири й офіціанти смуги не бачать.'
                      : 'Кожен, хто входить у магазин: власник, касири, офіціанти, маркетолог.'}
                  </span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div>
          <p className="mb-1 text-[13px] font-semibold text-sq-secondary">Так це виглядатиме</p>
          <NoticePreview text={text.trim()} />
        </div>
        {billing.licence_notice && (
          <p className="rounded-sq bg-amber-50 px-3 py-2 text-[14px] text-amber-900" data-testid="notice-dialog-licence">
            Зараз у цій смузі магазини бачать попередження копії без ліцензійного ключа — воно йде першим. Натяк збережеться й з’явиться, щойно
            копія матиме дійсний ключ.
          </p>
        )}
        <p className="text-[13px] text-sq-muted">
          Каса побачить натяк із наступним входом або запуском програми; так само зникне, коли ви його знімете. Натяк, надісланий через
          перевищення, знімається сам, щойно жодного з них не лишиться — наприклад, після записаного платежу; «Припинити облік» його не знімає.
        </p>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-[15px] text-sq-danger">
          {error}
        </p>
      )}
    </Dialog>
  );
}
