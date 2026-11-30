// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useState } from 'react';
import { superApi, superErrorText } from '../superApi';
import { Button } from '../ui/Button';
import { toast } from '../ui/toast';

/**
 * One line under the funnel: whether the server tells a Telegram chat about a
 * new lead, and a button that proves it (TechDocs/CRM_LEADS.md, L4). The bot
 * and the chat are the server's environment — nothing is typed here; the line
 * only says what to set when it is not. Draws nothing on a server that has no
 * such route.
 */
export function NotifyLine() {
  const [state, setState] = useState<{ configured: boolean; with_phone: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    superApi
      .leadNotify()
      .then((s) => alive && setState(s))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  if (!state) return null;

  async function test() {
    setBusy(true);
    try {
      await superApi.testLeadNotify();
      toast('Тестове повідомлення надіслано — перевірте чат.');
    } catch (err) {
      toast(superErrorText(err), { tone: 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-[14px] text-sq-secondary" data-testid="lead-notify">
      {state.configured ? (
        <>
          <span>
            Telegram про нову заявку: увімкнено
            {state.with_phone ? ', з телефоном у повідомленні' : ' — без телефону, з посиланням на картку'}.
          </span>
          <Button variant="link" size="sm" disabled={busy} onClick={() => void test()}>
            {busy ? 'Надсилаю…' : 'Надіслати тест'}
          </Button>
        </>
      ) : (
        <span>
          Telegram про нову заявку: не налаштовано. Задайте на сервері <span className="font-mono text-sq-text">OPS_TELEGRAM_BOT_TOKEN</span> і{' '}
          <span className="font-mono text-sq-text">OPS_TELEGRAM_CHAT_ID</span>.
        </span>
      )}
    </p>
  );
}
