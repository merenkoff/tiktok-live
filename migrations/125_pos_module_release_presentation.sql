-- 125_pos_module_release_presentation.sql
--
-- The module catalog learns what a module is from the module's own release
-- (TechDocs/POS_SUPER_ADMIN_V2.md, СА3-В).
--
-- Until now a catalog card — the name, the page, the menu row the desktop draws
-- while the bundle downloads, the types of business it is for — was typed by
-- the operator, or came from the one-time seed of migration 120, and drifted
-- from the module's code (the florist's menu row was renamed in the code and
-- not in the catalog). And a NEW module could not be connected with a tick
-- until somebody typed its card.
--
-- `presentation` is the card as the build declares it: `sign-remote.mjs` puts
-- it into the signed manifest, and the release's registration stores it here,
-- already checked (`src/pos/module-presentation.ts`). NULL — a release from
-- before this, or one registered by its address alone.
--
-- `card_release_id` says which release the card was last taken from; NULL — the
-- card was typed or edited by hand (or seeded). The card follows a release only
-- when the OPERATOR makes that release current, or — for a module the catalog
-- did not list — when its first release is registered, with no current release
-- at all: nothing starts running by itself (the owner's decision Д12).
--
-- Columns only, each added once: re-applied on every boot.

ALTER TABLE pos_module_releases ADD COLUMN IF NOT EXISTS presentation JSONB;

ALTER TABLE pos_module_catalog
  ADD COLUMN IF NOT EXISTS card_release_id BIGINT REFERENCES pos_module_releases(id) ON DELETE SET NULL;
