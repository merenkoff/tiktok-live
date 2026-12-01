-- The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
-- Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
-- Commercial use requires a separate agreement: mer.sergei@gmail.com

-- 132: a Nova Poshta waybill made from an order's card (track ІМ, phase ІМ3-Б,
-- TechDocs/POS_ONLINE_STORE.md §11 «Що зроблено в ІМ3-Б»).
--
-- `ttn` (131) stays the number the buyer sees, typed by hand or made here;
-- these columns say what only a waybill made THROUGH the API has:
--   np_document_ref  — Nova Poshta's reference of the document, what deleting
--                      it and printing its sticker take; cleared whenever the
--                      number is typed over by hand, so it never names another
--                      parcel.
--   np_pending_at    — a request to Nova Poshta is under way (a second tap,
--                      another till, waits instead of making a second waybill).
--   np_uncertain_at  — the last request got no answer: the waybill may exist,
--                      so the next one needs the clerk's «перевірив у кабінеті
--                      НП» (`confirm_retry`), never a silent second document.
-- Additive only; re-runnable like every migration here.

ALTER TABLE pos_online_orders ADD COLUMN IF NOT EXISTS np_document_ref TEXT;
ALTER TABLE pos_online_orders ADD COLUMN IF NOT EXISTS np_pending_at TIMESTAMPTZ;
ALTER TABLE pos_online_orders ADD COLUMN IF NOT EXISTS np_uncertain_at TIMESTAMPTZ;
