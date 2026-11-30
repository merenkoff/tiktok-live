// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { type ReactNode, useEffect, useState } from 'react';
import {
  superApi,
  superErrorText,
  type SuperLeadCard,
  type SuperLeadStatus,
  type SuperLeadStore,
  type SuperLeadTouch,
} from './superApi';
import { STATUS_LABEL, STATUS_ORDER, formLabel, formatWhen, interestLabel, intentLabel } from './leadLabels';
import { LeadStores } from './leads/LeadStores';
import { Button } from './ui/Button';
import { INPUT, chipClass } from './ui/classes';
import { Drawer } from './ui/Drawer';

/**
 * One lead: the status and the note the super admin keeps, and every form the
 * person sent with where they came from and what they did before it. Since СА7
 * also the shops the lead turned into (`LeadStores`) — drawn only where the
 * server says which (`stores`; one older than migration 124 says nothing).
 */
export function LeadCard({
  id,
  onClose,
  onSaved,
}: {
  id: number;
  onClose: () => void;
  /** `stores` only when they are what changed — a status or note save says nothing about them. */
  onSaved: (lead: { id: number; status: SuperLeadStatus; note: string; stores?: SuperLeadStore[] }) => void;
}) {
  const [lead, setLead] = useState<SuperLeadCard | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    setLead(null);
    superApi
      .getLead(id)
      .then((card) => {
        if (!alive) return;
        setLead(card);
        setNote(card.note);
      })
      .catch((err) => alive && setError(superErrorText(err)));
    return () => {
      alive = false;
    };
  }, [id]);

  async function save(patch: { status?: SuperLeadStatus; note?: string }) {
    setBusy(true);
    setError(null);
    try {
      const card = await superApi.patchLead(id, patch);
      setLead(card);
      // Only a note save answers for the note: a status tap that returns while
      // the note is being typed must not put the old note back over the draft.
      if (patch.note !== undefined) setNote(card.note);
      onSaved({ id: card.id, status: card.status, note: card.note });
    } catch (err) {
      setError(superErrorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer
      label="Лід"
      title={lead?.name ?? 'Без імені'}
      onClose={onClose}
      subtitle={
        lead && (
          <>
            <a href={`tel:${lead.phone}`} className="tabular-nums text-sq-blue hover:underline">
              {lead.phone}
            </a>
            <span className="mt-0.5 block text-[14px] text-sq-muted">
              {interestLabel(lead.interest)} · заявок: {lead.touches} · перша {formatWhen(lead.created_at)}
            </span>
          </>
        )
      }
    >
      {error && (
        <p role="alert" className="text-[15px] text-sq-danger">
          {error}
        </p>
      )}

        {lead && (
          <>
            <section className="space-y-2">
              <h3 className="sq-section-label">Статус</h3>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Статус ліда">
                {STATUS_ORDER.map((s) => (
                  <button
                    key={s}
                    type="button"
                    disabled={busy}
                    aria-pressed={lead.status === s}
                    onClick={() => lead.status !== s && void save({ status: s })}
                    className={`${chipClass(lead.status === s)} disabled:opacity-60`}
                  >
                    {STATUS_LABEL[s]}
                  </button>
                ))}
              </div>
            </section>

            {lead.stores && (
              <LeadStores
                lead={lead}
                onChanged={(card) => {
                  // The note being typed is not the server's to put back.
                  setLead(card);
                  onSaved({ id: card.id, status: card.status, note: card.note, stores: card.stores ?? [] });
                }}
              />
            )}

            <section className="space-y-2">
              <h3 className="sq-section-label">Нотатка</h3>
              <textarea
                aria-label="Нотатка"
                value={note}
                maxLength={2000}
                rows={3}
                onChange={(e) => setNote(e.target.value)}
                className={INPUT}
                placeholder="Що домовились, коли передзвонити…"
              />
              <Button variant="primary" disabled={busy || note.trim() === lead.note} onClick={() => void save({ note })}>
                Зберегти нотатку
              </Button>
            </section>

            <section className="space-y-3">
              <h3 className="sq-section-label">Заявки</h3>
              {lead.history.map((t) => (
                <TouchCard key={t.id} touch={t} />
              ))}
            </section>
          </>
        )}
    </Drawer>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[9rem_1fr] gap-2 text-[14px]">
      <span className="text-sq-secondary">{label}</span>
      <span className="text-sq-text break-words">{children}</span>
    </div>
  );
}

function originText(t: SuperLeadTouch['journey']['first']): string | null {
  if (!t) return null;
  const parts = [
    t.ref && `з ${t.ref}`,
    t.landing && `на ${t.landing}`,
    t.utm && Object.entries(t.utm).map(([k, v]) => `utm_${k}=${v}`).join(' '),
    t.click && Object.keys(t.click).join(', '),
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

function TouchCard({ touch }: { touch: SuperLeadTouch }) {
  const j = touch.journey;
  const firstOrigin = originText(j.first);
  const lastOrigin = originText(j.last);
  return (
    <div className="space-y-1.5 rounded-card bg-sq-empty/60 p-3.5" data-testid={`lead-touch-${touch.id}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-semibold text-sq-text">{formLabel(touch.form_id)}</span>
        <span className="text-[13px] text-sq-muted">{formatWhen(touch.created_at)}</span>
      </div>
      {touch.signals.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {touch.signals.map((s) => (
            <span key={s} className="rounded-full bg-amber-50 px-2 py-0.5 text-[13px] text-amber-900">
              {s}
            </span>
          ))}
        </div>
      )}
      <Row label="Намір">{intentLabel(touch.intent)}</Row>
      {(touch.product || touch.business) && (
        <Row label="Продукт">
          {interestLabel(touch.business ?? touch.product)}
          {touch.business && touch.product && touch.business !== touch.product
            ? ` (сам обрав; сторінка — ${interestLabel(touch.product)})`
            : ''}
        </Row>
      )}
      {touch.page_path && <Row label="Сторінка">{touch.page_path}</Row>}
      <Row label="Звідки (цей візит)">{touch.source}</Row>
      {touch.first_source !== touch.source && <Row label="Уперше прийшов">{touch.first_source}</Row>}
      {firstOrigin && <Row label="Перший дотик">{firstOrigin}</Row>}
      {lastOrigin && lastOrigin !== firstOrigin && <Row label="Останній дотик">{lastOrigin}</Row>}
      {(j.visits || touch.days_to_lead != null) && (
        <Row label="Візити">
          {j.visits ?? 1}
          {touch.days_to_lead != null ? ` · днів до заявки: ${touch.days_to_lead}` : ''}
          {j.device ? ` · ${j.device === 'mobile' ? 'телефон' : 'комп’ютер'}` : ''}
        </Row>
      )}
      {j.ctas && j.ctas.length > 0 && <Row label="Кнопки">{j.ctas.map((c) => c.id).join(' → ')}</Row>}
      {j.pages && j.pages.length > 0 && <Row label="Сторінки">{j.pages.map((p) => p.p).join(' → ')}</Row>}
    </div>
  );
}
