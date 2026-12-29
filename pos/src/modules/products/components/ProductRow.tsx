// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import { Link } from 'react-router-dom';
import type { PosTag, Product } from '@pos/platform';
import { ChevronDown } from '@pos/platform/ui';
import { RowThumb } from './RowThumb';
import { TagDot } from './TagDot';
import { VariantsTable } from './VariantsTable';
import { checkboxClass, chipClass } from './formStyles';
import { productSummary, rowVariants } from '../lib/productSummary';
import { rowArticles } from '../lib/rowArticles';
import { GAP_WORDS, menuGaps } from '../lib/menuGaps';
import { useMenuOnly } from '../lib/menuOnly';

/**
 * One product in the list (C1e, PR3): a row, not a card with a table under it.
 * The name opens the card, the chevron unfolds the variants in place, «Архів»
 * asks first. The checkbox is the bulk selection the tag bar and the price-tag
 * dialog read. A card in the archive (the list's «Архів» view) says so, offers
 * «Повернути» instead, unfolds every variant it had, and has no checkbox —
 * a tag, a price tag or a markdown for a card nobody can sell is a slip.
 */
export function ProductRow({
  product,
  flatTags,
  selected,
  onToggleSelect,
  expanded,
  onToggleExpand,
  onArchive,
  onRestore,
  restoring = false,
  cardState,
  registerLabel = null,
  variantArchived = false,
  query = '',
}: {
  product: Product;
  flatTags: PosTag[];
  selected: boolean;
  onToggleSelect: () => void;
  expanded: boolean;
  onToggleExpand: () => void;
  onArchive: () => void;
  /** «Повернути» on a card in the archive. */
  onRestore?: () => void;
  restoring?: boolean;
  /** What the card gets so «← Товари» lands on this same view. */
  cardState: { list: string };
  /** «Каса 2 · Бар» for a product on a further register (track ДК); null on register 1. */
  registerLabel?: string | null;
  /** The search found this live card by the code of a variant in its archive. */
  variantArchived?: boolean;
  /** The search words: an article they found is named on the row before others. */
  query?: string;
}) {
  const archived = product.is_active === false;
  const active = rowVariants(product);
  const derived = product.kind === 'composite' && product.stock_mode === 'derived';
  const panelId = `variants-${product.id}`;
  // The marketer reads the row as the guest's card (МР5): what is missing on
  // it, never how the kitchen assembles the dish or whether the till sells it.
  const menuOnly = useMenuOnly();
  const gaps = menuOnly && !archived ? menuGaps(product) : [];
  // The till's codes are shown to her nowhere (see `VariantsTable`).
  const articles = menuOnly ? null : rowArticles(active, query);

  return (
    <article role="listitem" className="sq-row">
      <div className="grid grid-cols-[auto_40px_minmax(0,1fr)_auto_auto] items-center gap-3 min-h-14 py-2.5">
        {archived ? (
          <span aria-hidden="true" className="w-5" />
        ) : (
          <input
            type="checkbox"
            aria-label={`Обрати «${product.name}»`}
            className={checkboxClass}
            checked={selected}
            onChange={onToggleSelect}
          />
        )}
        <RowThumb imageUrl={product.image_url ?? null} />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {archived ? (
              // The card page opens live cards only; «Повернути» first.
              <span className="text-[15px] font-semibold text-sq-secondary truncate">{product.name}</span>
            ) : (
              <Link
                to={`/admin/products/${product.id}`}
                state={cardState}
                className="text-[15px] font-semibold text-sq-text hover:text-sq-blue truncate"
              >
                {product.name}
              </Link>
            )}
            {archived && (
              <span className={`${chipClass} ring-1 ring-inset ring-sq-divider text-sq-secondary`}>В архіві</span>
            )}
            {variantArchived && (
              <span className={`${chipClass} ring-1 ring-inset ring-sq-divider text-sq-secondary`}>
                Варіант в архіві
              </span>
            )}
            {product.needs_review && (
              <span className={`${chipClass} bg-amber-50 text-amber-800`}>
                {menuOnly ? 'Нова — заповніть' : 'Потребує перевірки'}
              </span>
            )}
            {!menuOnly && product.kind === 'composite' && (
              <span className={`${chipClass} bg-sq-blue/10 text-sq-blue-press`}>
                {derived ? 'Складений · при продажу' : 'Складений · збираємо'}
              </span>
            )}
            {registerLabel && (
              <span className={`${chipClass} bg-violet-50 text-violet-800`} data-testid="product-register-chip">
                {registerLabel}
              </span>
            )}
            {menuOnly && product.menu_hidden && (
              <span className={`${chipClass} ring-1 ring-inset ring-sq-divider text-sq-secondary`}>Не в QR-меню</span>
            )}
            {gaps.map((gap) => (
              <span key={gap} className={`${chipClass} bg-amber-50 text-amber-800`} data-testid={`missing-${gap}`}>
                {GAP_WORDS[gap]}
              </span>
            ))}
            {!menuOnly && product.sellable === false && (
              <span className={`${chipClass} ring-1 ring-inset ring-sq-divider text-sq-secondary`}>Не на касі</span>
            )}
            {(product.modifier_group_ids?.length ?? 0) > 0 && (
              <span className={`${chipClass} bg-sq-blue/10 text-sq-blue-press`}>
                Модифікатори · {product.modifier_group_ids?.length}
              </span>
            )}
            {(product.tag_ids ?? []).map((tid) => {
              const tag = flatTags.find((t) => t.id === tid);
              return (
                <span key={tid} className={`${chipClass} gap-1.5 ring-1 ring-inset ring-sq-divider text-sq-secondary`}>
                  <TagDot color={tag?.color} />
                  {tag?.name ?? tid}
                </span>
              );
            })}
          </div>
          {/* The website's own name (migration 153), so a card is recognised
              by the word a buyer said on the phone. */}
          {product.online_name && product.online_name !== product.name && (
            <p className="text-[13px] text-sq-muted truncate mt-0.5" data-testid="product-online-name">
              На сайті: {product.online_name}
            </p>
          )}
          {/* One line on a laptop; on a phone the articles wrap under the figures. */}
          <p className="flex flex-wrap gap-x-3 text-[13px] text-sq-secondary tabular-nums mt-0.5">
            <span>{productSummary(product)}</span>{' '}
            {articles && (
              <span className="min-w-0 break-words" data-testid="product-articles">
                {articles}
              </span>
            )}
          </p>
        </div>
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={panelId}
          aria-label={`Варіанти «${product.name}»`}
          onClick={onToggleExpand}
          className="w-9 h-9 grid place-items-center rounded-lg text-sq-secondary hover:bg-sq-sidebar hover:text-sq-text"
        >
          <ChevronDown size={20} className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />
        </button>
        {archived ? (
          <button
            type="button"
            onClick={onRestore}
            disabled={restoring}
            aria-label={`Повернути «${product.name}» з архіву`}
            className="min-h-9 px-2.5 rounded-lg text-[15px] font-semibold text-sq-blue hover:bg-sq-blue/10 disabled:opacity-50"
          >
            {restoring ? '…' : 'Повернути'}
          </button>
        ) : (
          <button
            type="button"
            onClick={onArchive}
            className="min-h-9 px-2.5 rounded-lg text-[15px] font-semibold text-sq-secondary hover:text-red-600 hover:bg-red-50"
          >
            Архів
          </button>
        )}
      </div>
      {expanded && (
        <div id={panelId} className="pl-[76px] pb-3">
          {active.length === 0 ? (
            <p className="text-[13px] text-sq-muted">{archived ? 'Варіантів немає.' : 'Активних варіантів немає.'}</p>
          ) : (
            <VariantsTable variants={active} derived={derived} />
          )}
        </div>
      )}
    </article>
  );
}
