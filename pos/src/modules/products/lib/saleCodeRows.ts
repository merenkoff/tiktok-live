// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The card's «Коди продажу» as rows (track ЕФ, ЕФ1, TechDocs/POS_LIVE_DESK.md
// §5.1): a code names a set of the card's variants — the whole model, one
// colour (the owner's П1: the default, a row per colour), or one variant.
// Pure: what the server sent becomes rows, rows become the body of
// `PUT /products/:id/sale-codes`.

export interface StoredSaleCode {
  code: string;
  filter: Record<string, string>;
}

export interface CodeVariant {
  id: number;
  label: string;
  attributes: Record<string, unknown>;
}

export type CodeScope =
  | { kind: 'model' }
  | { kind: 'colour'; colour: string }
  | { kind: 'variant'; variantId: number }
  | { kind: 'custom'; filter: Record<string, string> };

export interface CodeRow {
  /** Stable within the page, for React keys. */
  key: string;
  scope: CodeScope;
  /** As typed; the server folds it. */
  code: string;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** The card's colours in the order its variants list them. */
export function coloursOf(variants: readonly CodeVariant[]): string[] {
  const out: string[] = [];
  for (const v of variants) {
    const c = str(v.attributes.color);
    if (c && !out.includes(c)) out.push(c);
  }
  return out;
}

function sameFilter(a: Record<string, string>, b: Record<string, unknown>): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b).filter((k) => str(b[k]) !== null);
  return keysA.length === keysB.length && keysA.every((k) => str(b[k]) === a[k]);
}

export function scopeOf(filter: Record<string, string>, variants: readonly CodeVariant[]): CodeScope {
  const keys = Object.keys(filter);
  if (keys.length === 0) return { kind: 'model' };
  if (keys.length === 1 && keys[0] === 'color') return { kind: 'colour', colour: filter.color };
  const one = variants.find((v) => sameFilter(filter, v.attributes));
  return one ? { kind: 'variant', variantId: one.id } : { kind: 'custom', filter };
}

export function filterOf(scope: CodeScope, variants: readonly CodeVariant[]): Record<string, string> {
  switch (scope.kind) {
    case 'model':
      return {};
    case 'colour':
      return { color: scope.colour };
    case 'custom':
      return scope.filter;
    case 'variant': {
      const v = variants.find((x) => x.id === scope.variantId);
      const out: Record<string, string> = {};
      for (const [key, value] of Object.entries(v?.attributes ?? {})) {
        const s = str(value);
        if (s !== null) out[key] = s;
      }
      return out;
    }
  }
}

/** What a row covers, in words: «Уся модель», «біла», «біла · 98-104». */
export function scopeLabel(scope: CodeScope, variants: readonly CodeVariant[]): string {
  switch (scope.kind) {
    case 'model':
      return 'Уся модель';
    case 'colour':
      return scope.colour;
    case 'variant':
      return variants.find((v) => v.id === scope.variantId)?.label || 'Варіант';
    case 'custom':
      return Object.values(scope.filter).join(' · ');
  }
}

function scopeKey(scope: CodeScope): string {
  switch (scope.kind) {
    case 'model':
      return 'model';
    case 'colour':
      return `colour:${scope.colour}`;
    case 'variant':
      return `variant:${scope.variantId}`;
    case 'custom':
      return `custom:${JSON.stringify(scope.filter)}`;
  }
}

/**
 * The rows the card shows: every stored code, then — П1 — an empty row for
 * each colour nothing covers yet (none while a code covers the whole model),
 * or one «Уся модель» row for a card without colours and without codes.
 */
export function rowsFromCodes(codes: readonly StoredSaleCode[], variants: readonly CodeVariant[]): CodeRow[] {
  const rows: CodeRow[] = codes.map((c) => {
    const scope = scopeOf(c.filter, variants);
    return { key: scopeKey(scope), scope, code: c.code };
  });
  const hasModel = rows.some((r) => r.scope.kind === 'model');
  const colours = coloursOf(variants);
  if (!hasModel) {
    for (const colour of colours) {
      if (!rows.some((r) => r.scope.kind === 'colour' && r.scope.colour === colour)) {
        rows.push({ key: `colour:${colour}`, scope: { kind: 'colour', colour }, code: '' });
      }
    }
  }
  if (rows.length === 0) rows.push({ key: 'model', scope: { kind: 'model' }, code: '' });
  return rows;
}

/** A row for a set the card does not list yet; null when it is already there. */
export function addRow(rows: readonly CodeRow[], scope: CodeScope): CodeRow[] | null {
  const key = scopeKey(scope);
  if (rows.some((r) => r.key === key)) return null;
  return [...rows, { key, scope, code: '' }];
}

/** The body of `PUT /products/:id/sale-codes`: the rows with a code. */
export function codesPayload(rows: readonly CodeRow[], variants: readonly CodeVariant[]): StoredSaleCode[] {
  return rows
    .filter((r) => r.code.trim() !== '')
    .map((r) => ({ code: r.code.trim(), filter: filterOf(r.scope, variants) }));
}

/** Whether the rows say something other than what is stored. */
export function codesChanged(
  rows: readonly CodeRow[],
  stored: readonly StoredSaleCode[],
  variants: readonly CodeVariant[]
): boolean {
  const norm = (list: readonly StoredSaleCode[]) =>
    list
      .map((c) => `${c.code.toUpperCase()}|${JSON.stringify(Object.entries(c.filter).sort())}`)
      .sort()
      .join('\n');
  return norm(codesPayload(rows, variants)) !== norm(stored);
}
