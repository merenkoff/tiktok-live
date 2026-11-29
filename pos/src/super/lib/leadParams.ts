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
}

const STATUSES: readonly SuperLeadStatus[] = ['new', 'contacted', 'demo', 'client', 'lost'];

export function readLeadParams(search: URLSearchParams): LeadListParams {
  const status = search.get('status') ?? '';
  return {
    status: (STATUSES as readonly string[]).includes(status) ? (status as SuperLeadStatus) : '',
    interest: search.get('interest') ?? '',
    q: search.get('q') ?? '',
  };
}

/** The query string of a view, `''` for «everything». */
export function writeLeadParams(params: LeadListParams): string {
  const out = new URLSearchParams();
  if (params.status) out.set('status', params.status);
  if (params.interest) out.set('interest', params.interest);
  if (params.q.trim()) out.set('q', params.q.trim());
  return out.toString();
}
