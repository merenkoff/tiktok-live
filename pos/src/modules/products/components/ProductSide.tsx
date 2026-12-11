// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import type { ModifierGroup, PosTag, Product } from '@pos/platform';
import { SectionHead } from '@pos/platform/ui';
import { MenuLabelPicker } from './MenuLabelPicker';
import { SITE_LABEL_CODES } from './siteLabels';
import { ProductModifiers } from './ProductModifiers';
import type { ComponentOption } from './componentOptions';
import { TagDot } from './TagDot';
import { TechCardLine } from './TechCardLine';
import { captionClass, checkboxClass } from './formStyles';
import { tagPathLabel } from './tagLabels';
import type { TechCardRow } from '../data/techCardsApi';
import { rowName, type ProductDraft } from '../lib/productDraft';
import type { RegisterChoice } from '../lib/registerChoices';
import { useMenuOnly } from '../lib/menuOnly';

type Fields = Pick<
  ProductDraft,
  | 'name'
  | 'sellable'
  | 'menuHidden'
  | 'onlineHidden'
  | 'menuLabels'
  | 'tillHome'
  | 'fiscalRegister'
  | 'fiscalExcise'
  | 'excisePerUnit'
  | 'uktzed'
  | 'tagIds'
  | 'groupIds'
>;

/** «Продається на касі» — the same switch on every card. */
export function SellableField({ checked, onChange }: { checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <label className="flex items-start gap-2.5 text-[15px] text-sq-text cursor-pointer sm:col-span-2">
      <input
        type="checkbox"
        className={`${checkboxClass} mt-1`}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        Продається на касі
        <span className="block text-[13px] text-sq-muted">
          Вимкніть для інгредієнта чи заготовки: склад і рецепти його бачать, екран продажу — ні
        </span>
      </span>
    </label>
  );
}

/**
 * «На головному екрані каси» (migration 112): the cashier finds the card the
 * moment the till opens, before any folder. Where nothing is ticked the home
 * screen is what sold most in 30 days, so the hint says so.
 */
export function TillHomeField({ checked, onChange }: { checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <label className="flex items-start gap-2.5 text-[15px] text-sq-text cursor-pointer sm:col-span-2">
      <input
        type="checkbox"
        className={`${checkboxClass} mt-1`}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        data-testid="till-home"
      />
      <span>
        На головному екрані каси
        <span className="block text-[13px] text-sq-muted">
          Касир побачить товар одразу, без папок. Поки нічого не позначено, там товари, що продаються найчастіше
        </span>
      </span>
    </label>
  );
}

/**
 * «Не показувати в QR-меню» — for a kitchen vertical only, the one kind of
 * store with a guest menu: the cork fee the waiter rings, a bag, a deposit.
 * The till still sells it; the guest never reads it (migration 083).
 */
export function MenuHiddenField({ checked, onChange }: { checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <label className="flex items-start gap-2.5 text-[15px] text-sq-text cursor-pointer sm:col-span-2">
      <input
        type="checkbox"
        className={`${checkboxClass} mt-1`}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        Не показувати в QR-меню
        <span className="block text-[13px] text-sq-muted">
          Для коркового збору, пакета чи депозиту: касир і офіціант додають його в чек, а гість у меню не бачить
        </span>
      </span>
    </label>
  );
}

/**
 * «Не показувати на сайті» — only where the store sells online (the
 * `online-store` module, track ІМ): kept off the website, still sold at the
 * till. Archived products never show on the website anyway.
 */
export function OnlineHiddenField({ checked, onChange }: { checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <label className="flex items-start gap-2.5 text-[15px] text-sq-text cursor-pointer sm:col-span-2">
      <input
        type="checkbox"
        className={`${checkboxClass} mt-1`}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        Не показувати на сайті
        <span className="block text-[13px] text-sq-muted">
          Товар продається на касі, але покупці в інтернет-магазині його не бачать
        </span>
      </span>
    </label>
  );
}

/**
 * The website's ticks «Новинка», «Хіт», «Рекомендуємо» (track ПШ, ПШ4-А,
 * ПШ-Д15) — the same word «Рекомендуємо» on the card, in the list's row and
 * over the storefront's block. Asked for goods the site shows; a product
 * taken off the site (or no longer sold at the till) that still carries a tick
 * keeps the chips, with a line saying nobody sees them, so the tick the
 * list's row leads to can always be taken off here.
 */
export function SiteLabelsField({
  value,
  onPatch,
}: {
  value: Pick<ProductDraft, 'sellable' | 'onlineHidden' | 'menuLabels'>;
  onPatch: (patch: { menuLabels: string[] }) => void;
}) {
  const onSite = value.sellable && !value.onlineHidden;
  const ticked = value.menuLabels.some((code) => SITE_LABEL_CODES.includes(code));
  if (!onSite && !ticked) return null;
  return (
    <MenuLabelPicker
      value={value.menuLabels}
      onChange={(menuLabels) => onPatch({ menuLabels })}
      codes={SITE_LABEL_CODES}
      title="Позначки"
      hint={
        onSite ? (
          <>
            «Новинка» і «Хіт» — значки на картці товару, «Рекомендуємо» — добірка на головній, коли так позначено
            щонайменше 4 товари в наявності. Ставите й знімаєте їх ви самі.
          </>
        ) : (
          <span className="text-amber-700" data-testid="site-labels-unseen">
            {value.sellable
              ? 'Товар не показується на сайті, тож цих позначок ніхто не бачить. Зніміть їх або поверніть товар на сайт.'
              : 'Товар не продається на касі, тож на сайті його немає і цих позначок ніхто не бачить. Зніміть їх.'}
          </span>
        )
      }
    />
  );
}

/**
 * «Каса» — which register (which ФОП) the product is sold through (track ДК,
 * TechDocs/POS_DUAL_REGISTER.md §4.2). Only in a store with a register 2.
 */
export function RegisterField({
  value,
  choices,
  onChange,
}: {
  value: number;
  choices: RegisterChoice[];
  onChange: (next: number) => void;
}) {
  // A product put on a register that has since been switched off still says so.
  const known = choices.some((c) => c.registerNo === value);
  return (
    <label className="block sm:col-span-2">
      <span className={captionClass}>Каса</span>
      <select
        className="mt-1 w-full min-h-11 rounded-[10px] bg-sq-surface ring-1 ring-inset ring-sq-divider px-3 text-[15px] text-sq-text"
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        data-testid="product-fiscal-register"
      >
        {choices.map((c) => (
          <option key={c.registerNo} value={c.registerNo}>
            {c.label}
          </option>
        ))}
        {!known && <option value={value}>Каса {value} (вимкнена — продається через касу 1)</option>}
      </select>
      <span className="block mt-1 text-[13px] text-sq-muted">
        Через яку касу пробивається: усе підакцизне (алкоголь, пиво) — на касу ФОП, що має ліцензію
      </span>
    </label>
  );
}

/**
 * Excise goods (track ДК, ДК4): beer and alcohol carry the 5 % retail excise
 * on their receipt line, with the УКТ ЗЕД; a bottle sold whole also carries
 * its stamp, scanned at the sale.
 *
 * Asked in every store, with ПРРО or without (decision Д17 as the owner
 * revised it on 2026-11-30): the stamps and the open bottles are the till's
 * own bookkeeping and work before the first fiscal receipt, and a bar fills
 * its cards before it connects the register. Only the excise LINE needs a
 * registered receipt, so a store without ПРРО is told when it will appear.
 */
export function ExciseFields({
  value,
  onPatch,
  fiscalOn = true,
}: {
  value: Pick<ProductDraft, 'fiscalExcise' | 'excisePerUnit' | 'uktzed'>;
  onPatch: (patch: Partial<Pick<ProductDraft, 'fiscalExcise' | 'excisePerUnit' | 'uktzed'>>) => void;
  /** The store registers its receipts with ПРРО; without it there is no excise line yet. */
  fiscalOn?: boolean;
}) {
  return (
    <div className="space-y-3" data-testid="product-excise">
      <label className="flex items-start gap-2.5 text-[15px] text-sq-text cursor-pointer">
        <input
          type="checkbox"
          className={`${checkboxClass} mt-1`}
          checked={value.fiscalExcise}
          onChange={(e) => onPatch({ fiscalExcise: e.target.checked })}
          data-testid="product-excise-flag"
        />
        <span>
          Підакцизний (алкоголь, пиво, тютюн)
          <span className="block text-[13px] text-sq-muted" data-testid="product-excise-hint">
            {fiscalOn
              ? 'У чеку — рядок акцизу 5 %. Підакцизне пробивається касою ФОП, що має ліцензію'
              : "Рядок акцизу 5 % з'явиться у фіскальному чеку, коли ввімкнете ПРРО на екрані «Фіскалізація». Марки й розлив каса веде вже зараз"}
          </span>
        </span>
      </label>
      {value.fiscalExcise && (
        <>
          <label className="block">
            <span className={captionClass}>УКТ ЗЕД</span>
            <input
              className="mt-1 w-full min-h-11 rounded-[10px] bg-sq-surface ring-1 ring-inset ring-sq-divider px-3 text-[15px] tabular-nums"
              inputMode="numeric"
              placeholder="2208601100"
              value={value.uktzed}
              onChange={(e) => onPatch({ uktzed: e.target.value.replace(/[^\d\s]/g, '') })}
              data-testid="product-uktzed"
            />
            <span className="block mt-1 text-[13px] text-sq-muted">Від 4 до 10 цифр, з накладної постачальника</span>
          </label>
          <label className="flex items-start gap-2.5 text-[15px] text-sq-text cursor-pointer">
            <input
              type="checkbox"
              className={`${checkboxClass} mt-1`}
              checked={value.excisePerUnit}
              onChange={(e) => onPatch({ excisePerUnit: e.target.checked })}
              data-testid="product-excise-per-unit"
            />
            <span>
              Марка на кожну одиницю (ціла пляшка)
              <span className="block text-[13px] text-sq-muted">
                Касир чи офіціант сканує акцизну марку кожної пляшки — її номер іде в чек. Для розливу не ставте
              </span>
            </span>
          </label>
        </>
      )}
    </div>
  );
}

/**
 * The card's side column: how the product shows at the till — on the sell
 * screen or not, under which tags, asking which questions — and, for a
 * composite, what each variant costs to assemble.
 */
export function ProductSide({
  value,
  onPatch,
  flatTags,
  groups,
  products = [],
  productId,
  modifierOptions = [],
  dish = true,
  onGroupSaved,
  showModifiers = true,
  techCards,
  variants,
  askMenuHidden = false,
  askOnlineHidden = false,
  askSiteLabels = false,
  askTillHome = false,
  registers = [],
  askExcise = false,
  fiscalOn = true,
  corkage = false,
}: {
  value: Fields;
  /** This card is the store's cork fee (migration 105): its price is the fee the guest reads. */
  corkage?: boolean;
  onPatch: (patch: Partial<Fields>) => void;
  /** Offer «Не показувати в QR-меню» — only where the store has a guest menu. */
  askMenuHidden?: boolean;
  /** Offer «Не показувати на сайті» — where the store runs the online store. */
  askOnlineHidden?: boolean;
  /**
   * Offer the website's ticks «Новинка», «Хіт», «Рекомендуємо» (ПШ4-А) in «На
   * сайті» — a store that sells online and is not a kitchen (a café ticks its
   * six on the dish). Only with `askOnlineHidden`, which draws that section.
   */
  askSiteLabels?: boolean;
  /** Offer «На головному екрані каси» — where the till's catalog has a home screen. */
  askTillHome?: boolean;
  /** The store's registers; empty (one register) asks nothing. */
  registers?: RegisterChoice[];
  /** Ask the excise questions — every store's owner, never the marketer (Д17). */
  askExcise?: boolean;
  /** ПРРО is on: the excise hint speaks of the receipt line as there today. */
  fiscalOn?: boolean;
  flatTags: PosTag[];
  groups: ModifierGroup[];
  /** The catalogue — where else a question is asked, and what its neighbours ask. */
  products?: Product[];
  /** Absent on a card that is still being created. */
  productId?: number;
  /** What a modifier's answer may take off the shelf. */
  modifierOptions?: ComponentOption[];
  /** A café says «страва», every other shop «товар». */
  dish?: boolean;
  /** A question was created or changed from this card. */
  onGroupSaved?: (group: ModifierGroup) => void;
  /** False where the page draws the modifiers itself, in the main column (a dish). */
  showModifiers?: boolean;
  /** What each composite variant costs to assemble, by variant id. */
  techCards?: Map<number, TechCardRow>;
  variants?: ProductDraft['variants'];
}) {
  function toggleTag(id: number) {
    onPatch({
      tagIds: value.tagIds.includes(id) ? value.tagIds.filter((x) => x !== id) : [...value.tagIds, id],
    });
  }

  const costLines = (variants ?? []).filter((v) => techCards?.has(v.id));
  // The marketer's card is the menu (МР5): whether the guest sees it, never
  // whether the till sells it — that switch is for ingredients and preps.
  const menuOnly = useMenuOnly();

  return (
    <div className="space-y-7">
      <section className="space-y-3">
        <SectionHead title={menuOnly ? 'QR-меню' : 'На касі'} />
        {corkage && (
          <p className="rounded-xl bg-sq-blue/[0.06] px-3.5 py-3 text-[14px] text-sq-secondary leading-snug" data-testid="corkage-note">
            Це <strong className="font-semibold text-sq-text">корковий збір</strong> закладу. Його ціну гість бачить у
            QR-меню під назвою закладу — змінюйте тут або на сторінці «QR-меню», це одне число.
          </p>
        )}
        {!menuOnly && <SellableField checked={value.sellable} onChange={(sellable) => onPatch({ sellable })} />}
        {askTillHome && value.sellable && (
          <TillHomeField checked={value.tillHome} onChange={(tillHome) => onPatch({ tillHome })} />
        )}
        {askMenuHidden && (
          <MenuHiddenField checked={value.menuHidden} onChange={(menuHidden) => onPatch({ menuHidden })} />
        )}
        {registers.length > 1 && (
          <RegisterField
            value={value.fiscalRegister}
            choices={registers}
            onChange={(fiscalRegister) => onPatch({ fiscalRegister })}
          />
        )}
        {askExcise && <ExciseFields value={value} onPatch={onPatch} fiscalOn={fiscalOn} />}
      </section>

      {askOnlineHidden && (
        <section className="space-y-3" data-testid="product-site">
          <SectionHead title="На сайті" />
          <OnlineHiddenField checked={value.onlineHidden} onChange={(onlineHidden) => onPatch({ onlineHidden })} />
          {askSiteLabels && <SiteLabelsField value={value} onPatch={onPatch} />}
        </section>
      )}

      <section className="space-y-3">
        <SectionHead title="Мітки" count={value.tagIds.length || undefined} />
        <div className="flex flex-wrap gap-2">
          {flatTags.map((t) => {
            const on = value.tagIds.includes(t.id);
            return (
              <label
                key={t.id}
                className={`inline-flex items-center gap-2 min-h-9 px-3 rounded-[10px] text-[15px] cursor-pointer transition-colors ${
                  on
                    ? 'bg-sq-blue/[0.08] ring-1 ring-inset ring-sq-blue/40 text-sq-text font-medium'
                    : 'bg-sq-surface ring-1 ring-inset ring-sq-divider text-sq-text hover:bg-sq-sidebar'
                }`}
              >
                <input type="checkbox" className={checkboxClass} checked={on} onChange={() => toggleTag(t.id)} />
                <TagDot color={t.color} />
                {tagPathLabel(flatTags, t)}
              </label>
            );
          })}
          {flatTags.length === 0 && <span className="text-[15px] text-sq-muted">Немає міток</span>}
        </div>
      </section>

      {showModifiers && (
        <section className="space-y-3">
          <SectionHead title="Модифікатори" count={value.groupIds.length || undefined} />
          <ProductModifiers
            groups={groups}
            products={products}
            value={value.groupIds}
            onChange={(groupIds) => onPatch({ groupIds })}
            productId={productId}
            productName={value.name.trim()}
            tagIds={value.tagIds}
            options={modifierOptions}
            dish={dish}
            onGroupSaved={(group) => onGroupSaved?.(group)}
          />
        </section>
      )}

      {costLines.length > 0 && (
        <section className="space-y-2">
          <SectionHead title="Собівартість" />
          {costLines.map((v) => (
            <div key={v.id} className="space-y-0.5">
              {costLines.length > 1 && <p className={captionClass}>{rowName(v)}</p>}
              <TechCardLine card={techCards?.get(v.id)} />
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
