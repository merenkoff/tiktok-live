// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/crm/export.ts — the leads as a table a spreadsheet opens
// (TechDocs/CRM_LEADS.md, L4).
//
// The same rows the list shows, under the same filters, as CSV for the Excel a
// Ukrainian office has: `;` between cells (its list separator), CRLF between
// rows and a byte-order mark, without which Excel reads UTF-8 Cyrillic as
// mojibake.
//
// A cell is text and stays text: one that starts like a formula (`=`, `+`,
// `-`, `@`, a tab) gets an apostrophe in front, so a name typed into the site's
// form cannot run in the spreadsheet of whoever opens the export — and a phone,
// which starts with `+`, is not turned into a number that loses its plus.
//
// It hands out every phone at once, so the route that serves it leaves a row in
// the journal with how many — the one read of the super admin that does.

import { type LeadFilter, type LeadRow, listLeads } from './leads.service.js';

/** No export is longer than this; the answer says when it was cut. */
export const EXPORT_MAX_ROWS = 5000;
const PAGE = 200;
/** The byte-order mark Excel needs to read UTF-8 — spelled by its code so no editor loses it. */
const BOM = String.fromCharCode(0xfeff);

const STATUS_WORD: Record<string, string> = {
  new: 'Новий',
  contacted: 'Зв’язались',
  demo: 'Демо',
  client: 'Клієнт',
  lost: 'Відмова',
};

const INTEREST_WORD: Record<string, string> = {
  pos: 'Каса (загалом)',
  odyah: 'Одяг',
  kvity: 'Квіти',
  kafe: 'Кафе',
  restoran: 'Ресторан',
  produkty: 'Продукти',
  live: 'TikTok LIVE',
  other: 'Інше',
};

const INTENT_WORD: Record<string, string> = {
  demo: 'Демо',
  waitlist: 'У список очікування',
  question: 'Питання',
  callback: 'Передзвонити',
  'live-trial': 'Спробувати LIVE',
};

/** One cell: never a formula, quoted when it holds a separator, a quote or a line break. */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** «30.11.2026 14:05» on Kyiv's clock — what a spreadsheet shows as it is. */
function when(iso: string): string {
  return new Date(iso)
    .toLocaleString('uk-UA', {
      timeZone: 'Europe/Kyiv',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
    .replace(',', '');
}

export const EXPORT_COLUMNS = [
  'Остання заявка',
  'Перша заявка',
  'Ім’я',
  'Телефон',
  'Статус',
  'Що хоче',
  'Намір',
  'Звідки (останній візит)',
  'Уперше прийшов',
  'Сигнали',
  'Заявок',
  'Днів до заявки',
  'Форма',
  'Сторінка',
  'Магазини',
  'Нотатка',
] as const;

export function leadCsvRow(lead: LeadRow): string[] {
  const last = lead.last;
  return [
    when(lead.last_touch_at),
    when(lead.created_at),
    lead.name ?? '',
    lead.phone,
    STATUS_WORD[lead.status] ?? lead.status,
    lead.interest ? (INTEREST_WORD[lead.interest] ?? lead.interest) : '',
    last?.intent ? (INTENT_WORD[last.intent] ?? last.intent) : '',
    last?.source ?? '',
    last?.first_source ?? '',
    (last?.signals ?? []).join(', '),
    String(lead.touches),
    last?.days_to_lead == null ? '' : String(last.days_to_lead),
    last?.form_id ?? '',
    last?.page_path ?? '',
    lead.stores.map((s) => `${s.name} (${s.slug})`).join(', '),
    lead.note,
  ];
}

export interface LeadExport {
  csv: string;
  rows: number;
  /** More leads matched than one export holds. */
  truncated: boolean;
}

/** The list under `filter`, whole — every page of it, up to `EXPORT_MAX_ROWS`. */
export async function exportLeads(filter: LeadFilter = {}): Promise<LeadExport> {
  const lines: string[] = [EXPORT_COLUMNS.map(csvCell).join(';')];
  let rows = 0;
  let total = 0;
  for (let offset = 0; offset < EXPORT_MAX_ROWS; offset += PAGE) {
    const page = await listLeads({ status: filter.status, interest: filter.interest, q: filter.q, limit: PAGE, offset });
    total = page.total;
    for (const lead of page.items) {
      if (rows >= EXPORT_MAX_ROWS) break;
      lines.push(leadCsvRow(lead).map(csvCell).join(';'));
      rows += 1;
    }
    if (page.items.length < PAGE) break;
  }
  return { csv: `${BOM}${lines.join('\r\n')}\r\n`, rows, truncated: total > rows };
}
