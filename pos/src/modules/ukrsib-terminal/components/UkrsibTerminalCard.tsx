// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useState } from 'react';
import { CreditCard } from '@pos/platform/ui';
import type { HardwareCardProps } from '@host/modules/types';
import {
  BPOS_DEFAULT_PORT,
  EMPTY_BPOS_SETTINGS,
  bposHostProblem,
  checkBposTerminal,
  loadBposSettings,
  saveBposSettings,
  type BposTerminalSettings,
} from '../lib/bposTerminal';
import { UKRSIB_BANK } from '../lib/ukrsib';

const CHECKBOX = 'w-5 h-5 shrink-0 accent-[rgb(var(--sq-blue-rgb))]';

/**
 * «Платіжний термінал Укрсиббанку» on «Обладнання» — the host's `hardware.Card`
 * slot (TechDocs/POS_CARD_TERMINAL_UKRSIBBANK.md): the Ingenico terminal's
 * address on this computer's network. Once it is on, «Картка» on the payment
 * screen sends the sum to the terminal.
 */
export default function UkrsibTerminalCard({ className }: HardwareCardProps) {
  const bank = UKRSIB_BANK;
  const [saved, setSaved] = useState<BposTerminalSettings>(EMPTY_BPOS_SETTINGS);
  const [enabled, setEnabled] = useState(false);
  const [host, setHost] = useState('');
  const [port, setPort] = useState(String(BPOS_DEFAULT_PORT));
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    void loadBposSettings(bank).then((s) => {
      setSaved(s);
      setEnabled(s.enabled);
      setHost(s.host);
      setPort(String(s.port));
    });
  }, [bank]);

  const portNumber = Number(port);
  const portOk = Number.isInteger(portNumber) && portNumber > 0 && portNumber < 65536;
  const hostProblem = host.trim() ? bposHostProblem(host) : null;
  const draft: BposTerminalSettings = { enabled, host: host.trim(), port: portOk ? portNumber : BPOS_DEFAULT_PORT };
  const dirty = draft.enabled !== saved.enabled || draft.host !== saved.host || draft.port !== saved.port;
  const canSave = dirty && portOk && (!enabled || !bposHostProblem(host));

  async function save() {
    await saveBposSettings(bank, draft);
    setSaved(draft);
    setStatus({ ok: true, text: draft.enabled ? 'Збережено — оплата карткою піде на термінал' : 'Збережено — термінал вимкнено' });
  }

  async function check() {
    setChecking(true);
    setStatus(null);
    const result = await checkBposTerminal(draft);
    setChecking(false);
    setStatus(
      result.ok
        ? { ok: true, text: `Термінал на зв’язку${result.name ? ` · ${result.name}` : ''}` }
        : { ok: false, text: `Немає зв’язку: ${result.message}` }
    );
  }

  return (
    <section className={className} data-testid="ukrsib-terminal">
      <div className="flex items-start gap-3">
        <CreditCard size={28} className="shrink-0" />
        <div className="min-w-0">
          <h2 className="text-[17px] font-semibold text-sq-heading">Платіжний термінал Укрсиббанку</h2>
          <p className="text-[15px] text-sq-secondary">
            Термінал Ingenico по Ethernet або Wi-Fi за протоколом B-POS Light: каса сама надсилає суму, покупець
            прикладає картку, чек банку друкує термінал. Протокол і порт (2000 або 2100) налаштовує банк — 0 800 500 017.
            Адреса термінала береться з роутера (DHCP), тож закріпіть її на роутері, щоб вона не змінювалась.
          </p>
        </div>
      </div>

      <label className="mt-4 min-h-11 flex items-center gap-3 text-[15px] text-sq-text">
        <input
          type="checkbox"
          className={CHECKBOX}
          checked={enabled}
          onChange={(e) => {
            setEnabled(e.target.checked);
            setStatus(null);
          }}
          data-testid="ukrsib-terminal-enabled"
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
              setHost(e.target.value);
              setStatus(null);
            }}
            data-testid="ukrsib-terminal-host"
          />
        </label>
        <label className="flex flex-col gap-1 text-[13px] text-sq-secondary">
          Порт
          <input
            className="sq-input tabular-nums"
            inputMode="numeric"
            value={port}
            onChange={(e) => {
              setPort(e.target.value.replace(/\D/g, '').slice(0, 5));
              setStatus(null);
            }}
            data-testid="ukrsib-terminal-port"
          />
        </label>
      </div>
      {hostProblem && (
        <p className="mt-2 text-[13px] text-red-600" data-testid="ukrsib-terminal-host-problem">
          {hostProblem}
        </p>
      )}

      <div className="mt-4 flex items-center gap-3 flex-wrap">
        <button
          type="button"
          onClick={() => void save()}
          disabled={!canSave}
          className="pos-btn-primary min-h-11 px-4 rounded-sq text-[15px]"
          data-testid="ukrsib-terminal-save"
        >
          Зберегти
        </button>
        <button
          type="button"
          onClick={() => void check()}
          disabled={checking || !host.trim() || Boolean(hostProblem) || !portOk}
          className="sq-btn-quiet"
          data-testid="ukrsib-terminal-check"
        >
          {checking ? 'Перевіряємо…' : 'Перевірити зв’язок'}
        </button>
        {status && (
          <span
            role="status"
            className={`text-[15px] ${status.ok ? 'text-sq-secondary' : 'text-red-600'}`}
            data-testid="ukrsib-terminal-status"
          >
            {status.text}
          </span>
        )}
      </div>
    </section>
  );
}
