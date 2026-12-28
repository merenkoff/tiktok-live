// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// The product card on its own page (TechDocs/POS_CLOTHING.md, phase C1e) —
// `/admin/products/:id` to edit one, `/admin/products/new` to make one.
//
// It used to be a form spliced into the list in place of the product's row,
// with every variant fully expanded — a garment in ten sizes was a screen
// seven thousand pixels tall, and the one «Зберегти» sat at the very bottom.
// Now: `/admin/products/:id`, two columns on a laptop, the variants as a table,
// the rarely touched fields of one variant in a sheet, adding variants in a
// dialog, and a save bar that never scrolls away.
//
// Two halves of state: `snapshot` is what the server has, `draft` is what the
// owner typed; «what changed» is a comparison of the two (`lib/productDraft`),
// so only the changed rows are written, a failed row is named, and «Зберегти»
// is dark while there is nothing to save.

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { api, assetUrl, uahInputToCents, useAuthStore, useVertical } from '@pos/platform';
import type { ModifierGroup, PosTag, Product } from '@pos/platform';
import { Package, PageHeader, QrCode, SectionHead } from '@pos/platform/ui';
import { ConfirmSheet } from '../../../components/cashier/ConfirmSheet';
import { AddVariantsDialog } from '../components/AddVariantsDialog';
import { ArchivedVariants } from '../components/ArchivedVariants';
import { archiveQuestion, archivedVariantsOf } from '../lib/archivedVariants';
import { NewVariantFields } from '../components/NewVariantFields';
import { ProductGallery } from '../components/ProductGallery';
import { galleryProblem, photoPayload, samePhotos, type Photo } from '../lib/gallery';
import { ProductFields } from '../components/ProductFields';
import { ProductModifiers } from '../components/ProductModifiers';
import { RecipeSection } from '../components/RecipeSection';
import { ProductSide } from '../components/ProductSide';
import { ProductHistory } from '../components/ProductHistory';
import { VariantMatrix, type MatrixResult } from '../components/VariantMatrix';
import { VariantSheet } from '../components/VariantSheet';
import { SaleCodesSection } from '../components/SaleCodesSection';
import { VariantsSection } from '../components/VariantsSection';
import { productFormScope } from '../components/productFormScope';
import { SITE_LABEL_CODES } from '../components/siteLabels';
import { flattenTags } from '../components/tagLabels';
import { colourVocabulary, supportsMatrix } from '../lib/variantMatrix';
import { listTechCards, type TechCardRow } from '../data/techCardsApi';
import { emptyVariant, newVariantInput, singleTyped, type NewVariantValues } from '../lib/newVariant';
import { ingredientOptions } from '../lib/ingredientOptions';
import { buildCostIndex } from '../lib/recipeCost';
import { isWeighedUnit } from '../lib/weighedUnit';
import {
  createDirty,
  detailsOf,
  detailsPatch,
  diffProduct,
  draftOf,
  emptyDraft,
  isDirty,
  rowName,
  variantDraftOf,
  variantPayload,
  clearedArticles,
  type ComponentsMode,
  type ProductDraft,
  type VariantDraft,
} from '../lib/productDraft';
import { registerChoices } from '../lib/registerChoices';
import { batchErrorMessage, requestErrorMessage, saveErrorMessage } from '../lib/saveErrors';
import { useMenuOnly } from '../lib/menuOnly';
import { recipeWords } from '../lib/guestComposition';
import { allergenHints } from '../lib/allergenHints';
import { guestDishUrl, readCorkageProductId, readGuestMenuUrl } from '../data/guestMenuApi';
import { useLeaveGuard } from '../lib/useLeaveGuard';
import { offersTillHome } from '../lib/tillHomeOffer';

/** What the list hands over so «← Товари» lands on the same search and tag. */
interface CardLocationState {
  list?: string;
  /** One sentence to show once — the create page says what it could not finish. */
  flash?: string;
}

type Confirm =
  | { kind: 'leave'; href: string }
  | { kind: 'discard' }
  | { kind: 'archiveVariant'; id: number }
  | { kind: 'clearSku'; skus: string[] };

/** A variant write that failed, with the row it was for — so the page can say which. */
class RowFailure extends Error {
  constructor(
    public readonly row: VariantDraft,
    public readonly cause: unknown
  ) {
    super('variant write failed');
  }
}

/**
 * Keyed by the address: `/new` and `/:id` are one route element, so after
 * «Створити» navigates to the fresh card React would otherwise keep the same
 * instance — with `saving` still true and the new card's fields disabled. A
 * new key is a new card, state and all.
 */
export function ProductPage() {
  const { id } = useParams<{ id: string }>();
  return <ProductCard key={id ?? 'new'} id={id} />;
}

function ProductCard({ id }: { id: string | undefined }) {
  // No `:id` in the address is the create page — one component, so the two
  // ask the same questions in the same places.
  const mode: 'create' | 'edit' = id === undefined ? 'create' : 'edit';
  const productId = mode === 'edit' ? Number(id) : 0;
  const navigate = useNavigate();
  const location = useLocation();
  const vertical = useVertical();
  const fiscal = useAuthStore((s) => s.auth?.store.fiscal);
  // «Не показувати на сайті» only where the store sells online: the key of the
  // `online-store` module in the map the login carries (track ІМ).
  const sellsOnline = useAuthStore((s) =>
    Object.prototype.hasOwnProperty.call(s.auth?.store.module_remotes ?? {}, 'online-store')
  );
  // «Коди продажу» (ІМ1, ЕФ1) where the store sells on a broadcast or online.
  const saleCodes = useAuthStore((s) => {
    const remotes = s.auth?.store.module_remotes ?? {};
    return ['tiktok-live', 'online-store'].some((id) => Object.prototype.hasOwnProperty.call(remotes, id));
  });
  // The café's marketer keeps the menu half of the card (track МР): no shape,
  // recipe, register, excise, cost or stock — the server refuses those to it.
  const menuOnly = useMenuOnly();
  const registers = useMemo(() => (menuOnly ? [] : registerChoices(fiscal)), [fiscal, menuOnly]);
  const state = (location.state ?? null) as CardLocationState | null;
  const listSearch = state?.list ?? '';

  const [products, setProducts] = useState<Product[]>([]);
  const [tags, setTags] = useState<PosTag[]>([]);
  const [groups, setGroups] = useState<ModifierGroup[]>([]);
  const [techCards, setTechCards] = useState<Map<number, TechCardRow>>(new Map());
  const [snapshot, setSnapshot] = useState<ProductDraft | null>(null);
  const [draft, setDraft] = useState<ProductDraft | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(state?.flash ?? null);
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState(false);
  const galleryApi = useAuthStore(s => s.auth?.store.product_gallery);
  const [galleryEpoch, resetGallery] = useState(0);
  const [conflict, setConflict] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [saved, setSaved] = useState(false);
  // Bumped after every write, so the card's history under the form reads again.
  const [historyVersion, setHistoryVersion] = useState(0);
  const [sheet, setSheet] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  // The variants half of a NEW card: a garment picks them as a matrix, every
  // other vertical (and a composite) types one — exactly what the dialog does
  // on an existing card, only inline, because a card is created with its
  // variants in the one request.
  const [matrix, setMatrix] = useState<MatrixResult | null>(null);
  const [matrixReset, setMatrixReset] = useState(0);
  const [single, setSingle] = useState<NewVariantValues>(() => emptyVariant(vertical.defaultUnit));

  const flatTags = useMemo(() => flattenTags(tags), [tags]);
  const colours = useMemo(() => colourVocabulary(products), [products]);
  // The card's variants in the archive — read off the same list as the rest.
  const archivedVariants = useMemo(
    () => archivedVariantsOf(products.find((p) => p.id === productId)),
    [products, productId]
  );
  const maxDepth = vertical.maxCompositionDepth ?? 1;
  // What may go into this card's recipes: never itself, a recipe inside only
  // where the vertical allows it — and the ingredients first.
  const partOptions = useMemo(
    () => ingredientOptions(products, { excludeProductId: productId, maxDepth }),
    [products, productId, maxDepth]
  );
  const costs = useMemo(() => buildCostIndex(products), [products]);
  /** A product changed or made beside the card (an ingredient's price, a new ingredient). */
  const putProduct = useCallback((next: Product) => {
    setProducts((prev) => (prev.some((p) => p.id === next.id) ? prev.map((p) => (p.id === next.id ? next : p)) : [...prev, next]));
  }, []);
  const setIngredientCost = useCallback(
    async (variantId: number, baseMilli: number) => {
      putProduct(await api.updateVariant(variantId, { cost_milli: baseMilli }));
    },
    [putProduct]
  );

  // What a modifier's answer may take off the shelf: any variant, a recipe
  // included — the server expands it at checkout, so no depth cap here.
  const modifierOptions = useMemo(() => ingredientOptions(products), [products]);
  /** A question created or changed from this card: the list of them follows the server. */
  const onGroupSaved = useCallback((group: ModifierGroup) => {
    setGroups((prev) => (prev.some((g) => g.id === group.id) ? prev.map((g) => (g.id === group.id ? group : g)) : [...prev, group]));
  }, []);

  const diff = useMemo(() => (snapshot && draft ? diffProduct(snapshot, draft) : null), [snapshot, draft]);
  const useMatrix = draft ? supportsMatrix(vertical.attributes) && draft.shape === '' : false;
  const variantsTyped = useMatrix
    ? (matrix?.variants.length ?? 0) > 0
    : singleTyped(single, vertical.defaultUnit);
  const dirty =
    mode === 'create' ? (draft ? createDirty(draft, variantsTyped) : false) : diff ? isDirty(diff) : false;

  const gallery = sellsOnline && galleryApi && !snapshot?.imagesConflict &&
    (mode === 'create' || (snapshot?.hasImages && typeof snapshot.imagesVersion === 'number'));
  const locked = snapshot?.imagesConflict || (!gallery && (snapshot?.imagesVersion ?? 0) > 0);
  const colors = mode === 'create' && useMatrix ? matrix?.colors ?? [] :
    [...new Set((mode === 'create' ? [single] : draft?.variants ?? [])
      .map(v => v.attributes.color).filter((c): c is string => typeof c === 'string' && !!c))];
  const photoProblem = conflict ? 'Оберіть версію фото' :
    draft && (diff?.gallery || mode === 'create') && draft.photos.length
      ? galleryProblem(draft.photos, colors) : null;
  const blocked = !!photoProblem || (!!diff?.gallery && !gallery);

  const reload = useCallback(async (): Promise<Product | undefined> => {
    const [plist, tlist, glist, cards] = await Promise.all([
      api.getProducts(),
      api.getTags(),
      api.listModifierGroups(),
      // Empty for a shop with no composites — and never fails the page: the
      // card is the point here, the cost figure is a bonus beside it.
      menuOnly ? Promise.resolve([] as TechCardRow[]) : listTechCards().catch(() => [] as TechCardRow[]),
    ]);
    setProducts(plist);
    setTags(tlist);
    setGroups(glist);
    setTechCards(new Map(cards.map((c) => [c.variant_id, c])));
    return plist.find((p) => p.id === productId && p.is_active);
  }, [productId, menuOnly]);

  useEffect(() => {
    let alive = true;
    setSnapshot(null);
    setDraft(null);
    setNotFound(false);
    if (mode === 'create') {
      // The catalogue is still read: the colour vocabulary, the recipe parts
      // and the tags all come from it. The card itself starts blank.
      setDraft(emptyDraft());
      reload().catch(() => setError('Не вдалося завантажити'));
      return;
    }
    if (!Number.isInteger(productId) || productId <= 0) {
      setNotFound(true);
      return;
    }
    reload()
      .then((product) => {
        if (!alive) return;
        if (!product) {
          setNotFound(true);
          return;
        }
        const d = draftOf(product);
        setSnapshot(d);
        setDraft(d);
      })
      .catch(() => {
        if (alive) setError('Не вдалося завантажити');
      });
    return () => {
      alive = false;
    };
  }, [mode, productId, reload]);

  // «Збережено» lingers long enough to be read, then the bar goes quiet again.
  useEffect(() => {
    if (!saved) return;
    const t = window.setTimeout(() => setSaved(false), 2500);
    return () => window.clearTimeout(t);
  }, [saved]);

  const onLeave = useCallback((href: string) => setConfirm({ kind: 'leave', href }), []);
  useLeaveGuard(dirty, onLeave);

  const patchDraft = (patch: Partial<ProductDraft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  function changePhotos(update: (photos: Photo[]) => Photo[]) {
    setDraft(d => d && { ...d, photos: update(d.photos) });
    setSaved(false);
  }

  function resolvePhotos(keepMine: boolean) {
    if (!snapshot || !draft) return;
    patchDraft({
      imageUrl: snapshot.imageUrl,
      imagesVersion: snapshot.imagesVersion,
      photos: keepMine ? draft.photos : snapshot.photos,
    });
    if (!keepMine) resetGallery(n => n + 1);
    setConflict(false);
    setError(null);
  }

  const patchVariant = (variantId: number, patch: Partial<VariantDraft>) =>
    setDraft((d) =>
      d ? { ...d, variants: d.variants.map((v) => (v.id === variantId ? { ...v, ...patch } : v)) } : d
    );

  /**
   * The card after the server changed its rows (a variant added or archived):
   * the server's rows in the server's order, but each one the owner already
   * has open keeps what they typed into it — replacing the list wholesale
   * threw away an unsaved edit of another row. Applied to both halves, so the
   * new row is clean and the edited one is still dirty.
   */
  function mergeAdded(updated: Product) {
    const server = updated.variants.filter((v) => v.is_active).map(variantDraftOf);
    setSnapshot((s) => (s ? { ...s, variants: server } : s));
    setDraft((d) => {
      if (!d) return d;
      const mine = new Map(d.variants.map((v) => [v.id, v]));
      return { ...d, variants: server.map((v) => mine.get(v.id) ?? v) };
    });
  }

  async function writeVariants(rows: VariantDraft[], mode: ComponentsMode, before: ProductDraft): Promise<void> {
    // The article and the barcode go only when THIS card changed them: a card
    // read before another tab gave the variant its article must not erase it.
    const was = new Map(before.variants.map((v) => [v.id, v]));
    for (const row of rows) {
      try {
        await api.updateVariant(row.id, variantPayload(row, mode, menuOnly, was.get(row.id)));
      } catch (err) {
        throw new RowFailure(row, err);
      }
    }
  }

  /**
   * The product's shape and its variants, in whichever order the server will
   * accept — it enforces four rules and two of them are ordering rules:
   *
   * - a simple product may not carry a composition, so becoming composite has
   *   to happen **before** the compositions are written;
   * - a composite may not become simple while a composition still exists, so
   *   those have to be cleared **first** — on every variant that still has one
   *   on the server, not only the rows the owner touched;
   * - a derived composite needs every variant composed, so simple → derived
   *   cannot be one write. It goes through `own` (which has no such rule),
   *   the compositions land, and only then the mode flips. If that last step
   *   is refused — a derived composite may not hold stock — the product stays
   *   a perfectly valid `own` composite and the message says what to do.
   *
   * Only the CHANGED rows are written otherwise: a card of twelve sizes with
   * one price fixed is one request, not twelve.
   */
  async function saveShapeAndVariants(current: ProductDraft, before: ProductDraft): Promise<void> {
    const d = diffProduct(before, current);
    const details = detailsPatch(before, current);
    const changed = d.variants;

    if (!d.shape) {
      // A bottle's size (ДК5) needs excise goods with a УКТ ЗЕД, so a size
      // being cleared goes BEFORE the product stops being excise, and a new
      // one after it becomes excise — the other rows keep their order.
      const hadBottle = new Set(before.variants.filter((v) => (v.bottleMl ?? '').trim() !== '').map((v) => v.id));
      const clearing = changed.filter((v) => hadBottle.has(v.id) && (v.bottleMl ?? '').trim() === '');
      await writeVariants(clearing, current.shape ? 'keep' : 'omit', before);
      if (d.details) await api.updateProduct(productId, details);
      await writeVariants(
        changed.filter((v) => !clearing.includes(v)),
        current.shape ? 'keep' : 'omit',
        before
      );
      return;
    }

    if (current.shape === '') {
      const hadComposition = new Set(before.variants.filter((v) => v.components.length > 0).map((v) => v.id));
      const toClear = current.variants.filter((v) => hadComposition.has(v.id) || changed.includes(v));
      await writeVariants(toClear, 'clear', before);
      await api.updateProduct(productId, { ...details, kind: 'simple' });
      return;
    }

    await api.updateProduct(productId, { ...details, kind: 'composite', stock_mode: 'own' });
    await writeVariants(changed, 'keep', before);
    if (current.shape === 'derived') {
      await api.updateProduct(productId, { stock_mode: 'derived' });
    }
  }

  /**
   * A new card is one request that carries its variants, then the questions
   * and the tags — each in its own `catch`, because the product EXISTS the
   * moment the first call returns. The page then leaves for the card at once:
   * a filled form that stays on screen after a failed follow-up is how a
   * second «Створити» used to make a duplicate.
   */
  async function createNew() {
    if (!draft || saving || blocked) return;
    setError(null);
    if (draft.name.trim() === '') {
      setError('Вкажіть назву');
      return;
    }
    if (useMatrix) {
      if (!matrix || matrix.problem || matrix.variants.length === 0) {
        setError(matrix?.problem ?? 'Оберіть кольори й розміри');
        return;
      }
    } else if (uahInputToCents(single.price) <= 0) {
      setError('Вкажіть ціну');
      return;
    }
    setSaving(true);
    // An uploaded URL identifies this creation even if the POST reply was lost;
    // a card with no photos has nothing of the kind, so it is never looked for.
    const withPhotos = !!gallery && draft.photos.length > 0;
    const findCreated = async () => {
      const list = await api.getProducts();
      const matches = list.filter(p => p.name === draft.name.trim() &&
        !products.some(old => old.id === p.id) && samePhotos(draft.photos, draftOf(p).photos));
      return matches.length === 1 ? matches[0] : null;
    };
    try {
      let created: Product | null = null;
      if (uncertain) {
        // The last «Створити» got no answer: look before making a second card.
        const found = await findCreated().catch(() => undefined);
        if (found === undefined) {
          setError('Не вдалося перевірити список товарів. Натисніть «Створити» ще раз.');
          setSaving(false);
          return;
        }
        setUncertain(false);
        created = found;
      }
      created ??= await api.createProduct({
        ...detailsOf(draft),
        // A card with no photos keeps its gallery at version 0, as an old till's card does.
        ...(gallery ? { image_url: undefined, ...(withPhotos && { images: photoPayload(draft.photos) }) } : {}),
        ...(draft.shape ? { kind: 'composite' as const, stock_mode: draft.shape } : {}),
        variants: useMatrix
          ? matrix!.variants
          : [newVariantInput(single, draft.shape, isWeighedUnit(vertical, single.unit), menuOnly)],
      }).catch(async (err: unknown) => {
        const status = (err as { response?: { status?: number } })?.response?.status;
        if (!withPhotos || (status && status < 500)) throw err;
        const found = await findCreated().catch(() => null);
        if (found) return found;
        setUncertain(true);
        setError('Не отримано відповіді. Натисніть «Створити» ще раз: спершу перевіримо, чи товар уже є в списку.');
        setSaving(false);
        return null;
      });
      if (!created) return;
      const undone: string[] = [];
      if (draft.groupIds.length) {
        await api.setProductModifierGroups(created.id, draft.groupIds).catch(() => undone.push('модифікатори'));
      }
      if (draft.tagIds.length) {
        await api.setProductTags(created.id, draft.tagIds).catch(() => undone.push('мітки'));
      }
      const flashText = undone.length
        ? `Товар створено, але не збережено: ${undone.join(', ')} — оберіть їх ще раз і натисніть «Зберегти»`
        : undefined;
      navigate(`/admin/products/${created.id}`, {
        replace: true,
        state: { list: listSearch, ...(flashText ? { flash: flashText } : {}) },
      });
    } catch (err) {
      setError(requestErrorMessage(err, batchErrorMessage(err, 'Не вдалося створити товар')));
      setSaving(false);
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (mode === 'create') {
      await createNew();
      return;
    }
    await saveEdits(false);
  }

  /** `confirmed` — the owner has already agreed to erase the articles this save clears. */
  async function saveEdits(confirmed: boolean) {
    if (!draft || !snapshot || !diff || saving || blocked || !dirty) return;
    setError(null);
    setFlash(null);
    setRowErrors({});
    if (draft.name.trim() === '') {
      setError('Вкажіть назву');
      return;
    }
    // Only what is sold needs a selling price: an ingredient or a prep (a
    // semi-finished written for a batch, §7u) keeps 0 — «Техкарти» already
    // asks the same way (`RecipeDialog`), and the server takes 0.
    const unpriced = draft.sellable ? diff.variants.filter((v) => uahInputToCents(v.price) <= 0) : [];
    if (unpriced.length > 0) {
      setRowErrors(Object.fromEntries(unpriced.map((v) => [v.id, 'Вкажіть ціну'])));
      setError('Вкажіть ціну');
      return;
    }
    // An emptied article is asked about before it is written: it is the one
    // code the shop invents itself, and nothing can bring it back afterwards.
    const cleared = clearedArticles(snapshot, draft);
    if (!confirmed && cleared.length > 0) {
      setConfirm({ kind: 'clearSku', skus: cleared.map((c) => c.sku) });
      return;
    }

    setSaving(true);
    let writingPhotos = false;
    try {
      await saveShapeAndVariants(draft, snapshot);
      if (diff.gallery) {
        writingPhotos = true;
        await api.updateProduct(productId, {
          images: photoPayload(draft.photos),
          images_version: draft.imagesVersion,
          ...(draft.imagesVersion === 0 ? { expected_cover: draft.imageUrl } : {}),
        });
        writingPhotos = false;
      }
      if (diff.tags) await api.setProductTags(productId, draft.tagIds);
      // Sent whole, like tags: an empty list is how a question is taken away.
      if (diff.groups) await api.setProductModifierGroups(productId, draft.groupIds);
      const fresh = await reload();
      if (fresh) {
        const d = draftOf(fresh);
        setSnapshot(d);
        setDraft(d);
      }
      resetGallery(n => n + 1);
      setSaved(true);
      setHistoryVersion((v) => v + 1);
    } catch (err) {
      if (writingPhotos) {
        // Details and variants were acknowledged before the gallery PATCH.
        // Keep that progress even if the connection is still down on reload.
        setSnapshot({
          ...draft,
          photos: snapshot.photos,
          tagIds: snapshot.tagIds,
          groupIds: snapshot.groupIds,
        });
        const prefix = diff.variants.length ? 'Варіанти збережено. ' : '';
        setError(prefix + requestErrorMessage(err, 'Не вдалося підтвердити збереження фото'));
      } else if (err instanceof RowFailure) {
        const message = batchErrorMessage(err.cause, 'Не вдалося зберегти варіант');
        setRowErrors({ [err.row.id]: message });
        setError(`${rowName(err.row)}: ${message}`);
      } else if (draft.imageUrl !== snapshot.imageUrl) {
        setError(requestErrorMessage(err, 'Не вдалося зберегти товар'));
      } else {
        setError(saveErrorMessage(err, 'Не вдалося зберегти'));
      }
      // Whatever was written before the failure is the server's now: the
      // snapshot takes it, the draft keeps what was typed, and «Зберегти»
      // stays lit for exactly what is still unsaved.
      try {
        const fresh = await reload();
        if (fresh) {
          const latest = draftOf(fresh);
          setSnapshot(latest);
          // A gallery failure follows all variant and detail writes. Keep
          // only still-pending fields, never stale prices from another tab.
          if (writingPhotos) {
            setDraft({
              ...latest,
              photos: draft.photos,
              imageUrl: draft.imageUrl,
              imagesVersion: draft.imagesVersion,
              tagIds: diff.tags ? draft.tagIds : latest.tagIds,
              groupIds: diff.groups ? draft.groupIds : latest.groupIds,
            });
          }
          if (!gallery) {
            // Only imageUrl is editable here. The API may also mirror it in images.
            patchDraft({
              photos: latest.photos,
              imageUrl: draft.imageUrl === snapshot.imageUrl ? latest.imageUrl : draft.imageUrl,
            });
          }
          if (gallery) {
            const matched = latest.hasImages && samePhotos(latest.photos, draft.photos);
            if (!diff.gallery || matched) {
              patchDraft({ photos: latest.photos, imageUrl: latest.imageUrl, imagesVersion: latest.imagesVersion });
              resetGallery(n => n + 1);
              if (writingPhotos && matched) {
                setError(null);
                setFlash('Фото збережено');
                setHistoryVersion(v => v + 1);
              }
            } else if (latest.imagesVersion !== draft.imagesVersion || latest.imageUrl !== draft.imageUrl ||
              (writingPhotos && (err as { response?: { status?: number } })?.response?.status === 409)) {
              setConflict(true);
            }
          }
        }
      } catch {
        /* keep the last confirmed state for the next save */
      }
    } finally {
      setSaving(false);
    }
  }

  async function archiveVariant(variantId: number) {
    try {
      mergeAdded(await api.archiveVariant(variantId));
      setHistoryVersion((v) => v + 1);
      await reload();
    } catch {
      setError('Не вдалося архівувати варіант');
    }
  }

  /** Out of the archive: the variant sells again, with the article and stock it kept. */
  async function restoreVariant(variantId: number) {
    setError(null);
    try {
      mergeAdded(await api.updateVariant(variantId, { is_active: true }));
      setHistoryVersion((v) => v + 1);
      await reload();
    } catch (e) {
      setError(requestErrorMessage(e, 'Не вдалося повернути варіант'));
    }
  }

  function runConfirm(c: Confirm) {
    setConfirm(null);
    if (c.kind === 'leave') navigate(c.href);
    else if (c.kind === 'clearSku') void saveEdits(true);
    else if (c.kind === 'discard') {
      resetGallery(n => n + 1);
      setConflict(false);
      setUncertain(false);
      if (mode === 'create') {
        setDraft(emptyDraft());
        setMatrix(null);
        setMatrixReset((n) => n + 1);
        setSingle(emptyVariant(vertical.defaultUnit));
      } else if (snapshot) {
        setDraft(snapshot);
      }
      setRowErrors({});
      setError(null);
    } else void archiveVariant(c.id);
  }

  // A boutique is not asked what a composite is, nor for a dish's words — but a
  // card that already HAS them keeps them on screen (a store that changed its
  // vertical, a florist's bouquet): hiding existing data is not cleaning up.
  const scope = productFormScope(vertical);
  const showShape = !menuOnly && (scope.canComposite || (snapshot?.shape ?? '') !== '');
  // The published menu (for «Як бачить гість») and the store's cork fee (for
  // its note): asked once, only where the store has a guest menu at all.
  const [menuUrl, setMenuUrl] = useState<string | null>(null);
  const [corkageId, setCorkageId] = useState<number | null>(null);
  useEffect(() => {
    if (mode !== 'edit' || !scope.askDishFacts) return;
    let live = true;
    void readGuestMenuUrl().then((url) => live && setMenuUrl(url));
    void readCorkageProductId().then((id) => live && setCorkageId(id));
    return () => {
      live = false;
    };
  }, [mode, scope.askDishFacts]);

  // Only the marketer gets the hint (МР5); the owner has the recipe itself.
  // What the saved recipe suggests for the allergen chips — for the owner and
  // the marketer alike; a hint under the chips, never a tick.
  const allergenHintsOf = useMemo(
    () => (mode === 'edit' ? allergenHints(products.find((p) => p.id === productId), products) : []),
    [mode, products, productId]
  );
  const recipeWordsOf = useMemo(
    () => (menuOnly ? recipeWords(products.find((p) => p.id === productId)) : []),
    [menuOnly, products, productId]
  );
  // A shop that sells online ticks «Новинка», «Хіт», «Рекомендуємо» for its
  // website in the side column's «На сайті» (ПШ4-А) — the café's six stay on
  // the dish, with its facts.
  const askSiteLabels = sellsOnline && !scope.askDishFacts;
  // Those three are the website's ticks there, not a dish's facts: a card that
  // carries only them must not grow the guest-menu block (composition,
  // allergens, the six labels) in the main column.
  const dishLabels = askSiteLabels
    ? (snapshot?.menuLabels ?? []).filter((code) => !SITE_LABEL_CODES.includes(code))
    : (snapshot?.menuLabels ?? []);
  const showDishFacts =
    scope.askDishFacts ||
    !!snapshot?.composition ||
    (snapshot?.allergens.length ?? 0) > 0 ||
    dishLabels.length > 0;
  // «Підакцизний» where the vertical sells beer, alcohol or tobacco (a bar, a
  // grocery), never on a children's shirt — but a card that already IS excise
  // keeps its fields: hiding existing data is not cleaning up.
  const askExcise = !menuOnly && (vertical.exciseGoods !== false || snapshot?.fiscalExcise === true);
  const backTo = `/admin/products${listSearch}`;
  const titleRef = useRef<string>('');
  if (snapshot) titleRef.current = snapshot.name;
  const title = mode === 'create' ? 'Новий товар' : titleRef.current || 'Товар';

  if (notFound) {
    return (
      <div className="animate-fade-up text-sq-text">
        <PageHeader glyph={Package} title="Такого товару немає" back={{ to: backTo, label: menuOnly ? 'Меню' : 'Товари' }} />
        <p className="text-[15px] text-sq-secondary">
          Картку могли архівувати, або посилання застаріло.{' '}
          <Link to={backTo} className="sq-link">
            До списку товарів
          </Link>
        </p>
      </div>
    );
  }

  const sheetVariant = sheet != null ? draft?.variants.find((v) => v.id === sheet) : undefined;

  return (
    <div className="animate-fade-up text-sq-text">
      <PageHeader
        glyph={Package}
        title={title}
        back={{ to: backTo, label: menuOnly ? 'Меню' : 'Товари' }}
        actions={
          mode === 'edit' && menuUrl && draft && !draft.menuHidden ? (
            <a
              href={guestDishUrl(menuUrl, productId)}
              target="_blank"
              rel="noreferrer"
              className="sq-btn-quiet"
              data-testid="guest-view"
            >
              <QrCode size={20} />
              Як бачить гість
            </a>
          ) : undefined
        }
      />

      {flash && (
        <div className="mb-5 rounded-sq bg-amber-50 text-amber-800 px-4 py-3 text-sm" role="status">
          {flash}
        </div>
      )}
      {error && (
        <div className="mb-5 rounded-sq bg-red-50 text-red-700 px-4 py-3 text-sm" role="alert">
          {error}
        </div>
      )}

      {!draft ? (
        <p className="text-[15px] text-sq-muted">Завантаження…</p>
      ) : (
        <form onSubmit={(e) => void save(e)} aria-label={title}>
          <fieldset disabled={saving} className="min-w-0 p-0 m-0 border-0">
            <div className="grid lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-x-10 gap-y-8 items-start">
              <div className="min-w-0 space-y-8">
                <section className="space-y-4">
                  <SectionHead title="Основне" />
                  <ProductFields
                    photoField={gallery ? (
                      <ProductGallery key={galleryEpoch} photos={draft.photos} colors={colors} change={changePhotos}
                        server={conflict ? snapshot?.photos : undefined} resolve={resolvePhotos} />
                    ) : locked ? (
                      <div className="sm:col-span-2 space-y-2">
                        {snapshot?.imageUrl && <img className="w-28 rounded-sq" alt="Обкладинка"
                          src={assetUrl(snapshot.imageUrl) ?? undefined} />}
                        <p>{snapshot?.imagesConflict ? 'Обкладинка не збігається з галереєю. Зверніться до підтримки.'
                          : 'Галерея недоступна. Обкладинка лише для перегляду.'}</p>
                      </div>
                    ) : undefined}
                    value={draft}
                    onPatch={patchDraft}
                    showShape={showShape}
                    showDishFacts={showDishFacts}
                    // The website's own name and its buyers' «Опис» (migration
                    // 153) — only where the store sells online.
                    online={sellsOnline}
                    // The marketer writes the guest's composition with the
                    // recipe's words at hand — names only (МР5).
                    recipeWords={menuOnly ? recipeWordsOf : undefined}
                    allergenHints={allergenHintsOf}
                  />
                </section>
                {mode === 'create' ? (
                  <section className="space-y-4">
                    <SectionHead title="Варіанти" />
                    {useMatrix ? (
                      <VariantMatrix
                        unit={vertical.defaultUnit}
                        vocabulary={colours}
                        autoBarcode={vertical.autoBarcode === true}
                        onChange={setMatrix}
                        resetKey={matrixReset}
                        tagIds={draft.tagIds}
                      />
                    ) : (
                      <NewVariantFields
                        vertical={vertical}
                        value={single}
                        onChange={setSingle}
                        shape={draft.shape}
                        partOptions={partOptions}
                        tagIds={draft.tagIds}
                      />
                    )}
                  </section>
                ) : (
                  <VariantsSection
                    variants={draft.variants}
                    weighedUnits={vertical.weighedUnits ?? []}
                    derived={draft.shape === 'derived'}
                    composite={draft.shape !== ''}
                    rowErrors={rowErrors}
                    onPatch={patchVariant}
                    onOpen={setSheet}
                    onAdd={() => setAdding(true)}
                    addLabel={useMatrix ? 'Додати варіанти' : 'Додати варіант'}
                  />
                )}
                {mode === 'edit' && (
                  <ArchivedVariants
                    variants={archivedVariants}
                    weighedUnits={vertical.weighedUnits ?? []}
                    onRestore={restoreVariant}
                  />
                )}
                {/* The broadcast's codes (ЕФ1): a code per colour by default, saved by
                    their own button — they are the card's list, not a variant's field. */}
                {mode === 'edit' && saleCodes && !menuOnly && (
                  <SaleCodesSection
                    productId={productId}
                    variants={draft.variants.map((v) => ({ id: v.id, label: v.label, attributes: v.attributes }))}
                    tagIds={draft.tagIds}
                  />
                )}
                {/* The recipe on the card itself, a tab per size — not behind
                    a variant's «⋯». A sold dish with none is offered one. */}
                {mode === 'edit' && !menuOnly && (draft.shape !== '' || (scope.canComposite && scope.askDishFacts && draft.sellable)) && (
                  <RecipeSection
                    draft={draft}
                    productId={productId}
                    products={products}
                    options={partOptions}
                    costs={costs}
                    units={vertical.units}
                    dish={scope.askDishFacts}
                    onPatchDraft={patchDraft}
                    onPatchVariant={patchVariant}
                    onProductCreated={putProduct}
                    onSetCost={setIngredientCost}
                  />
                )}
                {/* A dish's questions are half of what it is, so they sit in
                    the wide column under its sizes and prices; a shop that
                    sells no dishes keeps them in the side column. */}
                {scope.askDishFacts && (
                  <section className="space-y-3">
                    <SectionHead title="Модифікатори" count={draft.groupIds.length || undefined} />
                    <ProductModifiers
                      groups={groups}
                      products={products}
                      value={draft.groupIds}
                      onChange={(groupIds) => patchDraft({ groupIds })}
                      productId={mode === 'edit' ? productId : undefined}
                      productName={draft.name.trim()}
                      tagIds={draft.tagIds}
                      options={modifierOptions}
                      dish
                      onGroupSaved={onGroupSaved}
                    />
                  </section>
                )}
              </div>
              <ProductSide
                value={draft}
                onPatch={patchDraft}
                flatTags={flatTags}
                groups={groups}
                products={products}
                productId={mode === 'edit' ? productId : undefined}
                modifierOptions={modifierOptions}
                dish={scope.askDishFacts}
                onGroupSaved={onGroupSaved}
                showModifiers={!scope.askDishFacts}
                techCards={techCards}
                variants={draft.variants}
                askMenuHidden={scope.askDishFacts}
                askOnlineHidden={sellsOnline}
                askSiteLabels={askSiteLabels}
                askTillHome={offersTillHome(vertical.id)}
                registers={registers}
                askExcise={askExcise}
                fiscalOn={fiscal?.enabled === true}
                corkage={mode === 'edit' && corkageId === productId}
              />
            </div>
          </fieldset>

          <div className="sticky bottom-0 z-10 mt-10 -mx-5 md:-mx-12 px-5 md:px-12 py-3 bg-sq-bg/95 backdrop-blur border-t border-sq-divider flex items-center gap-3">
            <span role="status" aria-live="polite" className="text-[15px] text-sq-secondary">
              {photoProblem ?? (saved ? 'Збережено' : dirty ? 'Зміни не збережено' : '')}
            </span>
            <div className="ml-auto flex items-center gap-2">
              {dirty && (
                <button type="button" disabled={saving} onClick={() => setConfirm({ kind: 'discard' })} className="sq-btn-quiet">
                  Скасувати
                </button>
              )}
              <button
                type="submit"
                disabled={!dirty || saving || blocked}
                className="pos-btn-primary min-h-11 px-6 rounded-sq text-[15px] disabled:opacity-50"
              >
                {mode === 'create' ? (saving ? 'Створюємо…' : 'Створити') : saving ? 'Збереження…' : 'Зберегти'}
              </button>
            </div>
          </div>
        </form>
      )}

      {mode === 'edit' && draft && !menuOnly && <ProductHistory productId={productId} version={historyVersion} />}

      {sheetVariant && draft && (
        <VariantSheet
          key={sheetVariant.id}
          variant={sheetVariant}
          shape={draft.shape}
          vertical={vertical}
          colours={colours}
          tagIds={draft.tagIds}
          bottle={
            menuOnly
              ? undefined
              : { excise: { on: draft.fiscalExcise, perUnit: draft.excisePerUnit, uktzed: draft.uktzed } }
          }
          onApply={(next) => {
            patchVariant(next.id, next);
            setSheet(null);
          }}
          onArchive={(next) => {
            patchVariant(next.id, next);
            setSheet(null);
            setConfirm({ kind: 'archiveVariant', id: next.id });
          }}
          onClose={() => setSheet(null)}
        />
      )}

      {adding && draft && (
        <AddVariantsDialog
          productId={productId}
          vertical={vertical}
          colours={colours}
          existing={draft.variants}
          archived={archivedVariants}
          shape={draft.shape}
          partOptions={partOptions}
          tagIds={draft.tagIds}
          onAdded={(updated) => {
            mergeAdded(updated);
            setAdding(false);
            setHistoryVersion((v) => v + 1);
            void reload();
          }}
          onClose={() => setAdding(false)}
        />
      )}

      {confirm &&
        createPortal(
          confirm.kind === 'leave' ? (
            <ConfirmSheet
              title="Піти без збереження?"
              message="Зміни на картці не збережено."
              confirmLabel="Піти"
              tone="danger"
              onConfirm={() => runConfirm(confirm)}
              onCancel={() => setConfirm(null)}
            />
          ) : confirm.kind === 'discard' ? (
            <ConfirmSheet
              title="Скасувати зміни?"
              message={mode === 'create' ? 'Картка очиститься.' : 'Картка повернеться до збереженого.'}
              confirmLabel="Скасувати зміни"
              tone="danger"
              onConfirm={() => runConfirm(confirm)}
              onCancel={() => setConfirm(null)}
            />
          ) : confirm.kind === 'clearSku' ? (
            <ConfirmSheet
              title={confirm.skus.length === 1 ? 'Стерти артикул?' : 'Стерти артикули?'}
              message={
                confirm.skus.length === 1
                  ? `Артикул ${confirm.skus[0]} буде стерто. Пошук за ним більше не знайде цей товар.`
                  : `Артикули ${confirm.skus.join(', ')} буде стерто. Пошук за ними більше не знайде ці товари.`
              }
              confirmLabel={confirm.skus.length === 1 ? 'Стерти артикул' : 'Стерти артикули'}
              tone="danger"
              onConfirm={() => runConfirm(confirm)}
              onCancel={() => setConfirm(null)}
            />
          ) : (
            <ConfirmSheet
              title="Архівувати варіант?"
              message={archiveQuestion(
                snapshot?.variants.find((v) => v.id === confirm.id),
                {
                  stock: !menuOnly,
                  codes: !menuOnly,
                  weighed: (vertical.weighedUnits ?? []).includes(
                    snapshot?.variants.find((v) => v.id === confirm.id)?.unit ?? ''
                  ),
                }
              )}
              confirmLabel="Архівувати"
              tone="danger"
              onConfirm={() => runConfirm(confirm)}
              onCancel={() => setConfirm(null)}
            />
          ),
          document.body
        )}
    </div>
  );
}
