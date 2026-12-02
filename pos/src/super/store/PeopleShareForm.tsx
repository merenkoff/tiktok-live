// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useState } from 'react';
import { SectionHead } from '../../components/ui/Page';
import { superApi, superErrorText, type SuperPeopleShare } from '../superApi';
import { Button } from '../ui/Button';
import { INPUT } from '../ui/classes';
import { Field } from '../ui/Field';
import { toast } from '../ui/toast';

const KYIV = new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/**
 * «Гості → база людей транспорту» of one store (TechDocs/POS_PEOPLE_SHARE.md).
 *
 * Its own section with its own save, apart from the modules' draft: the switch
 * is the operator's word that the store's house rules tell guests they take
 * part in its promotions, and it is written at once, journalled as
 * `store.people`. A server older than migration 135 answers 404 and the
 * section is not shown.
 */
export function PeopleShareForm({ storeId }: { storeId: number }) {
  // `undefined` — reading; `null` — the server has no such switch.
  const [view, setView] = useState<SuperPeopleShare | null | undefined>(undefined);
  const [share, setShare] = useState(false);
  const [city, setCity] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    superApi
      .peopleShare(storeId)
      .then((next) => {
        if (!live) return;
        setView(next);
        setShare(next.people_share);
        setCity(next.people_city ?? '');
      })
      .catch(() => live && setView(null));
    return () => {
      live = false;
    };
  }, [storeId]);

  if (view === undefined || view === null) return null;

  const cityValid = city.trim() === '' || /^[A-Za-z]{2,40}$/.test(city.trim());
  const dirty = share !== view.people_share || city.trim() !== (view.people_city ?? '');

  async function save() {
    setBusy(true);
    setError('');
    try {
      const next = await superApi.setPeopleShare(storeId, { people_share: share, people_city: city.trim() || null });
      setView(next);
      setShare(next.people_share);
      setCity(next.people_city ?? '');
      toast(next.people_share ? 'Гості закладу йдуть у базу людей.' : 'Передачу гостей вимкнено.');
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-10 space-y-3" data-testid="people-share">
      <SectionHead title="Гості → база людей транспорту" />
      <label className="flex max-w-3xl cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          checked={share}
          onChange={(e) => setShare(e.target.checked)}
          className="mt-1 h-4 w-4 shrink-0 accent-[rgb(var(--sq-blue-rgb))]"
        />
        <span className="text-[15px] text-sq-text">
          Ставити гостю QR-меню мітку (cookie) і передавати відкриття меню, замовлення гостей, клієнтів каси з номером,
          продажі клієнтам і онлайн-замовлення в базу людей malin.kiev.ua.
          <span className="mt-0.5 block text-[14px] text-sq-muted">
            Вмикайте лише закладу, у правилах якого гостю сказано про участь в акціях. Номери йдуть лише з моменту
            ввімкнення. Гість на сторінці нічого не бачить.
          </span>
        </span>
      </label>
      <Field label="Місто латиницею" hint="Як у базі людей: Malyn, Korosten, Zhytomyr" invalid={!cityValid} className="max-w-xs">
        <input className={INPUT} value={city} onChange={(e) => setCity(e.target.value)} placeholder="Malyn" />
      </Field>
      <p className="text-[14px] text-sq-secondary">
        {view.people_share && view.people_share_at ? `Увімкнено з ${KYIV.format(new Date(view.people_share_at))}. ` : ''}
        Гостей з міткою за 30 днів: {view.guests_30d}.
        {!view.export_configured && ' Сервер ще не налаштований на відправку (немає PEOPLE_INGEST_URL або PEOPLE_INGEST_SECRET): мітки збираються, але нікуди не йдуть.'}
      </p>
      {error && <p className="text-[14px] text-sq-danger">{error}</p>}
      <Button variant="primary" disabled={!dirty || !cityValid || busy} onClick={() => void save()}>
        {busy ? 'Зберігаю…' : 'Зберегти'}
      </Button>
    </section>
  );
}
