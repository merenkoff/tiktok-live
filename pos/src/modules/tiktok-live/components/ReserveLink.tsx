// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Мої резерви з ефіру» (ЕФ6, path (а), TechDocs/POS_LIVE_DESK.md §16): the one
// address the host puts into the shop's TikTok profile. A buyer opens it,
// gives the nick they comment under and a phone, writes the four-digit code
// it shows into the chat — and lands in their own cart. Nothing to send by
// hand: «посилання в профілі» said on air is the whole instruction.
// The address is selectable text too — a webview may refuse the clipboard.

import { useState } from 'react';

export function ReserveLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="rounded-card bg-white p-4 shadow-card md:p-5" data-testid="prep-reserve-link">
      <h2 className="sq-section-label">Посилання для профілю TikTok</h2>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <code className="min-w-0 select-all break-all rounded-md bg-sq-empty px-2 py-1.5 font-mono text-[15px] text-sq-text" data-testid="prep-reserve-url">
          {url}
        </code>
        <button
          type="button"
          onClick={() => void copy()}
          className="min-h-11 rounded-sq px-4 text-[15px] font-medium text-sq-heading ring-1 ring-inset ring-sq-divider hover:bg-sq-sidebar"
          data-testid="prep-reserve-copy"
        >
          {copied ? 'Скопійовано' : 'Скопіювати'}
        </button>
      </div>
      <p className="mt-2 text-[15px] text-sq-secondary">
        Вставте його в шапку профілю й скажіть в ефірі: «посилання в профілі — там ваші резерви». Покупець вписує свій нік і
        телефон, пише в чаті код із чотирьох цифр — і бачить свої речі, щоб оформити замовлення.
      </p>
    </section>
  );
}
