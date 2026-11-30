// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// «Ліди»: the status chip, the product and the search words in the address —
// `?status=demo&interest=kafe&q=олена` — so the list a salesperson was working
// through survives a reload and can be sent to a colleague as a link.

import type { SuperLeadStatus } from '../superApi';

export interface LeadListParams {
  status: SuperLeadStatus | '';
  interest: string;
  q: string;
  /** The funnel's window in days — one of `FUNNEL_WINDOWS`. */
  days: number;
  /** The lead whose card is open — a Telegram message links straight to it. */
  lead: number | null;
}

/** The windows the funnel offers, and the one it opens on. */
export const FUNNEL_WINDOWS = [30, 90, 365] as const;
export const DEFAULT_WINDOW = 90;

const STATUSES: readonly SuperLeadStatus[] = ['new', 'contacted', 'demo', 'client', 'lost'];

export function readLeadParams(search: URLSearchParams): LeadListParams {
  const status = search.get('status') ?? '';
  return {
    status: (STATUSES as readonly string[]).includes(status) ? (status as SuperLeadStatus) : '',
    interest: search.get('interest') ?? '',
    q: search.get('q') ?? '',
    days: (FUNNEL_WINDOWS as readonly number[]).includes(Number(search.get('days'))) ? Number(search.get('days')) : DEFAULT_WINDOW,
    lead: /^[1-9]\d{0,11}$/.test(search.get('lead') ?? '') ? Number(search.get('lead')) : null,
  };
}

/** The query string of a view, `''` for «everything». */
export function writeLeadParams(params: LeadListParams): string {
  const out = new URLSearchParams();
  if (params.status) out.set('status', params.status);
  if (params.interest) out.set('interest', params.interest);
  if (params.q.trim()) out.set('q', params.q.trim());
  if (params.days !== DEFAULT_WINDOW) out.set('days', String(params.days));
  if (params.lead !== null) out.set('lead', String(params.lead));
  return out.toString();
}
