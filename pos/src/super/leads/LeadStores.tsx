// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { NewStoreDialog } from '../NewStoreDialog';
import { storeLine } from '../lib/leadFunnel';
import { handoverPasswordText } from '../lib/storeGroups';
import { SUPER_STORES } from '../shell/nav';
import { useKitchenNetwork } from '../shell/useKitchenNetwork';
import { useSuperStores } from '../shell/useSuperStores';
import { superApi, superErrorText, type SuperLeadCard, type SuperStoreRow } from '../superApi';
import { Button } from '../ui/Button';
import { FIELD } from '../ui/classes';
import { useConfirm } from '../ui/useConfirm';

/**
 * «Магазин» on a lead's card (TechDocs/POS_SUPER_ADMIN_V2.md, СА7): the shops
 * this lead turned into, and the two ways to make one — «Відкрити магазин»,
 * the «Новий магазин» form with what the lead already said filled in, and
 * «Прив’язати наявний» for a shop opened before anyone tied it to its lead.
 * Either makes the lead a client; the days from one to the other are what the
 * funnel above the list counts.
 *
 * A store's line is a name and two dates — when it was opened and when it sold
 * first — never what it sold.
 */
export function LeadStores({ lead, onChanged }: { lead: SuperLeadCard; onChanged: (card: SuperLeadCard) => void }) {
  const stores = useSuperStores((s) => s.stores);
  const load = useSuperStores((s) => s.load);
  const upsert = useSuperStores((s) => s.upsert);
  const [creating, setCreating] = useState(false);
  const [picking, setPicking] = useState(false);
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [handover, setHandover] = useState<{ store: SuperStoreRow; login: string } | null>(null);
  const [confirm, confirmSheet] = useConfirm();

  useEffect(() => {
    void load();
  }, [load]);

  const linked = useMemo(() => lead.stores ?? [], [lead.stores]);
  // A demo is opened to be looked at, not by a client: linked to a lead it would
  // make the person a client whose «перший чек» is a visitor's. The funnel
  // leaves demos out for the same reason. (A store of another lead's is the
  // server's to refuse, by name.)
  const free = useMemo(
    () =>
      (stores ?? [])
        .filter((s) => s.status !== 'demo' && !linked.some((l) => l.id === s.id))
        .sort((a, b) => a.name.localeCompare(b.name, 'uk')),
    [stores, linked]
  );

  async function run(act: () => Promise<SuperLeadCard>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      onChanged(await act());
      return true;
    } catch (err) {
      setError(superErrorText(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function link() {
    if (!pick) return;
    if (await run(() => superApi.linkLeadStore(lead.id, Number(pick)))) {
      setPick('');
      setPicking(false);
    }
  }

  async function unlink(store: { id: number; name: string }) {
    // What the server does (`unlinkLeadStore`): the last link undone puts the
    // person back where they were before it; with other stores they stay a client.
    const last = linked.length === 1;
    const yes = await confirm({
      title: `Відв’язати «${store.name}» від цього ліда?`,
      message: last
        ? 'Магазин лишається як є. Якщо клієнтом лід зробила саме ця прив’язка, він повернеться до статусу, який мав до неї, і воронка перестане рахувати його клієнтом.'
        : 'Магазин лишається як є. Інші магазини ліда — теж, тож він лишається клієнтом.',
      confirmLabel: 'Відв’язати',
      tone: 'danger',
    });
    if (yes) await run(() => superApi.unlinkLeadStore(lead.id, store.id));
  }

  return (
    <section className="space-y-2" data-testid="lead-stores">
      <h3 className="sq-section-label">Магазин</h3>

      {linked.length === 0 && <p className="text-[14px] text-sq-secondary">Ще не клієнт: магазину для цього ліда немає.</p>}
      {linked.length > 0 && (
        <ul className="space-y-2">
          {linked.map((s) => (
            <li key={s.id} className="flex items-start gap-3 rounded-card bg-sq-empty/60 px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <Link to={`${SUPER_STORES}/${s.id}`} className="font-semibold text-sq-blue hover:underline">
                  {s.name}
                </Link>{' '}
                <span className="font-mono text-[13px] text-sq-muted">{s.slug}</span>
                <div className="text-[14px] text-sq-secondary">{storeLine(s)}</div>
              </div>
              <Button variant="dangerLink" size="sm" disabled={busy} onClick={() => void unlink(s)}>
                Відв’язати
              </Button>
            </li>
          ))}
        </ul>
      )}

      {handover && (
        <div role="status" className="space-y-1 rounded-card bg-sq-success/10 px-3.5 py-3 text-[14px] text-sq-text">
          <p className="font-semibold">Магазин «{handover.store.name}» відкрито.</p>
          <p className="text-sq-secondary">
            Передайте власнику: адреса <span className="font-mono text-sq-text">{window.location.host}</span>, код магазину{' '}
            <span className="font-mono text-sq-text">{handover.store.slug}</span>, логін{' '}
            <span className="font-mono text-sq-text">{handover.login}</span>. {handoverPasswordText(handover.store)}
          </p>
        </div>
      )}

      {error && (
        <p role="alert" className="text-[14px] text-sq-danger">
          {error}
        </p>
      )}

      {picking ? (
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Наявний магазин" value={pick} onChange={(e) => setPick(e.target.value)} className={`${FIELD} min-w-0 flex-1`}>
            <option value="">Оберіть магазин…</option>
            {free.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.slug}
              </option>
            ))}
          </select>
          <Button variant="primary" disabled={!pick || busy} onClick={() => void link()}>
            Прив’язати
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              setPicking(false);
              setPick('');
            }}
          >
            Скасувати
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button variant={linked.length === 0 ? 'primary' : 'quiet'} disabled={busy || !stores} onClick={() => setCreating(true)}>
            {linked.length === 0 ? 'Відкрити магазин' : 'Відкрити ще один'}
          </Button>
          <Button disabled={busy || !stores} onClick={() => setPicking(true)}>
            Прив’язати наявний
          </Button>
        </div>
      )}

      {creating && stores && (
        <NewStoreDialog
          stores={stores}
          lead={{ id: lead.id, name: lead.name, interest: lead.interest }}
          onClose={() => setCreating(false)}
          onCreated={(store, login, leadLinked) => {
            upsert(store);
            // A new place that cooks is one the linking wizard may offer.
            useKitchenNetwork.getState().stale();
            setCreating(false);
            setHandover({ store, login });
            // The server linked the store as it made it: read the lead as it stands now.
            void run(() => superApi.getLead(lead.id)).then(() => {
              // …or it made the store and not the link: the store is real, so say what is left to do.
              if (leadLinked === false) {
                setError(`Магазин «${store.name}» відкрито, але прив’язати його до цього ліда не вдалося. Натисніть «Прив’язати наявний» і оберіть його.`);
              }
            });
          }}
        />
      )}
      {confirmSheet}
    </section>
  );
}
