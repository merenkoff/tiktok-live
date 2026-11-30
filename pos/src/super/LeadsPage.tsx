// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components/ui/Page';
import { DownloadLine, Megaphone, RefreshCw, Search } from '../platform/glyphs';
import { superApi, superErrorText, type SuperLeadList, type SuperLeadRow } from './superApi';
import { INTEREST_OPTIONS, STATUS_LABEL, STATUS_ORDER, formatWhen, interestLabel, intentLabel } from './leadLabels';
import { LeadCard } from './LeadCard';
import { FunnelPanel } from './leads/FunnelPanel';
import { NotifyLine } from './leads/NotifyLine';
import { saveBlob } from './lib/download';
import { readLeadParams, writeLeadParams, type LeadListParams } from './lib/leadParams';
import { Button } from './ui/Button';
import { CELL, FIELD, INPUT, ROW, chipClass } from './ui/classes';
import { NoteRow, TableFrame, Th } from './ui/Table';
import { toast } from './ui/toast';

const PAGE = 50;

/**
 * «Ліди» — people who left a phone on the-live.shop (TechDocs/CRM_LEADS.md):
 * who, what they want, where they came from and the «hot» chips, newest
 * activity first. Read only when this section is open; nothing here touches
 * stores. The status chip, the product and the search words live in the
 * address, so the list survives a reload.
 *
 * Since СА7 (TechDocs/POS_SUPER_ADMIN_V2.md) the page opens with the funnel —
 * how the window's leads became shops that sell — and the list can be taken
 * away as a CSV under the same filters. The open card is in the address too
 * (`?lead=`): a Telegram message about a new lead links straight to it.
 */
export function LeadsPage() {
  const [search, setSearch] = useSearchParams();
  const params = useMemo(() => readLeadParams(search), [search]);
  const { status, interest } = params;
  // The box shows every keystroke; the address — and the server — hear of it after a pause.
  const [query, setQuery] = useState(params.q);
  const q = params.q;
  const [list, setList] = useState<SuperLeadList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  // Bumped when a lead changed in a way the funnel counts, so it is read again.
  const [funnelVersion, setFunnelVersion] = useState(0);
  const open = params.lead;
  const location = useLocation();
  const navigate = useNavigate();

  // The view changes in place (`replace`); a card opened from the list is an
  // entry of its own, so «назад» — the phone's back gesture above all, where a
  // Telegram link lands — closes the card instead of leaving «Ліди».
  const patch = useCallback(
    (next: Partial<LeadListParams>, how: 'replace' | 'push' = 'replace') =>
      setSearch(
        writeLeadParams({ ...readLeadParams(search), ...next }),
        how === 'push' ? { state: { leadCard: true } } : { replace: true, state: location.state }
      ),
    [search, setSearch, location.state]
  );
  const openLead = (id: number) => patch({ lead: id }, 'push');
  // A card this page pushed goes back the way it came; one the address opened (a link) is just closed.
  const closeLead = () => ((location.state as { leadCard?: boolean } | null)?.leadCard ? navigate(-1) : patch({ lead: null }));

  useEffect(() => {
    if (query.trim() === q) return undefined;
    const t = window.setTimeout(() => patch({ q: query }), 300);
    return () => window.clearTimeout(t);
  }, [query, q, patch]);

  const load = useCallback(
    async (offset = 0) => {
      setLoading(true);
      setError(null);
      try {
        const next = await superApi.listLeads({ status: status || undefined, interest, q, limit: PAGE, offset });
        setList((prev) => (offset > 0 && prev ? { ...next, items: [...prev.items, ...next.items] } : next));
      } catch (err) {
        setError(superErrorText(err));
      } finally {
        setLoading(false);
      }
    },
    [status, interest, q]
  );

  useEffect(() => {
    void load(0);
  }, [load]);

  async function exportCsv() {
    setExporting(true);
    try {
      const file = await superApi.exportLeads({ status: status || undefined, interest, q });
      saveBlob(file.blob, file.filename);
      toast(
        file.truncated
          ? `У файлі ${file.rows === null ? 'лише частина' : `перші ${file.rows}`} лідів — усі не вмістились. Звузьте фільтр, щоб забрати решту.`
          : `${file.rows === null ? 'Ліди вивантажено' : `Вивантажено лідів: ${file.rows}`}. Це записано в журналі дій.`
      );
    } catch {
      // The answer was asked for as a file, so a refusal's own words are not readable here.
      toast('Не вдалося вивантажити ліди. Спробуйте ще раз.', { tone: 'error' });
    } finally {
      setExporting(false);
    }
  }

  function replaceRow(row: Pick<SuperLeadRow, 'id' | 'status' | 'note' | 'stores'>) {
    setFunnelVersion((v) => v + 1);
    setList((prev) => {
      if (!prev) return prev;
      const was = prev.items.find((i) => i.id === row.id)?.status;
      // The chips move the lead to its new status at once, not on the next read.
      const counts =
        was && was !== row.status
          ? { ...prev.counts, [was]: prev.counts[was] - 1, [row.status]: prev.counts[row.status] + 1 }
          : prev.counts;
      return {
        ...prev,
        counts,
        items: prev.items.map((i) =>
          i.id === row.id ? { ...i, status: row.status, note: row.note, ...(row.stores ? { stores: row.stores } : {}) } : i
        ),
      };
    });
  }

  const all = list ? STATUS_ORDER.reduce((n, s) => n + list.counts[s], 0) : 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Ліди"
        glyph={Megaphone}
        subtitle="Ті, хто залишив телефон на the-live.shop: що хочуть, звідки прийшли і що робили на сайті до заявки."
        actions={
          <>
            <Button onClick={() => void exportCsv()} disabled={exporting || !list || list.total === 0} title="Список за обраними фільтрами — файлом для Excel">
              <DownloadLine size={20} />
              {exporting ? 'Готую…' : 'CSV'}
            </Button>
            <Button onClick={() => void load(0)} disabled={loading}>
              <RefreshCw size={20} />
              Оновити
            </Button>
          </>
        }
      />

      <FunnelPanel days={params.days} onDays={(days) => patch({ days })} version={funnelVersion} />
      <NotifyLine />

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Статус">
          <StatusChip active={status === ''} onClick={() => patch({ status: '' })} label="Усі" count={all} />
          {STATUS_ORDER.map((s) => (
            <StatusChip key={s} active={status === s} onClick={() => patch({ status: s })} label={STATUS_LABEL[s]} count={list?.counts[s] ?? 0} />
          ))}
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <select aria-label="Інтерес" value={interest} onChange={(e) => patch({ interest: e.target.value })} className={`${FIELD} w-auto`}>
            <option value="">Усі продукти</option>
            {INTEREST_OPTIONS.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
          <div className="relative w-56">
            <Search size={16} className="pointer-events-none absolute left-3 top-[11px] text-sq-muted" />
            <input
              type="search"
              aria-label="Пошук"
              placeholder="Ім’я або телефон"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className={`${INPUT} pl-9`}
            />
          </div>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-[15px] text-sq-danger">
          {error}
        </p>
      )}

      <TableFrame minWidth={900}>
        <thead>
          <tr>
            <Th>Коли</Th>
            <Th>Хто</Th>
            <Th>Що хоче</Th>
            <Th>Звідки</Th>
            <Th>Сигнали</Th>
            <Th right>Заявок</Th>
            <Th>Статус</Th>
          </tr>
        </thead>
        <tbody>
          {list?.items.map((lead) => (
            <tr
              key={lead.id}
              className={`${ROW} cursor-pointer focus:outline-none focus-visible:bg-sq-blue/[0.06]`}
              tabIndex={0}
              onClick={() => openLead(lead.id)}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openLead(lead.id);
                }
              }}
              data-testid={`lead-row-${lead.id}`}
            >
              <td className={`${CELL} whitespace-nowrap text-sq-secondary`}>{formatWhen(lead.last_touch_at)}</td>
              <td className={CELL}>
                <div className="font-semibold text-sq-text">{lead.name ?? '—'}</div>
                <a href={`tel:${lead.phone}`} onClick={(e) => e.stopPropagation()} className="tabular-nums text-sq-blue hover:underline">
                  {lead.phone}
                </a>
              </td>
              <td className={CELL}>
                <div className="text-sq-text">{interestLabel(lead.interest)}</div>
                <div className="text-[13px] text-sq-muted">{intentLabel(lead.last?.intent ?? null)}</div>
              </td>
              <td className={`${CELL} text-sq-text`}>{lead.last?.source ?? '—'}</td>
              <td className={CELL}>
                <div className="flex flex-wrap gap-1">
                  {(lead.last?.signals ?? []).map((s) => (
                    <span key={s} className="rounded-full bg-amber-50 px-2 py-0.5 text-[13px] text-amber-900">
                      {s}
                    </span>
                  ))}
                </div>
              </td>
              <td className={`${CELL} text-right tabular-nums text-sq-secondary`}>{lead.touches}</td>
              <td className={CELL}>
                <div className="whitespace-nowrap">{STATUS_LABEL[lead.status]}</div>
                {(lead.stores ?? []).length > 0 && (
                  <div className="text-[13px] text-sq-muted">{(lead.stores ?? []).map((s) => s.name).join(', ')}</div>
                )}
              </td>
            </tr>
          ))}
          {!list && !error && <NoteRow colSpan={7}>Завантаження…</NoteRow>}
          {list && list.items.length === 0 && <NoteRow colSpan={7}>Лідів за цими умовами немає.</NoteRow>}
        </tbody>
      </TableFrame>

      {list && list.items.length < list.total && (
        <Button disabled={loading} onClick={() => void load(list.items.length)}>
          Показати ще ({list.total - list.items.length})
        </Button>
      )}

      {open != null && <LeadCard id={open} onClose={closeLead} onSaved={replaceRow} />}
    </div>
  );
}

function StatusChip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} className={chipClass(active)}>
      {label} <span className="tabular-nums opacity-70">{count}</span>
    </button>
  );
}
