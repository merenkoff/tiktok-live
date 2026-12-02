-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 133: a website order sold after it was cancelled or had lapsed (track ІМ,
-- phase ІМ3-Г, decision Д27 in TechDocs/POS_ONLINE_STORE.md).
--
-- A till that rang the order while offline replays its sale later; if the
-- order was cancelled (or its 24 hours ran out) in the meantime, the goods have
-- already left with the buyer, so the sale is ACCEPTED rather than refused —
-- and the order is marked for the owner to look at:
--   sold_after_close_at — when such a sale closed it (the order keeps its
--                         status `cancelled` / `expired`, the sale its link);
--   attention_seen_at   — when somebody pressed «Зрозуміло»; the order leaves
--                         the «Потребують уваги» list, the mark stays.
-- Additive only; re-runnable like every migration here.

ALTER TABLE pos_online_orders ADD COLUMN IF NOT EXISTS sold_after_close_at TIMESTAMPTZ;
ALTER TABLE pos_online_orders ADD COLUMN IF NOT EXISTS attention_seen_at TIMESTAMPTZ;
