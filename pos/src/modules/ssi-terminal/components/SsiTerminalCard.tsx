// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useRef, useState } from 'react';
import { CreditCard } from '@pos/platform/ui';
import type { HardwareCardProps } from '@host/modules/types';
import {
  EMPTY_SSI_SETTINGS,
  SSI_DEFAULT_PORT,
  checkSsiTerminal,
  loadSsiSettings,
  merchantProblem,
  saveSsiSettings,
  ssiHostProblem,
  type SsiTerminalSettings,
} from '../lib/ssiTerminal';

const CHECKBOX = 'w-5 h-5 shrink-0 accent-[rgb(var(--sq-blue-rgb))]';

/**
 * «Платіжний термінал (SSI JSON)» on «Обладнання» — the host's `hardware.Card`
 * slot (TechDocs/POS_CARD_TERMINAL_SSI.md): the terminal's address on this
 * computer's network and, for a terminal with several merchants, which one.
 * Once it is on, «Картка» on the payment screen sends the sum to the terminal.
 */
export default function SsiTerminalCard({ className }: HardwareCardProps) {
  const [saved, setSaved] = useState<SsiTerminalSettings>(EMPTY_SSI_SETTINGS);
  const [enabled, setEnabled] = useState(false);
  const [host, setHost] = useState('');
  const [port, setPort] = useState(String(SSI_DEFAULT_PORT));
  const [merchant, setMerchant] = useState('');
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [checking, setChecking] = useState(false);

  const [saving, setSaving] = useState(false);
  // Set by the first keystroke: what was read from the device must not land over typing.
  const touched = useRef(false);

  useEffect(() => {
    let gone = false;
    loadSsiSettings()
      .then((s) => {
        if (gone) return;
        setSaved(s);
        if (touched.current) return;
        setEnabled(s.enabled);
        setHost(s.host);
        setPort(String(s.port));
        setMerchant(s.merchantId);
      })
      .catch(() => {
        if (!gone) setStatus({ ok: false, text: 'Не вдалося прочитати збережені налаштування термінала' });
      });
    return () => {
      gone = true;
    };
  }, []);

  const portNumber = Number(port);
  const portOk = Number.isInteger(portNumber) && portNumber > 0 && portNumber < 65536;
  const hostProblem = host.trim() ? ssiHostProblem(host) : null;
  const badMerchant = merchantProblem(merchant);
  const draft: SsiTerminalSettings = {
    enabled,
    host: host.trim(),
    port: portOk ? portNumber : SSI_DEFAULT_PORT,
    merchantId: merchant.trim(),
  };
  const dirty =
    draft.enabled !== saved.enabled || draft.host !== saved.host || draft.port !== saved.port || draft.merchantId !== saved.merchantId;
  const canSave = dirty && portOk && !badMerchant && (!enabled || !ssiHostProblem(host));

  async function save() {
    setSaving(true);
    try {
      await saveSsiSettings(draft);
      setSaved(draft);
      setStatus({ ok: true, text: draft.enabled ? 'Збережено — оплата карткою піде на термінал' : 'Збережено — термінал вимкнено' });
    } catch {
      // Nothing was kept: say so, or the cashier believes the terminal is on.
      setStatus({ ok: false, text: 'Не вдалося зберегти — спробуйте ще раз' });
    } finally {
      setSaving(false);
    }
  }

  async function check() {
    setChecking(true);
    setStatus(null);
    const result = await checkSsiTerminal(draft);
    setChecking(false);
    setStatus(
      result.ok
        ? { ok: true, text: `Термінал на зв’язку${result.name ? ` · ${result.name}` : ''}` }
        : { ok: false, text: `Немає зв’язку: ${result.message}` }
    );
  }

  return (
    <section className={className} data-testid="ssi-terminal">
      <div className="flex items-start gap-3">
        <CreditCard size={28} className="shrink-0" />
        <div className="min-w-0">
          <h2 className="text-[17px] font-semibold text-sq-heading">Платіжний термінал (SSI JSON)</h2>
          <p className="text-[15px] text-sq-secondary">
            Термінал із платіжною програмою SSI: monobank, ПУМБ (Verifone X990, Newland 950), Південний, Укрексімбанк,
            Android-термінали А-Банку. Каса сама надсилає суму по Wi-Fi чи мережі, покупець прикладає картку, чек
            банку друкує термінал. Інтеграцію з касою вмикає ваш банк; порт зазвичай 3000.
          </p>
        </div>
      </div>

      <label className="mt-4 min-h-11 flex items-center gap-3 text-[15px] text-sq-text">
        <input
          type="checkbox"
          className={CHECKBOX}
          checked={enabled}
          onChange={(e) => {
            touched.current = true;
            setEnabled(e.target.checked);
            setStatus(null);
          }}
          data-testid="ssi-terminal-enabled"
        />
        Надсилати оплату карткою на термінал
      </label>

      <div className="mt-3 grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
        <label className="flex flex-col gap-1 text-[13px] text-sq-secondary">
          IP-адреса термінала
          <input
            className="sq-input"
            inputMode="decimal"
            placeholder="192.168.1.50"
            value={host}
            onChange={(e) => {
              touched.current = true;
              setHost(e.target.value);
              setStatus(null);
            }}
            data-testid="ssi-terminal-host"
          />
        </label>
        <label className="flex flex-col gap-1 text-[13px] text-sq-secondary">
          Порт
          <input
            className="sq-input tabular-nums"
            inputMode="numeric"
            value={port}
            onChange={(e) => {
              touched.current = true;
              setPort(e.target.value.replace(/\D/g, '').slice(0, 5));
              setStatus(null);
            }}
            data-testid="ssi-terminal-port"
          />
        </label>
      </div>
      {hostProblem && (
        <p className="mt-2 text-[13px] text-red-600" data-testid="ssi-terminal-host-problem">
          {hostProblem}
        </p>
      )}

      <label className="mt-3 flex flex-col gap-1 text-[13px] text-sq-secondary">
        Merchant ID — лише якщо на терміналі кілька мерчантів
        <input
          className="sq-input tabular-nums"
          placeholder="порожньо — єдиний мерчант термінала"
          value={merchant}
          onChange={(e) => {
            touched.current = true;
            setMerchant(e.target.value.trim().slice(0, 32));
            setStatus(null);
          }}
          data-testid="ssi-terminal-merchant"
        />
      </label>
      {badMerchant && (
        <p className="mt-2 text-[13px] text-red-600" data-testid="ssi-terminal-merchant-problem">
          {badMerchant}
        </p>
      )}

      <div className="mt-4 flex items-center gap-3 flex-wrap">
        <button
          type="button"
          onClick={() => void save()}
          disabled={!canSave || saving}
          className="pos-btn-primary min-h-11 px-4 rounded-sq text-[15px]"
          data-testid="ssi-terminal-save"
        >
          Зберегти
        </button>
        <button
          type="button"
          onClick={() => void check()}
          disabled={checking || !host.trim() || Boolean(hostProblem) || !portOk}
          className="sq-btn-quiet"
          data-testid="ssi-terminal-check"
        >
          {checking ? 'Перевіряємо…' : 'Перевірити зв’язок'}
        </button>
        {status && (
          <span
            role="status"
            className={`text-[15px] ${status.ok ? 'text-sq-secondary' : 'text-red-600'}`}
            data-testid="ssi-terminal-status"
          >
            {status.text}
          </span>
        )}
      </div>
    </section>
  );
}
