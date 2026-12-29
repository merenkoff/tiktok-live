// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The product list (C1e, PR3): a tag panel, a search box, and one ROW per
// product. The card — new or old — is a page of its own
// (`ProductPage.tsx`), so this screen only finds, filters, selects and
// archives; the search words and the tag live in the address, so the card's
// «← Товари» and the browser's Back land on the same view the owner left.

import { FormEvent, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { DEFAULT_TAG_COLOR, api, type TagColorKey, useAuthStore, useVertical } from '@pos/platform';
import type { PosTag, TagStation, Product } from '@pos/platform';
import {
  Boxes,
  Camera,
  Heart,
  ClipboardList,
  FileText,
  Home,
  Inbox,
  LayoutGrid,
  ListOrdered,
  Package,
  PageHeader,
  Percent,
  Plus,
  Printer,
  Sparkles,
  Star,
} from '@pos/platform/ui';
import { ConfirmSheet } from '../../../components/cashier/ConfirmSheet';
import { MarkdownDialog } from '../components/MarkdownDialog';
import { countPhrase } from '../data/markdownsApi';
import { restoreProduct, setTillHome } from '../data/productsApi';
import { offersTillHome } from '../lib/tillHomeOffer';
import { ListNarrowPanel } from '../components/ListNarrowPanel';
import { PriceTagsDialog } from '../components/PriceTagsDialog';
import { ProductRow } from '../components/ProductRow';
import { TagColorSwatches } from '../components/TagColorSwatches';
import { FilterRow, MAX_TAG_DEPTH, TagTreeNode } from '../components/TagTree';
import { captionClass, checkboxClass, panelFieldClass } from '../components/formStyles';
import { matchesArchivedCode, productMatchesQuery } from '../components/productSearch';
import { flattenTags, tagPathLabel } from '../components/tagLabels';
import { readListParams, writeListParams, type TagFilter } from '../lib/listParams';
import {
  NO_NARROW,
  articleSeries,
  fittingVariants,
  hasArticles,
  isNarrowed,
  readNarrow,
  writeNarrow,
  type Narrow,
} from '../lib/listNarrow';
import { assignRegister, registerChoices } from '../lib/registerChoices';
import { useMenuOnly } from '../lib/menuOnly';
import { hasGap, menuProducts, pruneTags } from '../lib/menuGaps';
import { ukPlural } from '../../../lib/plural';
import { forgetCatalogue } from '../../../lib/sidebarSearch';

/** Whether a card carries a label — a guest menu's or a website's (an older payload has none). */
function hasLabel(p: Product, code: string): boolean {
  return (p.menu_labels ?? []).includes(code);
}

/** Whether the website shows the card: sold at the till and not taken off the site. */
function onSite(p: Product): boolean {
  return p.sellable !== false && !p.online_hidden;
}

export function ProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [tags, setTags] = useState<PosTag[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [tagsOpen, setTagsOpen] = useState(false);
  const [markdownOpen, setMarkdownOpen] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const [archiving, setArchiving] = useState<Product | null>(null);
  const [homeBusy, setHomeBusy] = useState(false);
  const [restoringId, setRestoringId] = useState<number | null>(null);
  const storeName = useAuthStore((s) => s.auth?.store.name ?? '');
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState<TagColorKey>(DEFAULT_TAG_COLOR);
  const [newTagCatalogBar, setNewTagCatalogBar] = useState(false);
  const [bulkTagId, setBulkTagId] = useState<number | ''>('');
  const [bulkRegister, setBulkRegister] = useState<number | ''>('');
  const [assigningRegister, setAssigningRegister] = useState(false);
  const fiscal = useAuthStore((s) => s.auth?.store.fiscal);
  // The café's marketer keeps the menu only (track МР): no registers, markdowns or price tags.
  const menuOnly = useMenuOnly();
  const registers = useMemo(() => (menuOnly ? [] : registerChoices(fiscal)), [fiscal, menuOnly]);
  const [savingTagId, setSavingTagId] = useState<number | null>(null);
  const [narrowOpen, setNarrowOpen] = useState(false);

  const vertical = useVertical();
  // The view is the address: the search words (every one of which has to
  // match) and the tag. Written with `replace`, so typing does not pile up
  // history, and read back whenever the owner returns here.
  const { q: query, tag: filterTag } = useMemo(() => readListParams(searchParams), [searchParams]);
  const setQuery = (q: string) => setSearchParams((prev) => writeListParams(prev, { q }), { replace: true });
  const setFilterTag = (tag: TagFilter) =>
    setSearchParams((prev) => writeListParams(prev, { tag }), { replace: true });
  // «Відбір» — article numbers per series and the days the goods were entered
  // (`lib/listNarrow.ts`). In the address like the words and the tag.
  const narrow = useMemo(() => readNarrow(searchParams), [searchParams]);
  const setNarrow = (next: Narrow) => setSearchParams((prev) => writeNarrow(prev, next), { replace: true });
  // What the card gets so «← Товари» lands on this same view.
  const cardState = { list: location.search };

  const flatTags = useMemo(() => flattenTags(tags), [tags]);

  async function reload() {
    const [plist, tlist] = await Promise.all([api.getProducts(), api.getTags()]);
    setProducts(plist);
    setTags(tlist);
  }

  useEffect(() => {
    void reload().catch(() => setError('Не вдалося завантажити'));
  }, []);

  // `?edit=<id>` is the address «Техкарти» and older bookmarks used before the
  // card had a page of its own; it still works — by sending the owner there.
  // `replace`, so Back from the card returns to where the link was, not to
  // this redirect. A junk id is dropped from the URL and the list stays.
  useEffect(() => {
    const raw = searchParams.get('edit');
    if (!raw) return;
    const id = Number(raw);
    if (Number.isInteger(id) && id > 0) {
      navigate(`/admin/products/${id}`, { replace: true });
      return;
    }
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.delete('edit');
        return next;
      },
      { replace: true }
    );
  }, [searchParams, navigate, setSearchParams]);

  // The marketer's list is the menu (МР5): the dishes the till sells, never the
  // ingredients and preps the kitchen keeps here too — and only the tags that
  // hold one of them.
  const listed = useMemo(() => (menuOnly ? menuProducts(products) : products), [menuOnly, products]);
  const shownTags = useMemo(() => (menuOnly ? pruneTags(tags, listed) : tags), [menuOnly, tags, listed]);

  // Only a kitchen has a guest menu: its «Без опису» / «Без складу для гостя»
  // rows are no boutique's to-do list, online or not.
  const kitchen = vertical.dishFacts !== false;
  const sellsOnline = useAuthStore((s) =>
    Object.prototype.hasOwnProperty.call(s.auth?.store.module_remotes ?? {}, 'online-store')
  );
  // A shop's «Новинки», «Хіти», «Рекомендуємо» are what its WEBSITE shows, so
  // «Рекомендуємо 4» means four on the site (its block is drawn from four). A
  // tick on a product taken off the site is not counted here — its card says
  // nobody sees it and lets it be taken off.
  const siteShop = sellsOnline && !kitchen;
  const labelled = (p: Product, code: string) => hasLabel(p, code) && (!siteShop || onSite(p));

  // The archive is the one view that LISTS archived cards; the search over
  // «Усі товари» finds them too (`archivedHits` below), and no other view does.
  const inArchive = filterTag === 'archived';
  // Offered only where the shop's goods carry articles — a café's list of
  // dishes has none and gains no button — and never to the marketer, whose
  // list shows none. The series rows need a numbered series; «Точний
  // артикул» needs any article. A «Відбір» that came with the address still applies.
  const series = useMemo(() => (menuOnly ? [] : articleSeries(listed)), [menuOnly, listed]);
  const anyArticles = useMemo(() => !menuOnly && hasArticles(listed), [menuOnly, listed]);
  const narrowed = !menuOnly && !inArchive && isNarrowed(narrow);
  const offersNarrow = !menuOnly && !inArchive && (anyArticles || narrowed);
  const visible = listed.filter((p) => {
    if (inArchive) return !p.is_active && productMatchesQuery(p, query);
    if (!p.is_active) return false;
    if (!productMatchesQuery(p, query)) return false;
    if (narrowed && fittingVariants(p, narrow).length === 0) return false;
    if (filterTag === 'needs_review') return Boolean(p.needs_review);
    if (filterTag === 'no_photo') return menuOnly ? hasGap(p, 'photo') : !p.image_url;
    if (filterTag === 'no_description') return hasGap(p, 'description');
    if (filterTag === 'no_composition') return hasGap(p, 'composition');
    // The two guest-menu labels the owner takes off by hand (F13): a card
    // labelled «Новинка» or «Хіт» stays so until someone opens it.
    if (filterTag === 'label_new') return labelled(p, 'new');
    if (filterTag === 'label_hit') return labelled(p, 'hit');
    if (filterTag === 'label_recommended') return labelled(p, 'recommended');
    if (filterTag === 'till_home') return p.till_home === true;
    if (filterTag === 'all') return true;
    return p.tag_ids?.includes(filterTag);
  });

  // Words typed over «Усі товари» look in the archive as well: a card someone
  // archived used to read as «Нічого не знайдено», as if it never existed. The
  // hits stand after the live ones, say «В архіві», and stay out of `visible` —
  // so out of «Обрати всі показані» and everything done to the ticked cards.
  const searchesArchive = query.trim() !== '' && filterTag === 'all' && !narrowed;
  const archivedHits = searchesArchive ? listed.filter((p) => !p.is_active && productMatchesQuery(p, query)) : [];
  // A live card whose archived variant holds the typed code; the marketer is
  // shown no codes.
  const codeHits = searchesArchive && !menuOnly ? listed.filter((p) => matchesArchivedCode(p, query)) : [];
  const codeHitIds = new Set(codeHits.map((p) => p.id));
  // What «Обрати всі показані» takes: every live row on the screen, a code hit
  // included — it has a checkbox like any other.
  const selectable = [...visible, ...codeHits];
  const rows = [...selectable, ...archivedHits];

  // How many variants the «Відбір» keeps among the cards shown — the number of
  // price tags' worth of goods it found.
  const fittingCount = narrowed ? visible.reduce((n, p) => n + fittingVariants(p, narrow).length, 0) : 0;

  const live = listed.filter((p) => p.is_active);
  const needsReviewCount = live.filter((p) => p.needs_review).length;
  const noPhotoCount = live.filter((p) => (menuOnly ? hasGap(p, 'photo') : !p.image_url)).length;
  const noDescriptionCount = live.filter((p) => hasGap(p, 'description')).length;
  const noCompositionCount = live.filter((p) => hasGap(p, 'composition')).length;
  const archivedCount = listed.filter((p) => !p.is_active).length;
  const newCount = live.filter((p) => labelled(p, 'new')).length;
  const hitCount = live.filter((p) => labelled(p, 'hit')).length;
  const recommendedCount = live.filter((p) => labelled(p, 'recommended')).length;
  // The till's home screen (migration 112) — only where the till draws one.
  const showTillHome = !menuOnly && offersTillHome(vertical.id);
  const tillHomeCount = live.filter((p) => p.till_home === true).length;
  // A café ticks «Новинка» and «Хіт» on its dishes (F13); a shop that sells
  // online ticks them, and «Рекомендуємо», for its website (ПШ4-А). A boutique
  // that does not sell online keeps its four rows.
  const showLabelRows = kitchen || sellsOnline;
  const showRecommendedRow = siteShop;

  async function onCreateTag(e: FormEvent) {
    e.preventDefault();
    try {
      await api.createTag({
        name: newTagName,
        parent_id: null,
        color: newTagColor,
        show_in_catalog_bar: newTagCatalogBar,
      });
      setNewTagName('');
      setNewTagColor(DEFAULT_TAG_COLOR);
      setNewTagCatalogBar(false);
      await reload();
    } catch {
      setError('Не вдалося створити групу');
    }
  }

  async function createChildTag(parentId: number, name: string) {
    setError(null);
    try {
      await api.createTag({ name, parent_id: parentId, color: DEFAULT_TAG_COLOR });
      await reload();
    } catch {
      setError(`Не вдалося створити підгрупу (макс. ${MAX_TAG_DEPTH} рівні)`);
    }
  }

  async function patchTag(
    tag: PosTag,
    patch: { color?: string | null; show_in_catalog_bar?: boolean; station?: TagStation | null }
  ) {
    setSavingTagId(tag.id);
    setError(null);
    try {
      await api.updateTag(tag.id, patch);
      await reload();
    } catch {
      setError('Не вдалося оновити мітку');
    } finally {
      setSavingTagId(null);
    }
  }

  async function onBulkAssign() {
    if (bulkTagId === '' || selected.size === 0) return;
    try {
      await api.assignTag(Number(bulkTagId), [...selected]);
      setSelected(new Set());
      await reload();
    } catch {
      setError('Не вдалося призначити мітку');
    }
  }

  /** «На головну» / «Прибрати з головної» for the ticked cards (migration 112). */
  async function onBulkTillHome(on: boolean) {
    if (selected.size === 0) return;
    setHomeBusy(true);
    setError(null);
    try {
      const { changed } = await setTillHome([...selected], on);
      setSelected(new Set());
      const cards = `${changed} ${ukPlural(changed, 'товар', 'товари', 'товарів')}`;
      setFlash(on ? `На головний екран каси — ${cards}` : `З головного екрана каси прибрано ${cards}`);
      await reload();
    } catch {
      setError(on ? 'Не вдалося додати на головний екран каси' : 'Не вдалося прибрати з головного екрана каси');
    } finally {
      setHomeBusy(false);
    }
  }

  async function onBulkRegister() {
    if (bulkRegister === '' || selected.size === 0) return;
    setAssigningRegister(true);
    setError(null);
    const label = registers.find((r) => r.registerNo === bulkRegister)?.label ?? `Каса ${bulkRegister}`;
    const { done, failed } = await assignRegister([...selected], bulkRegister, (id, registerNo) =>
      api.updateProduct(id, { fiscal_register: registerNo })
    );
    setAssigningRegister(false);
    setSelected(new Set());
    setBulkRegister('');
    if (done > 0) setFlash(`${label} — для ${done} ${ukPlural(done, 'товару', 'товарів', 'товарів')}`);
    if (failed > 0) setError(`Не вдалося змінити касу ${failed} ${ukPlural(failed, 'товару', 'товарам', 'товарам')}`);
    await reload();
  }

  // Asked through the till's own sheet, never `window.confirm`: the desktop
  // webview does not draw that one and answers «no» without a word.
  async function archiveProduct(p: Product) {
    setArchiving(null);
    setError(null);
    try {
      await api.archiveProduct(p.id);
      forgetCatalogue(); // the sidebar's search must not offer the card as a live one
      setSelected((prev) => {
        const next = new Set(prev);
        next.delete(p.id);
        return next;
      });
      await reload();
    } catch {
      setError(`Не вдалося архівувати «${p.name}»`);
    }
  }

  async function restore(p: Product) {
    setRestoringId(p.id);
    setError(null);
    try {
      await restoreProduct(p.id);
      forgetCatalogue();
      setFlash(`«${p.name}» повернуто з архіву`);
      await reload();
    } catch {
      setError(`Не вдалося повернути «${p.name}» з архіву`);
    } finally {
      setRestoringId(null);
    }
  }

  function toggleIn(set: (fn: (prev: Set<number>) => Set<number>) => void, id: number) {
    set((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="animate-fade-up text-sq-text">
      <PageHeader
        glyph={Package}
        title={menuOnly ? 'Меню' : 'Товари'}
        subtitle={menuOnly ? 'Страви, ціни, порції й те, що бачить гість.' : 'Мітки, варіанти та залишки.'}
        actions={
          <>
            {!menuOnly && (
              <Link to="/admin/products/markdowns" className="sq-btn-quiet">
                <Percent size={20} />
                Уцінки
              </Link>
            )}
            {!menuOnly && (
              <Link to="/admin/products/history" className="sq-btn-quiet">
                <ClipboardList size={20} />
                Історія змін
              </Link>
            )}
            <Link
              to="/admin/products/new"
              state={cardState}
              className="pos-btn-primary min-h-11 px-4 rounded-sq text-[15px] gap-1.5"
            >
              <Plus size={20} />
              Додати товар
            </Link>
          </>
        }
      />

      {flash && (
        <div
          className="mb-5 rounded-sq bg-amber-50 text-amber-800 px-4 py-3 text-sm flex flex-wrap items-center gap-x-3 gap-y-1"
          role="status"
        >
          <span>{flash}</span>
          <Link to="/admin/products/markdowns" className="font-semibold">
            Переглянути уцінки
          </Link>
          <button type="button" className="ml-auto font-semibold" onClick={() => setFlash(null)} aria-label="Сховати">
            ×
          </button>
        </div>
      )}

      {error && (
        <div className="mb-5 rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm" role="alert">
          {error}
        </div>
      )}

      <div className="grid lg:grid-cols-[260px_1fr] gap-6 items-start">
        {/* Drawn like the admin sidebar: a grey panel, 38 px rows, the
            selection grey rather than blue. A tag's own settings open under
            it when it is the one selected, so the column reads as a list of
            tags and not as a wall of swatches. */}
        <aside
          aria-label="Мітки"
          className="rounded-card bg-sq-sidebar p-2 lg:sticky lg:top-6 lg:max-h-[calc(100vh-3rem)] lg:overflow-y-auto"
        >
          <p className="px-2.5 pt-2 pb-1 text-xs font-semibold text-sq-muted">Мітки</p>
          <div className="space-y-0.5">
            <FilterRow
              active={filterTag === 'all'}
              onClick={() => setFilterTag('all')}
              icon={<LayoutGrid size={20} className="text-sq-secondary" />}
              label="Усі товари"
            />
            <FilterRow
              active={filterTag === 'needs_review'}
              onClick={() => setFilterTag('needs_review')}
              icon={<Inbox size={20} className="text-sq-secondary" />}
              // A card made from a receiving document shows the guest no
              // description until it is edited: for the marketer that is a new
              // dish to fill in, not a delivery to check.
              label={menuOnly ? 'Нові — заповніть' : 'З приходу — перевірте'}
              count={needsReviewCount}
            />
            <FilterRow
              active={filterTag === 'no_photo'}
              onClick={() => setFilterTag('no_photo')}
              icon={<Camera size={20} className="text-sq-secondary" />}
              label="Без фото"
              count={noPhotoCount}
            />
            {/* What the guest still misses — the marketer's to-do list, and the owner's
                in a kitchen vertical, counted over the dishes only. */}
            {(menuOnly || kitchen) && (
              <>
                <FilterRow
                  active={filterTag === 'no_description'}
                  onClick={() => setFilterTag('no_description')}
                  icon={<FileText size={20} className="text-sq-secondary" />}
                  label="Без опису"
                  count={noDescriptionCount}
                  testId="filter-no-description"
                />
                <FilterRow
                  active={filterTag === 'no_composition'}
                  onClick={() => setFilterTag('no_composition')}
                  icon={<ClipboardList size={20} className="text-sq-secondary" />}
                  label="Без складу для гостя"
                  count={noCompositionCount}
                  testId="filter-no-composition"
                />
              </>
            )}
            {showLabelRows && (
              <>
                <FilterRow
                  active={filterTag === 'label_new'}
                  onClick={() => setFilterTag('label_new')}
                  icon={<Sparkles size={20} className="text-sq-secondary" />}
                  label="Новинки"
                  count={newCount}
                  testId="filter-label-new"
                />
                <FilterRow
                  active={filterTag === 'label_hit'}
                  onClick={() => setFilterTag('label_hit')}
                  icon={<Star size={20} className="text-sq-secondary" />}
                  label="Хіти"
                  count={hitCount}
                  testId="filter-label-hit"
                />
                {showRecommendedRow && (
                  <FilterRow
                    active={filterTag === 'label_recommended'}
                    onClick={() => setFilterTag('label_recommended')}
                    icon={<Heart size={20} className="text-sq-secondary" />}
                    label="Рекомендуємо"
                    count={recommendedCount}
                    testId="filter-label-recommended"
                  />
                )}
              </>
            )}
            {showTillHome && (
              <FilterRow
                active={filterTag === 'till_home'}
                onClick={() => setFilterTag('till_home')}
                icon={<Home size={20} className="text-sq-secondary" />}
                label="На головній каси"
                count={tillHomeCount}
                testId="filter-till-home"
              />
            )}
            <FilterRow
              active={inArchive}
              onClick={() => setFilterTag('archived')}
              icon={<Boxes size={20} className="text-sq-secondary" />}
              label="Архів"
              count={archivedCount}
            />
            {shownTags.map((root) => (
              <TagTreeNode
                key={root.id}
                tag={root}
                depth={1}
                filterTag={filterTag}
                savingTagId={savingTagId}
                onFilter={setFilterTag}
                onColor={(tag, color) => void patchTag(tag, { color })}
                onCatalogBar={(tag, show_in_catalog_bar) => void patchTag(tag, { show_in_catalog_bar })}
                onStation={(tag, station) => void patchTag(tag, { station })}
                // Only a café prints a kitchen ticket; a boutique's tags have no
                // station to pick and no reason to see the control.
                showStation={vertical.id === 'cafe'}
                onCreateChild={createChildTag}
              />
            ))}
          </div>

          <form onSubmit={onCreateTag} className="mt-3 mx-1 pt-4 pb-1 border-t border-sq-divider space-y-3">
            <label className="flex flex-col gap-1.5">
              <span className={captionClass}>Нова коренева група</span>
              <input
                className={panelFieldClass}
                placeholder="Назва"
                value={newTagName}
                onChange={(e) => setNewTagName(e.target.value)}
                required
              />
            </label>
            <div className="space-y-2">
              <p className="text-[13px] font-medium text-sq-secondary">Колір плитки</p>
              <TagColorSwatches value={newTagColor} onChange={setNewTagColor} size="sm" />
            </div>
            <label className="flex items-start gap-2.5 text-[15px] text-sq-text cursor-pointer">
              <input
                type="checkbox"
                className={`${checkboxClass} mt-1`}
                checked={newTagCatalogBar}
                onChange={(e) => setNewTagCatalogBar(e.target.checked)}
              />
              <span>
                Показувати в рядку категорій
                <span className="block text-[13px] text-sq-muted">Рядок категорій на касі</span>
              </span>
            </label>
            <button type="submit" className="pos-btn-primary w-full min-h-11 rounded-sq text-[15px]">
              Додати групу
            </button>
          </form>
        </aside>

        <div className="space-y-4 min-w-0">
          <div className="flex items-center gap-2">
            <input
              type="search"
              className="sq-input min-w-0 flex-1"
              aria-label="Пошук товарів"
              placeholder={menuOnly ? 'Пошук: назва страви' : 'Пошук: назва, колір, розмір, артикул, штрихкод'}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {offersNarrow && (
              <button
                type="button"
                className="sq-btn-quiet shrink-0"
                aria-expanded={narrowOpen || narrowed}
                onClick={() => setNarrowOpen((open) => !open)}
                data-testid="narrow-toggle"
              >
                <ListOrdered size={20} />
                Відбір
              </button>
            )}
          </div>
          {offersNarrow && (narrowOpen || narrowed) && (
            <ListNarrowPanel series={series} narrow={narrow} onChange={setNarrow} />
          )}
          {narrowed && (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[14px] text-sq-secondary" data-testid="narrow-summary">
              <span>
                За відбором: {visible.length} {ukPlural(visible.length, 'товар', 'товари', 'товарів')},{' '}
                {fittingCount} {ukPlural(fittingCount, 'варіант', 'варіанти', 'варіантів')}. Цінники надрукуються лише для
                цих варіантів.
              </span>
              <button
                type="button"
                className="font-semibold text-sq-blue"
                onClick={() => {
                  setNarrow(NO_NARROW);
                  setNarrowOpen(false);
                }}
              >
                Скинути відбір
              </button>
            </p>
          )}
          {selectable.length > 0 && !inArchive && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[13px]">
              {selected.size < selectable.length && (
                <button
                  type="button"
                  className="font-semibold text-sq-blue"
                  onClick={() => setSelected(new Set(selectable.map((p) => p.id)))}
                >
                  Обрати всі показані ({selectable.length})
                </button>
              )}
              {selected.size > 0 && (
                <button type="button" className="font-semibold text-sq-secondary" onClick={() => setSelected(new Set())}>
                  Зняти вибір
                </button>
              )}
            </div>
          )}

          {selected.size > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl bg-sq-sidebar px-3 py-2.5">
              <span className="text-[15px] text-sq-secondary tabular-nums mr-1">Обрано: {selected.size}</span>
              <div className="w-56 max-w-full">
                <select
                  className={panelFieldClass}
                  aria-label="Мітка для обраних"
                  value={bulkTagId}
                  onChange={(e) => setBulkTagId(e.target.value === '' ? '' : Number(e.target.value))}
                >
                  <option value="">Мітка…</option>
                  {flatTags.map((t) => (
                    <option key={t.id} value={t.id}>
                      {tagPathLabel(flatTags, t)}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() => void onBulkAssign()}
                className="pos-btn-primary min-h-11 px-4 rounded-sq text-[15px]"
              >
                Додати мітку
              </button>
              {registers.length > 1 && (
                <>
                  <div className="w-56 max-w-full">
                    <select
                      className={panelFieldClass}
                      aria-label="Каса для обраних"
                      value={bulkRegister}
                      onChange={(e) => setBulkRegister(e.target.value === '' ? '' : Number(e.target.value))}
                      data-testid="bulk-register"
                    >
                      <option value="">Каса…</option>
                      {registers.map((r) => (
                        <option key={r.registerNo} value={r.registerNo}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onBulkRegister()}
                    disabled={bulkRegister === '' || assigningRegister}
                    className="pos-btn-primary min-h-11 px-4 rounded-sq text-[15px] disabled:opacity-50"
                    data-testid="bulk-register-apply"
                  >
                    {assigningRegister ? 'Змінюю…' : 'Змінити касу'}
                  </button>
                </>
              )}
              {showTillHome && (
                <>
                  <button
                    type="button"
                    onClick={() => void onBulkTillHome(true)}
                    disabled={homeBusy}
                    className="sq-btn-quiet"
                    data-testid="bulk-till-home-on"
                  >
                    <Home size={20} />
                    На головну
                  </button>
                  <button
                    type="button"
                    onClick={() => void onBulkTillHome(false)}
                    disabled={homeBusy}
                    className="sq-btn-quiet"
                    data-testid="bulk-till-home-off"
                  >
                    Прибрати з головної
                  </button>
                </>
              )}
              {/* Price tags count copies from the stock, and markdowns are money:
                  neither is the café marketer's (track МР). */}
              {!menuOnly && (
                <>
                  <button type="button" onClick={() => setTagsOpen(true)} className="sq-btn-quiet">
                    <Printer size={20} />
                    Друк цінників
                  </button>
                  <button type="button" onClick={() => setMarkdownOpen(true)} className="sq-btn-quiet">
                    <Percent size={20} />
                    Уцінити
                  </button>
                </>
              )}
            </div>
          )}

          {markdownOpen && (
            <MarkdownDialog
              products={products.filter((p) => selected.has(p.id))}
              onClose={() => setMarkdownOpen(false)}
              onApplied={(result) => {
                setMarkdownOpen(false);
                setSelected(new Set());
                setFlash(`Уцінено ${countPhrase(result.applied, result.markdown.products)}`);
                void reload();
              }}
            />
          )}

          {tagsOpen && (
            <PriceTagsDialog
              // Under a «Відбір» only the variants it keeps: a size numbered
              // before the bound already has its tag on the rail.
              products={products
                .filter((p) => selected.has(p.id))
                .map((p) => (narrowed ? { ...p, variants: fittingVariants(p, narrow) } : p))}
              storeName={storeName}
              onClose={() => setTagsOpen(false)}
              onBarcodeGenerated={() => void reload()}
            />
          )}

          {filterTag === 'till_home' && (
            <p className="text-[14px] text-sq-secondary px-1 leading-snug" data-testid="till-home-hint">
              Ці товари касир бачить одразу, коли відкриває касу, — під папками, без пошуку.
              {tillHomeCount === 0 &&
                ' Поки нічого не позначено, на головній — 24 товари, що продаються найчастіше. Позначте товари галочками в списку й натисніть «На головну».'}
            </p>
          )}

          {query.trim() !== '' && rows.length === 0 && (
            <p className="text-[15px] text-sq-muted px-1">Нічого не знайдено за «{query.trim()}»</p>
          )}

          {rows.length > 0 ? (
            <div role="list" aria-label="Товари" className="rounded-card bg-sq-surface shadow-card px-4">
              {rows.map((product) => (
                <ProductRow
                  key={product.id}
                  product={product}
                  flatTags={flatTags}
                  selected={selected.has(product.id)}
                  onToggleSelect={() => toggleIn(setSelected, product.id)}
                  expanded={expanded.has(product.id)}
                  onToggleExpand={() => toggleIn(setExpanded, product.id)}
                  onArchive={() => setArchiving(product)}
                  onRestore={() => void restore(product)}
                  restoring={restoringId === product.id}
                  cardState={cardState}
                  variantArchived={codeHitIds.has(product.id)}
                  query={query}
                  registerLabel={
                    (product.fiscal_register ?? 1) > 1
                      ? (registers.find((r) => r.registerNo === product.fiscal_register)?.label ?? null)
                      : null
                  }
                />
              ))}
            </div>
          ) : (
            <div className="py-12 flex flex-col items-center gap-3 text-center">
              <Package size={48} />
              <p className="text-[15px] text-sq-secondary">
                {inArchive && query.trim() === ''
                  ? 'В архіві нічого немає.'
                  : filterTag === 'no_photo' && query.trim() === ''
                    ? 'У всіх товарів є фото.'
                    : (filterTag === 'no_description' || filterTag === 'no_composition') && query.trim() === ''
                      ? 'Тут порожньо — у всіх страв усе заповнено.'
                      : 'Немає товарів у цьому фільтрі.'}
              </p>
            </div>
          )}
        </div>
      </div>

      {archiving &&
        createPortal(
          <ConfirmSheet
            title={`Архівувати «${archiving.name}»?`}
            message="Зникне з каси, історія продажів збережеться."
            confirmLabel="Архівувати"
            tone="danger"
            onConfirm={() => void archiveProduct(archiving)}
            onCancel={() => setArchiving(null)}
          />,
          document.body
        )}
    </div>
  );
}
