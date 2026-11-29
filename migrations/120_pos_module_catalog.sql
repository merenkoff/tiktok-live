-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 120_pos_module_catalog.sql
-- The module catalog and the registry of releases (TechDocs/POS_SUPER_ADMIN_V2.md,
-- phase СА3-А). Until now the server did not know what an online module is:
-- connecting «Столи» to a café meant typing the release address, the title,
-- the page, the menu order and the icon by hand, and typing a new address after
-- every release. These two tables are what lets the super admin connect a
-- module with a tick:
--
--   pos_module_catalog   what a module is — its name, the page and menu entry
--                        the desktop draws while the bundle downloads, which
--                        types of business it is for, what it needs, and which
--                        release is CURRENT.
--   pos_module_releases  every release the server has heard of: uploaded by the
--                        Module Release workflow, typed in by the operator, or
--                        found in the stores on the boot that created the table.
--
-- `pos_stores.module_remotes` stays what the tills read; nothing here changes
-- what a store runs. A release carries no foreign key to the catalog on
-- purpose: a build may be uploaded for a module the catalog does not list yet.
--
-- The catalog is filled ONCE, on the boot that creates it — every file here is
-- re-applied on every boot, and an operator who renames a module or picks
-- another current release must not find the seed back after the next deploy.

DO $catalog$
BEGIN
  IF to_regclass('pos_module_catalog') IS NULL THEN
    CREATE TABLE IF NOT EXISTS pos_module_releases (
      id                BIGSERIAL PRIMARY KEY,
      module_id         VARCHAR(41) NOT NULL,
      version           VARCHAR(20) NOT NULL,
      url               TEXT NOT NULL,
      min_host_platform INTEGER,
      key_id            VARCHAR(64),
      built_at          TIMESTAMPTZ,
      source            VARCHAR(10) NOT NULL DEFAULT 'manual',
      created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (module_id, version)
    );

    CREATE TABLE pos_module_catalog (
      id                 VARCHAR(41) PRIMARY KEY,
      title              VARCHAR(80) NOT NULL,
      route_path         VARCHAR(120) NOT NULL,
      nav                JSONB NOT NULL,
      icon               VARCHAR(40),
      kind               VARCHAR(10) NOT NULL DEFAULT 'feature',
      verticals          TEXT[] NOT NULL DEFAULT '{}',
      requires           TEXT[] NOT NULL DEFAULT '{}',
      description        TEXT,
      current_release_id BIGINT REFERENCES pos_module_releases(id) ON DELETE SET NULL,
      sort_order         INTEGER NOT NULL DEFAULT 0,
      is_active          BOOLEAN NOT NULL DEFAULT TRUE,
      created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- The modules that exist today. The page, the menu label, its order and
    -- the icon are each module's own (its manifest's till entry), so the
    -- placeholder the desktop draws looks like the module that replaces it.
    -- `requires` repeats MODULE_REQUIRES of src/pos/core/modules.ts, which
    -- stays the rule the server enforces.
    INSERT INTO pos_module_catalog (id, title, route_path, nav, icon, kind, verticals, requires, description, sort_order) VALUES
      ('vertical-cafe', 'Кафе', '/kitchen',
       '[{"label":"Кухня","location":"cashier-primary","order":80,"icon":"ChefHat","match":"/kitchen"}]',
       'Coffee', 'vertical', '{cafe}', '{}',
       'Каса кафе: меню плитками, модифікатори, кухонна дошка й стоп-лист.', 10),
      ('vertical-flowers', 'Квіти', '/flowers',
       '[{"label":"Квіти","location":"cashier-primary","order":80,"icon":"Flower2","match":"/flowers"}]',
       'Flower2', 'vertical', '{flowers}', '{}',
       'Каса квіткового: стіл флориста, букети й вітрина.', 11),
      ('vertical-grocery', 'Продукти', '/grocery',
       '[{"label":"Продукти","location":"cashier-primary","order":85,"icon":"ShoppingCart","match":"/grocery"}]',
       'ShoppingCart', 'vertical', '{grocery}', '{}',
       'Каса продуктового: ваговий товар і продаж сканером.', 12),
      ('tables', 'Столи', '/tables',
       '[{"label":"Столи","location":"cashier-primary","order":60,"icon":"Table","match":"/tables"}]',
       'Table', 'feature', '{cafe}', '{}',
       'Зали, столи й відкриті рахунки: ресторанне обслуговування поверх кафе.', 20),
      ('pass', 'Роздача', '/pass',
       '[{"label":"Роздача","location":"cashier-primary","order":61,"icon":"UtensilsCrossed","match":"/pass"}]',
       'UtensilsCrossed', 'feature', '{cafe}', '{tables}',
       'Екран офіціанта: що з раундів уже винесли на столи.', 21),
      ('remote-kitchen', 'Віддалена кухня', '/remote-kitchen',
       '[{"label":"Віддалена кухня","location":"cashier-primary","order":62,"icon":"ChefHat"}]',
       'ChefHat', 'feature', '{cafe}', '{vertical-cafe}',
       'Точка продає страви, які готує інша кухня: запит часу, один чек, трекер.', 22),
      ('debts', 'Борги', '/debts',
       '[{"label":"Борги","location":"cashier-primary","order":55,"icon":"Wallet","match":"/debts"}]',
       'Wallet', 'feature', '{}', '{}',
       'Продаж «під запис»: ліміт покупця, журнал боргів і погашення.', 30),
      ('stocktake', 'Інвентаризація', '/stocktake',
       '[{"label":"Інвентаризація","location":"cashier-primary","order":70,"icon":"ClipboardCheck","match":"/stocktake"}]',
       'ClipboardCheck', 'feature', '{}', '{}',
       'Перелік залишків з каси, працює без мережі.', 31),
      ('tiktok-live', 'Прямий ефір', '/live',
       '[{"label":"Ефір","location":"cashier-primary","order":85,"icon":"Video","match":"/live"}]',
       'Video', 'feature', '{}', '{}',
       'Коментарі TikTok LIVE і керування ефіром у касі.', 32),
      ('fiscal-checkbox', 'Фіскалізація (Checkbox)', '/fiscal',
       '[{"label":"Зміна","location":"cashier-primary","order":90,"icon":"ShieldCheck","match":"/fiscal"}]',
       'ShieldCheck', 'fiscal', '{}', '{}',
       'ПРРО через Checkbox: ключі, зміна, черга документів.', 40),
      ('fiscal-cashalot', 'Фіскалізація (Cashalot)', '/fiscal',
       '[{"label":"Зміна","location":"cashier-primary","order":90,"icon":"ShieldCheck","match":"/fiscal"}]',
       'ShieldCheck', 'fiscal', '{}', '{}',
       'ПРРО через Cashalot: ключі, таблиця податків, зміна.', 41);

    -- The releases the stores already run: an online module's entry names its
    -- release address, and the address names the module and the version —
    -- jsdelivr's `…@module-<id>-v<X.Y.Z>/…` or the closed bundle store's
    -- `…/api/modules/<id>/<X.Y.Z>/…`. Only a plain X.Y.Z of the entry's own
    -- module counts; a development address or a pre-release is nobody's release.
    INSERT INTO pos_module_releases (module_id, version, url, source)
    SELECT DISTINCT ON (x.module_id, x.version) x.module_id, x.version, x.url, 'stores'
      FROM (
        SELECT e.key AS module_id,
               e.value->>'url' AS url,
               COALESCE(
                 substring(e.value->>'url' from '@module-' || e.key || '-v(\d+\.\d+\.\d+)/'),
                 substring(e.value->>'url' from '/api/modules/' || e.key || '/(\d+\.\d+\.\d+)/')
               ) AS version
          FROM pos_stores s
         CROSS JOIN LATERAL jsonb_each(
                 CASE WHEN jsonb_typeof(s.module_remotes) = 'object' THEN s.module_remotes ELSE '{}'::jsonb END
               ) AS e
         WHERE jsonb_typeof(e.value) = 'object'
           AND e.key ~ '^[a-z][a-z0-9-]{1,40}$'
      ) x
     WHERE x.version IS NOT NULL
       AND x.url LIKE 'https://%'
     ORDER BY x.module_id, x.version, x.url
    ON CONFLICT (module_id, version) DO NOTHING;

    -- A module's current release starts as the newest one some store runs.
    UPDATE pos_module_catalog c
       SET current_release_id = r.id
      FROM (
        SELECT DISTINCT ON (module_id) id, module_id
          FROM pos_module_releases
         ORDER BY module_id, string_to_array(version, '.')::int[] DESC
      ) r
     WHERE r.module_id = c.id;
  END IF;
END
$catalog$;

ALTER TABLE pos_module_releases DROP CONSTRAINT IF EXISTS pos_module_releases_version_check;
ALTER TABLE pos_module_releases ADD CONSTRAINT pos_module_releases_version_check
  CHECK (version ~ '^\d{1,6}\.\d{1,6}\.\d{1,6}$');
ALTER TABLE pos_module_releases DROP CONSTRAINT IF EXISTS pos_module_releases_source_check;
ALTER TABLE pos_module_releases ADD CONSTRAINT pos_module_releases_source_check
  CHECK (source IN ('upload', 'manual', 'stores'));
ALTER TABLE pos_module_catalog DROP CONSTRAINT IF EXISTS pos_module_catalog_kind_check;
ALTER TABLE pos_module_catalog ADD CONSTRAINT pos_module_catalog_kind_check
  CHECK (kind IN ('vertical', 'feature', 'fiscal'));

CREATE INDEX IF NOT EXISTS idx_pos_module_releases_module ON pos_module_releases (module_id);

COMMENT ON TABLE pos_module_catalog IS
  'Online modules the super admin can connect to a store with a tick (СА3-А). Seeded once.';
COMMENT ON COLUMN pos_module_catalog.nav IS
  'The menu entries of the placeholder the desktop draws until the bundle downloads — ModuleRemoteEntry.nav.';
COMMENT ON COLUMN pos_module_catalog.verticals IS
  'Types of business the module is for; empty = any.';
COMMENT ON COLUMN pos_module_catalog.requires IS
  'Shown to the operator. The rule the server enforces is MODULE_REQUIRES in src/pos/core/modules.ts.';
COMMENT ON COLUMN pos_module_catalog.current_release_id IS
  'The release a tick connects. A new release only registers; the operator makes it current.';
COMMENT ON TABLE pos_module_releases IS
  'Every module release the server has heard of: upload (Module Release), manual (typed by the operator), stores (found once).';
