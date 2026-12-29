// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// src/pos/migrations.ts — the ordered POS migration list.
//
// Single source of truth, shared by `migrate.ts` (production) and the test
// fixtures. Before this file the list was duplicated in the runner and in every
// DB-backed test; the copies drifted (016 landed in the tests but never in the
// runner, so `npm run pos:migrate` silently left `pos_stores.module_remotes`
// uncreated). Append new migrations here and nowhere else.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Repo-root `migrations/` directory. */
export const MIGRATIONS_DIR = path.join(__dirname, '..', '..', 'migrations');

/**
 * POS migrations in apply order. `001_create_schema.sql` is deliberately absent:
 * it owns the LIVE-automation tables, which the POS subsystem does not touch.
 */
export const POS_MIGRATIONS = [
  '002_pos_schema.sql',
  '003_pos_tags.sql',
  '004_pos_tag_catalog_bar.sql',
  '005_pos_discounts_customers.sql',
  '006_pos_stock_documents.sql',
  '007_pos_receipt_placeholders.sql',
  '008_pos_gtin_cache.sql',
  '009_pos_gtin_learn_jobs.sql',
  '010_pos_offline_sync.sql',
  '011_pos_qr_payment.sql',
  '012_pos_qr_confirmations.sql',
  '013_pos_store_settings.sql',
  '014_pos_refund_documents.sql',
  '015_pos_store_modules.sql',
  '016_pos_store_module_remotes.sql',
  '017_pos_live_link.sql',
  '018_pos_gtin_canonical.sql',
  '019_pos_gtin_cache_admin.sql',
  '020_pos_gtin_budget_scope.sql',
  '021_pos_gtin_events_retention.sql',
  '022_pos_variant_barcode_to_sku.sql',
  '023_pos_internal_barcode_seq.sql',
  '024_pos_fiscal.sql',
  '025_pos_stock_document_client_uuid.sql',
  '026_pos_fiscal_receipt_width.sql',
  '027_pos_fiscal_offline.sql',
  '028_pos_fiscal_offline_replay.sql',
  '029_pos_fiscal_register_fn.sql',
  '030_pos_fiscal_requisites.sql',
  '031_pos_fiscal_device_sessions.sql',
  '032_pos_fiscal_offline_code_order.sql',
  '033_pos_store_nav_overrides.sql',
  '034_pos_store_vertical.sql',
  '035_pos_variant_attributes.sql',
  // Registered one release after 035, as its header demands: it drops the
  // columns a 1.x backend still selects, and migrations run before the new
  // image is live. 035 shipped in 2.0.0; nothing selects them any more.
  //
  // Registering it also made three files re-runnable. The runner has no
  // tracking table — it re-applies every file in order on every container
  // start (Dockerfile CMD), and the API starts only if that exits 0 — so a
  // migration that drops a column its predecessor reads breaks the NEXT boot,
  // not this one. 007 (re-adding what 036 dropped), 035 and 036 (backfilling
  // from it) are guarded accordingly; `pos.migrations-idempotent.test.ts` is
  // what remembers the rule.
  '036_pos_drop_variant_size_color.sql',
  '037_pos_product_components.sql',
  '038_pos_production_documents.sql',
  '039_pos_demo_flowers_store.sql',
  '040_pos_florist_labour.sql',
  '041_pos_one_off_products.sql',
  '042_pos_parked_carts.sql',
  '043_pos_preorders.sql',
  '044_pos_product_sellable.sql',
  '045_pos_product_components_flat.sql',
  '046_pos_modifiers.sql',
  '047_pos_sale_order_no.sql',
  '048_pos_demo_cafe_store.sql',
  '049_pos_kitchen_prep.sql',
  '050_pos_stop_list_station.sql',
  '051_pos_parked_preorder_modifiers.sql',
  '052_pos_tables_bills.sql',
  '053_pos_demo_restaurant.sql',
  '054_pos_variant_pack.sql',
  // The fourth demo store (clothing), same stamp pattern as 039/048/053.
  '055_pos_demo_clothing_store.sql',
  // The guest's QR menu: switch + URL token, and a fixed token for the demo cafés.
  '056_pos_public_menu.sql',
  // The guest sees their own table's bill: a per-table key, the owner's switch, the print-link secret.
  '057_pos_guest_bill.sql',
  // A guest's request for dishes at a table, accepted (or not) by a waiter; the owner's ordering switch.
  '058_pos_guest_orders.sql',
  // The guest menu's header: logo, address, phone and opening hours; the two demo cafés get theirs once.
  '059_pos_store_public_profile.sql',
  // What a dish says about what is in it: a line of composition and the allergens the owner ticked; demo dishes get theirs once.
  '060_pos_product_composition_allergens.sql',
  // A regular customer's personal discount, in whole percent; the till puts it in as the cart discount (clothing C0).
  '061_pos_customer_discount.sql',
  // The clothing demo's purchase prices were a tenth of what they should be; corrected once where 055 is already stamped.
  '062_pos_demo_clothing_costs.sql',
  // Mass markdown campaigns with a per-variant before/after snapshot (clothing D2).
  '063_pos_markdowns.sql',
  // Exchange link, refund reason/buyer, defect write-off (clothing R1/R2/R4).
  '064_pos_exchange.sql',
  // A receipt stub on an existing card + stubs grouped into one product (clothing S1).
  '065_pos_placeholder_product.sql',
  // A modifier answer priced per variant label — the crust that costs more on a 50 см pizza (demo «Sun City», PR A).
  '066_pos_modifier_label_deltas.sql',
  // The «Sun City» demo café (Malyn, no tables): the real menu, generated from scripts/demo-suncity/menu.json.
  '067_pos_demo_suncity.sql',
  // A guest calls a waiter or asks for the bill; a guest order may go straight to the kitchen (QR menu Q8/Q9).
  '068_pos_guest_calls_auto_kitchen.sql',
  // Four one-time copies of the demos for a reseller to play with (cash-demo-*, owner PIN 3333, seller 4444).
  '069_pos_cash_demo_stores.sql',
  // Leads from the marketing site with their journey, for the super admin's CRM tab; old `leads` carried over once.
  '070_crm_leads.sql',
  // Cash totals rounded to 10 or 50 kopecks (НБУ № 25), the owner's setting; sales and refunds keep the rounding.
  '071_pos_cash_rounding.sql',
  // A third fiscal ledger mode, `provider_offline`: the provider registered the document in its own offline session (ПРРО contract v2).
  '072_pos_fiscal_receipts_provider_offline.sql',
  // Goods given «під запис»: the customer's limit, an append-only journal and the lines it owes (grocery Г3).
  '073_pos_debts.sql',
  // A handover a desktop till wrote without a network: dated by the till, marked by when the server received it (Г3 PR3).
  '074_pos_debt_offline.sql',
  // Weighed goods: a price per kg/l (`price_per` 1000) over whole grams, and how the weight was taken (grocery Г4).
  '075_pos_weighed.sql',
  // The «Demo Grocery» store (grocery vertical): packed goods by EAN-13 and weighed ones by the kilogram; credentials in the header.
  '076_pos_demo_grocery_store.sql',
  // Five customers with a credit limit in demo-grocery, off the landing page's debt notebook — once, like 069.
  '077_pos_demo_grocery_credit.sql',
  // Paying a «під запис» debt in parts: units of a line, and «внески» toward the oldest one (Д4 revised).
  '078_pos_debt_partial.sql',
  // A «внесок» under ПРРО: the line's Checkbox prepayment chain, our number for it, and the sales that are its documents.
  '079_pos_debt_chain.sql',
  // «Коротка адреса»: the guest menu may also answer at /m/<slug>, the owner's opt-in; «Шабля» gets it once.
  '080_pos_public_menu_slug.sql',
  // Wrong PINs at the till, counted per store: waits after the 5th, an hour's block after the 10th.
  '081_pos_pin_attempts.sql',
  // The guest menu's header: email, Instagram/Facebook/TikTok handles and the Google card link; «Шабля» filled once.
  '082_pos_store_public_socials.sql',
  // The cork fee on the guest menu («Шабля» filled once) and `pos_products.menu_hidden`: sold at the till, never listed to guests.
  '083_pos_corkage_menu_hidden.sql',
  // A guest's feedback from the QR menu (one face, chips, words, a phone) and the owner's switch.
  '084_pos_guest_feedback.sql',
  // The dishes of the table's bill rated 👍/👎 inside a feedback (F5).
  '085_pos_guest_feedback_items.sql',
  // Dish labels («Гостре», «Хіт», …) on the guest menu; «Шабля»'s «Бограч» filled once (F9).
  '086_pos_product_menu_labels.sql',
  // Calories of the portion, a drink's strength and the preparation time on the guest menu (F14).
  '087_pos_product_dish_numbers.sql',
  // A second ПРРО in one store — food and alcohol on two ФОП (ДК1, POS_DUAL_REGISTER.md).
  '088_pos_fiscal_registers.sql',
  // The register a product is sold through and a sale went to (ДК2).
  '089_pos_fiscal_register_routing.sql',
  // Table receipts printed on the bar's printer, whoever paid (ДК3-Г, Д13):
  // pos_sales.print_requested_at / print_claimed_* / printed_at.
  '090_pos_receipt_print_queue.sql',
  // Every tax row a fiscal document registered — VAT and the retail excise (ДК4).
  '091_pos_fiscal_tax_rows.sql',
  // Excise goods and their stamps — product flags and pos_excise_labels (ДК4-Б).
  '092_pos_excise.sql',
  '093_pos_open_bottles.sql',
  // Disclosed licence-activation state: one instance-global row with the
  // deployment's instance_id and cached licence status (POS_LICENSING.md, phase 2).
  '094_pos_license_state.sql',
  // Author-side ingest of licence-activation pings — how the author counts
  // running copies and spots over-limit/cloned ones (POS_LICENSING.md, phase 2F).
  '095_pos_license_activations.sql',
  '096_pos_license_activations_remote_ip.sql',
  // Licence-gated delivery of online-module bundles (POS_OPENCORE.md §8): the
  // author's journal of issued versions + a deployment's own delivery token.
  '097_pos_module_delivery.sql',
  // A third staff role, «Маркетолог» — the menu, the halls and the QR menu only
  // (TechDocs/POS_MARKETER_ROLE.md, МР1).
  '098_pos_staff_marketer.sql',
  // One row per opening of a guest's QR-menu page — what the office television
  // counts (TechDocs/POS_MENU_WALL.md, W1).
  '099_pos_menu_opens.sql',
  // Printer profiles one shop reports and the super admin shares with every
  // till on the same driver (TechDocs/POS_PRINTER_PROFILES.md).
  '100_pos_printer_profiles.sql',
  // Who changed what in the menu: products, variants, tags, modifier groups
  // (TechDocs/POS_MENU_CHANGES.md).
  '101_pos_menu_changes.sql',
  // The buyer's age asked once per receipt with excise goods: the owner's
  // switch and the till's answer (TechDocs/POS_AGE_CHECK.md).
  '102_pos_age_check.sql',
  // A purchase price to the kopeck per kilogram or litre: thousandths of a
  // kopeck per base unit beside the rounded `cost_cents`, kept in step by
  // triggers (TechDocs/POS_VERTICALS.md §7t).
  '103_pos_cost_precision.sql',
  // Gross and net in a recipe: a line's loss share, and an ingredient's usual
  // loss as a typing aid (TechDocs/POS_VERTICALS.md §7t).
  '104_pos_recipe_losses.sql',
  // The cork fee and the product the waiter rings for it are one thing: the
  // product's price is the fee the guest reads, and switching the terms off
  // archives it instead of losing it (TechDocs/POS_QR_MENU_FEEDBACK.md).
  '105_pos_corkage_product.sql',
  // A licence ping says whether it comes from a development run: `dev` on the
  // author-side activation rows, so a developer's `npm run dev` or a cloud
  // coding session is marked instead of reading like a stranger's copy
  // (TechDocs/POS_LICENSING.md, phase 2F).
  '106_pos_license_activations_dev.sql',
  // The notice a copy without a valid licence key shows its users: the copy's
  // counter of client launches and the policy it was last sent
  // (`pos_license_state`), the author's settings for every copy and for one
  // (`pos_license_notice_policy`, `pos_license_copy_notices`), and the counter
  // as reported (TechDocs/POS_LICENSING.md, phase 2G).
  '107_pos_license_notice.sql',
  // The Live Shop's attribution, per store, written only by the super admin:
  // the last lines of every receipt, a small line under a price tag, the logo
  // in the guest menu's footer (TechDocs/POS_LICENSING.md).
  '108_pos_store_attribution.sql',
  // The print queue of a table's rounds: one row per station a fired round's
  // lines are made at, taken by the desktop that holds that station's printer
  // (TechDocs/POS_TABLES.md §11).
  '109_pos_round_prints.sql',
  // A second job per station, `kind = 'cancel'`, for a round cancelled after
  // its ticket was printed or taken: the kitchen gets «СКАСОВАНО» on paper.
  '110_pos_round_print_cancel.sql',
  // The till's sections a staff member may not open (`pos_staff.blocked_sections`),
  // set by the owner on «Співробітники» (TechDocs/POS_STAFF_SECTIONS.md).
  '111_pos_staff_sections.sql',
  // «На головному екрані каси»: the products the till shows before any folder.
  '112_pos_till_home.sql',
  // A phone's receipt printed on the till's computer: ten minutes to live, and a copy flag.
  '113_pos_print_from_phone.sql',
  '114_pos_refund_act_on_receipt_printer.sql',
  // «Роздача»: who carried how much of a round's line, and when (TechDocs/POS_PASS.md).
  '115_pos_bill_item_serves.sql',
  // A semi-finished product's recipe written for a batch («вихід»): the yield
  // on the variant and the exact share in the flat table, which this file
  // rebuilds on every boot from now on (TechDocs/POS_VERTICALS.md §7u).
  '116_pos_recipe_yield.sql',
  '117_pos_remote_kitchen.sql',
  // The cafe's tracker: which side cancelled a paid kitchen order, and when the
  // cafe saw a kitchen's cancel (TechDocs/POS_REMOTE_KITCHEN.md §8, РК5).
  '118_pos_remote_kitchen_tracker.sql',
  // The super admin's own card of a store — status (demo / onboarding / live /
  // paused / left), contact, note — in a table of its own, so no store session
  // can ever read it (TechDocs/POS_SUPER_ADMIN_V2.md, СА2).
  '119_pos_super_store_cards.sql',
  // The module catalog and the registry of releases: what an online module is
  // and which release is current, so the super admin connects one with a tick
  // instead of typing its address. Seeded once, from the modules that exist and
  // the releases the stores already run (TechDocs/POS_SUPER_ADMIN_V2.md, СА3-А).
  '120_pos_module_catalog.sql',
  // Rolling a release out: a trial on a few stores, then everyone who is not
  // pinned, with the address each store had before — which is what makes the
  // rollback one button (TechDocs/POS_SUPER_ADMIN_V2.md, СА3-Б).
  '121_pos_module_rollouts.sql',
  // The super admin's journal — one row per act with what it changed — and the
  // wrong-password counter moved from process memory into the database, keyed
  // by the address a request really came from (TechDocs/POS_SUPER_ADMIN_V2.md, СА5).
  '122_pos_super_audit.sql',
  '123_pos_support_sessions.sql',
  '124_crm_lead_stores.sql',
  '125_pos_module_release_presentation.sql',
  '126_pos_devices.sql',
  // The operator's ledger of a store's tariff, extras and payments, and the
  // notice a store may be shown about it (TechDocs/POS_SUPER_ADMIN_V2.md, СА8).
  '127_pos_store_billing.sql',
  '128_pos_store_groups.sql',
  '129_pos_store_billing_launch.sql',
  '130_pos_delivery_settings.sql',
  '131_pos_online_store.sql',
  '132_pos_online_order_waybill.sql',
  '133_pos_online_order_sold_after_close.sql',
  '134_pos_variant_sale_code.sql',
  '135_pos_store_domains.sql',
  // A store's guests to the transport project's people base, per store, by the
  // super admin's switch (TechDocs/POS_PEOPLE_SHARE.md).
  '136_pos_people_share.sql',
  // A menu guest linked to the transport site's browser by one quiet trip
  // through malin.kiev.ua (src/pos/people-share/hop.ts).
  '137_pos_people_guest_web.sql',
  // «Коди продажу» name a set of a product's variants (track ЕФ, ЕФ1,
  // TechDocs/POS_LIVE_DESK.md §5.1); ІМ1's variant codes move here once.
  '138_pos_sale_codes.sql',
  // Claims and holds from a broadcast's comments (track ЕФ, ЕФ2,
  // TechDocs/POS_LIVE_DESK.md §5.2–5.4); a held claim joins pos_stock_reserved.
  '139_pos_live_claims.sql',
  // A store group's menu copy remembers what became what, so a re-run
  // updates (track СК, СК4, TechDocs/POS_STORE_GROUPS.md); СК6 reads it too.
  '140_pos_copy_maps.sql',
  // A guest leaves their phone in the QR menu for the waiter to put their
  // customer card on the bill (phase Q11, TechDocs/POS_QR_MENU.md).
  '141_pos_guest_phones.sql',
  // The number a guest left joins the guest's own record in the people base
  // once a waiter links the card (TechDocs/POS_PEOPLE_SHARE.md).
  '142_pos_guest_phone_share.sql',
  // A broadcast buyer's personal link to their cart on the storefront and the
  // order placed from it (track ЕФ, phase ЕФ5, TechDocs/POS_LIVE_DESK.md §15).
  '143_pos_live_buyer_links.sql',
  // ЕФ6: «Мої резерви з ефіру» — a four-digit code written in the chat ties a
  // browser to a broadcast buyer (TechDocs/POS_LIVE_DESK.md §16).
  '144_pos_live_verifications.sql',
  // ЕФ7: the broadcast's Telegram bot — a chat tied to a buyer by the same
  // code, and the messages it sends (TechDocs/POS_LIVE_DESK.md §17).
  '145_pos_live_telegram.sql',
  // ЕФ8: the broadcast's settings — the ways to the cart, «беру» for the
  // frame, «лише після оплати» (TechDocs/POS_LIVE_DESK.md §18). Re-creates
  // `pos_stock_reserved` after 139 does.
  '146_pos_live_settings.sql',
  // A store's Telegram and Viber links in its public profile — the guest menu's
  // row of links and the online store's footer.
  '147_pos_store_messengers.sql',
  // One person in several stores of a group: the PIN moves to the person, a
  // tied row keeps none (track СК, СК5, TechDocs/POS_STORE_GROUPS.md).
  '148_pos_people_staff.sql',
  // Stock from one store of a group to another: a posted ПМ pair, reversed
  // whole (track СК, СК6, TechDocs/POS_STORE_GROUPS.md). The document types
  // and the movement reason are widened in 038 and 006, where they live.
  '149_pos_stock_transfers.sql',
  // The two extras the site prices since СК7 — «Мережа магазинів» and
  // «Віддалена кухня» — join the operator's price list ONCE (track СК, Д24).
  '150_pos_billing_group_prices.sql',
  // Card payment on the website (track ОП, ОП2, TechDocs/POS_ONLINE_PAYMENT.md
  // §15.1): the store's acquirer keys, every attempt to pay, every message.
  '151_pos_online_payments.sql',
  // The service row «Сайт» that sells what the website was paid for (ОП-Д12).
  '152_pos_site_seller.sql',
  // A product's own name for the website; the till keeps its name (track ІМ,
  // TechDocs/POS_ONLINE_STORE.md).
  '153_pos_online_name.sql',
  '154_pos_product_images.sql',
  '155_pos_storefront_content.sql',
  // The broadcast's new defaults (track ЕФ, ЕФ9-А, TechDocs/POS_LIVE_DESK.md
  // §20): «беру» on the goods in the frame on, «лише після оплати» after 3
  // lapsed holds — and once for the stores that already saved their settings.
  '156_pos_live_defaults.sql',
  // The cart made at the till: a buyer by phone or nick, a price per line,
  // «Кошик за ніком» (track ЕФ, ЕФ10-А, TechDocs/POS_LIVE_DESK.md §21).
  '157_pos_live_till_carts.sql',
  // What an acquirer asks a website to say (track ОП, TechDocs/POS_ONLINE_PAYMENT.md
  // §18): the seller, the public offer, and «лише товари з фото й описом».
  '158_pos_shop_seller_offer.sql',
  // plata by mono beside LiqPay (track ОП, TechDocs/POS_ONLINE_PAYMENT_MONO.md):
  // the page an acquirer opened for an attempt; one store's offer names it.
  '159_pos_online_payment_page.sql',
  // «Інтернет еквайринг» on the receipt of a card paid on the website (track
  // ОП, phase ОП3, TechDocs/POS_ONLINE_PAYMENT.md §16).
  '160_pos_payment_means.sql',
  // The shop's Telegram bot on the store, encrypted (track ЕФ, phase ЕФ9-Б,
  // TechDocs/POS_LIVE_DESK.md §20): the token's copy the always-online bot reads.
  '161_pos_live_bot_token.sql',
] as const;

export function readMigration(file: string): string {
  return fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf-8');
}
