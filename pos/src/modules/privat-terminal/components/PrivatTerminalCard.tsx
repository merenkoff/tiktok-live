// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useRef, useState } from 'react';
import { CreditCard } from '@pos/platform/ui';
import type { HardwareCardProps } from '@host/modules/types';
import {
  EMPTY_PRIVAT_SETTINGS,
  PRIVAT_DEFAULT_PORT,
  checkPrivatTerminal,
  loadPrivatSettings,
  privatHostProblem,
  savePrivatSettings,
  type PrivatTerminalSettings,
} from '../lib/privatTerminal';

const CHECKBOX = 'w-5 h-5 shrink-0 accent-[rgb(var(--sq-blue-rgb))]';

/**
 * «Платіжний термінал ПриватБанку» on «Обладнання» — the host's `hardware.Card`
 * slot (platform 27, TechDocs/POS_CARD_TERMINAL_PRIVATBANK.md): the Android
 * terminal's address on this computer's network. Once it is on, «Картка» on
 * the payment screen sends the sum to the terminal.
 */
export default function PrivatTerminalCard({ className }: HardwareCardProps) {
  const [saved, setSaved] = useState<PrivatTerminalSettings>(EMPTY_PRIVAT_SETTINGS);
  const [enabled, setEnabled] = useState(false);
  const [host, setHost] = useState('');
  const [port, setPort] = useState(String(PRIVAT_DEFAULT_PORT));
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [checking, setChecking] = useState(false);

  const [saving, setSaving] = useState(false);
  // Set by the first keystroke: what was read from the device must not land over typing.
  const touched = useRef(false);

  useEffect(() => {
    let gone = false;
    loadPrivatSettings()
      .then((s) => {
        if (gone) return;
        setSaved(s);
        if (touched.current) return;
        setEnabled(s.enabled);
        setHost(s.host);
        setPort(String(s.port));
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
  const hostProblem = host.trim() ? privatHostProblem(host) : null;
  const draft: PrivatTerminalSettings = { enabled, host: host.trim(), port: portOk ? portNumber : PRIVAT_DEFAULT_PORT };
  const dirty = draft.enabled !== saved.enabled || draft.host !== saved.host || draft.port !== saved.port;
  const canSave = dirty && portOk && (!enabled || !privatHostProblem(host));

  async function save() {
    setSaving(true);
    try {
      await savePrivatSettings(draft);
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
    const result = await checkPrivatTerminal(draft);
    setChecking(false);
    setStatus(
      result.ok
        ? { ok: true, text: `Термінал на зв’язку${result.name ? ` · ${result.name}` : ''}` }
        : { ok: false, text: `Немає зв’язку: ${result.message}` }
    );
  }

  return (
    <section className={className} data-testid="privat-terminal">
      <div className="flex items-start gap-3">
        <CreditCard size={28} className="shrink-0" />
        <div className="min-w-0">
          <h2 className="text-[17px] font-semibold text-sq-heading">Платіжний термінал ПриватБанку</h2>
          <p className="text-[15px] text-sq-secondary">
            Android-термінал (PAX, Newland, Castles) у режимі «Касове суміщення» по Wi-Fi: каса сама надсилає суму,
            покупець прикладає картку, чек банку друкує термінал. Режим вмикає банк — 0 800 500 030; IP-адресу видно
            в меню термінала «Касове суміщення».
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
          data-testid="privat-terminal-enabled"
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
            data-testid="privat-terminal-host"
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
            data-testid="privat-terminal-port"
          />
        </label>
      </div>
      {hostProblem && (
        <p className="mt-2 text-[13px] text-red-600" data-testid="privat-terminal-host-problem">
          {hostProblem}
        </p>
      )}

      <div className="mt-4 flex items-center gap-3 flex-wrap">
        <button
          type="button"
          onClick={() => void save()}
          disabled={!canSave || saving}
          className="pos-btn-primary min-h-11 px-4 rounded-sq text-[15px]"
          data-testid="privat-terminal-save"
        >
          Зберегти
        </button>
        <button
          type="button"
          onClick={() => void check()}
          disabled={checking || !host.trim() || Boolean(hostProblem) || !portOk}
          className="sq-btn-quiet"
          data-testid="privat-terminal-check"
        >
          {checking ? 'Перевіряємо…' : 'Перевірити зв’язок'}
        </button>
        {status && (
          <span
            role="status"
            className={`text-[15px] ${status.ok ? 'text-sq-secondary' : 'text-red-600'}`}
            data-testid="privat-terminal-status"
          >
            {status.text}
          </span>
        )}
      </div>
    </section>
  );
}
