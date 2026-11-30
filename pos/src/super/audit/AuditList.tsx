// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  actionText,
  actionTone,
  changeWords,
  moreChanges,
  supportFieldsText,
  supportVisitText,
  type AuditNames,
} from '../lib/auditWords';
import { SUPER_STORES } from '../shell/nav';
import type { SuperAuditRow } from '../superApi';
import { Button } from '../ui/Button';
import { Pill } from '../ui/Pill';

/** How many changed fields a row shows before «ще N змін». */
const SHOWN = 5;

const when = (iso: string): string =>
  new Date(iso).toLocaleString('uk-UA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/**
 * Rows of the super admin's journal (СА5), newest first: what was done, to
 * which store and module, what it changed, why and from where. The same list
 * on the journal's own page and under a store's card.
 */
export function AuditList({
  rows,
  names,
  hideStoreId,
}: {
  rows: SuperAuditRow[];
  names: AuditNames;
  /** On a store's own page the store is not named in each of its rows. */
  hideStoreId?: number;
}) {
  return (
    <ul className="divide-y divide-sq-divider/70 rounded-card border border-sq-divider/70 bg-white" data-testid="audit-list">
      {rows.map((row) => (
        <AuditItem key={row.id} row={row} names={names} hideStoreId={hideStoreId} />
      ))}
    </ul>
  );
}

function AuditItem({ row, names, hideStoreId }: { row: SuperAuditRow; names: AuditNames; hideStoreId?: number }) {
  const [open, setOpen] = useState(false);
  const tone = actionTone(row.action);
  const stores = row.store_ids.filter((id) => id !== hideStoreId);
  const shown = open ? row.changes : row.changes.slice(0, SHOWN);
  const hidden = row.changes.length - shown.length;
  const visit = supportVisitText(row);
  const fields = supportFieldsText(row);

  return (
    <li className="space-y-1.5 px-3.5 py-2.5" data-testid={`audit-${row.id}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px]">
        <span className="w-28 shrink-0 text-[13px] tabular-nums text-sq-muted">{when(row.created_at)}</span>
        {tone === 'neutral' ? (
          <span className="font-semibold text-sq-text">{actionText(row)}</span>
        ) : (
          <Pill tone={tone} wrap>
            {actionText(row)}
          </Pill>
        )}
        {stores.map((id) => {
          const name = names.store(id);
          return name ? (
            <Link key={id} to={`${SUPER_STORES}/${id}`} className="text-sq-blue hover:underline">
              {name}
            </Link>
          ) : (
            <span key={id} className="text-sq-muted">
              магазин #{id}
            </span>
          );
        })}
        {row.module_id && (
          <Link to={`/super/modules/${row.module_id}`} className="text-sq-secondary hover:text-sq-blue hover:underline">
            {names.module(row.module_id) ?? row.module_id}
          </Link>
        )}
      </div>

      {shown.length > 0 && (
        <ul className="space-y-0.5 pl-0 text-[14px] sm:pl-[124px]">
          {shown.map((change) => {
            const words = changeWords(change, names, row.action);
            return (
              <li key={change.field} className="break-words">
                <span className="text-sq-secondary">{words.label}:</span> <span className="text-sq-text">{words.text}</span>
              </li>
            );
          })}
        </ul>
      )}
      {(hidden > 0 || open) && row.changes.length > SHOWN && (
        <div className="pl-0 sm:pl-[124px]">
          <Button variant="link" size="sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? 'Згорнути' : moreChanges(hidden)}
          </Button>
        </div>
      )}

      {fields && (
        <p className="break-words pl-0 text-[14px] sm:pl-[124px]">
          <span className="text-sq-secondary">Поля:</span> <span className="font-mono text-[13px] text-sq-text">{fields}</span>
        </p>
      )}
      {row.reason && (
        <p className="pl-0 text-[14px] text-sq-text sm:pl-[124px]">
          <span className="text-sq-secondary">Причина:</span> {row.reason}
        </p>
      )}
      {(row.ip || row.session || visit) && (
        <p className="pl-0 font-mono text-[12px] text-sq-muted sm:pl-[124px]">
          {[row.ip, row.session ? `вхід ${row.session}` : null, visit].filter(Boolean).join(' · ')}
        </p>
      )}
    </li>
  );
}
