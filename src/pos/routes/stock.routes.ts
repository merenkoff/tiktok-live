// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

import type { FastifyInstance } from 'fastify';
import { ensureModule } from '../core/auth.js';
import * as benchService from '../bench.service.js';
import { saveStorePhoto } from '../product-images.js';
import * as stockService from '../stock.service.js';
import * as stockDocumentsService from '../stock-documents.service.js';
import * as stockReportsService from '../stock-reports.service.js';
import * as suppliersService from '../suppliers.service.js';
import { errorMessage } from './_shared.js';
import { unitCostMilliFromInput } from '../cost.js';
import type { StockDocumentType, WriteoffReasonCode } from '../types.js';

export function registerStockRoutes(fastify: FastifyInstance): void {
  fastify.post('/stock/adjust', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    const body = request.body as { variant_id?: number; delta?: number; note?: string };
    try {
      if (!body.variant_id || typeof body.delta !== 'number') {
        return reply.code(400).send({ error: 'variant_id and delta required' });
      }
      return await stockService.adjustStock({
        storeId: auth.storeId,
        variantId: body.variant_id,
        delta: body.delta,
        staffId: auth.staffId,
        note: body.note,
      });
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });

  // A count sheet from the till (roadmap #12 track 3). Any staff member — the
  // seller walking the floor — but only in a store with the `stock` module:
  // that is where the owner reviews and posts the draft. 201 on first
  // submission, 200 with the same document on a retry of the same client_uuid.
  fastify.post('/stock/counts', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock');
    if (!auth) return;
    const body = request.body as {
      client_uuid?: string;
      note?: string | null;
      lines?: Array<{ variant_id?: number; counted_qty?: number }>;
    };
    if (typeof body.client_uuid !== 'string' || !Array.isArray(body.lines)) {
      return reply.code(400).send({ error: 'client_uuid and lines required' });
    }
    try {
      const { document, created } = await stockDocumentsService.submitCount({
        storeId: auth.storeId,
        staffId: auth.staffId,
        clientUuid: body.client_uuid,
        note: body.note ?? null,
        lines: body.lines.map((l) => ({
          variantId: Number(l?.variant_id),
          countedQty: Number(l?.counted_qty),
        })),
      });
      return reply.code(created ? 201 : 200).send(document);
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });

  fastify.get('/stock/low', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    return stockService.listLowStock(auth.storeId);
  });

  // ── Suppliers ─────────────────────────────────────────

  fastify.get('/suppliers', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    return suppliersService.listSuppliers(auth.storeId);
  });

  fastify.post('/suppliers', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    try {
      const body = request.body as { name?: string; phone?: string; note?: string };
      if (!body.name) return reply.code(400).send({ error: 'name required' });
      const created = await suppliersService.createSupplier(auth.storeId, {
        name: body.name,
        phone: body.phone,
        note: body.note,
      });
      return reply.code(201).send(created);
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });

  fastify.patch('/suppliers/:id', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    const { id } = request.params as { id: string };
    try {
      return await suppliersService.updateSupplier(
        auth.storeId,
        Number(id),
        request.body as { name?: string; phone?: string | null; note?: string | null; is_active?: boolean }
      );
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });

  // ── Stock documents ───────────────────────────────────

  // A bouquet assembled at the bench for the window, not for a customer
  // standing there (TechDocs/POS_FLORIST_BENCH.md §11).
  //
  // Staff level, like `/stock/counts` above and for the same reason: this is
  // the florist's own work, and a window bouquet has to be sellable the moment
  // it is tied — a draft the owner posts later would leave it unsellable in the
  // bucket. Unlike a count sheet it therefore posts immediately, which is why
  // it is one atomic service call and not create → add line → post.
  fastify.post('/bench/showcase', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock');
    if (!auth) return;
    const body = request.body as {
      client_uuid?: string;
      name?: string | null;
      price_cents?: number | null;
      image_url?: string | null;
      note?: string | null;
      components?: Array<{ component_variant_id?: number; quantity?: number }>;
    };
    try {
      const result = await benchService.assembleForShowcase({
        storeId: auth.storeId,
        staffId: auth.staffId,
        clientUuid: String(body.client_uuid ?? ''),
        name: body.name ?? null,
        priceCents: body.price_cents ?? null,
        imageUrl: body.image_url ?? null,
        note: body.note ?? null,
        components: (body.components ?? []).map((c) => ({
          component_variant_id: Number(c?.component_variant_id),
          quantity: Number(c?.quantity),
        })),
      });
      return reply.code(result.created ? 201 : 200).send(result);
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });

  // A window bouquet that did not sell. Staff level like the one above, and
  // narrower than the owner's write-off screen: only a `one_off` card, so a
  // mis-tap at the till cannot empty a stem line. The loss is the bouquet
  // itself — production took its stems days ago.
  fastify.post('/bench/writeoff', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock');
    if (!auth) return;
    const body = request.body as {
      client_uuid?: string;
      variant_id?: number;
      reason_code?: string;
      note?: string | null;
    };
    try {
      const result = await benchService.writeOffShowcase({
        storeId: auth.storeId,
        staffId: auth.staffId,
        clientUuid: String(body.client_uuid ?? ''),
        variantId: Number(body.variant_id),
        reasonCode: body.reason_code as WriteoffReasonCode,
        note: body.note ?? null,
      });
      return reply.code(result.created ? 201 : 200).send(result);
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });

  // A photo of the bouquet, shot at the counter. Staff level, because the
  // florist is the one holding it — `/uploads` is owner-only and accepts a
  // picture for any product in the catalogue, which is not what this is.
  //
  // It only stores the file and hands back the path: in the main flow the card
  // does not exist yet (the photo is taken while the bouquet is still on the
  // bench), so there is nothing to attach it to. The same
  // `saveProductImage` guards apply — MIME allowlist, 5 MB, partial file
  // cleaned up on failure.
  fastify.post('/bench/photo', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock');
    if (!auth) return;
    try {
      const file = await request.file();
      if (!file) return reply.code(400).send({ error: 'file required' });
      const saved = await saveStorePhoto(auth.storeId, file);
      return reply.code(201).send(saved);
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });

  // …and attaching one to a bouquet already in the window, for the florist who
  // comes back to it. `one_off` only, like the write-off above.
  fastify.post('/bench/showcase/photo', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock');
    if (!auth) return;
    const body = request.body as { variant_id?: number; image_url?: string };
    try {
      return await benchService.setShowcasePhoto({
        storeId: auth.storeId,
        variantId: Number(body.variant_id),
        imageUrl: String(body.image_url ?? ''),
      });
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });

  // The bench's third ending: keep the composition as a catalogue recipe.
  // Nothing physical happens — no production document, no stock — so this is
  // not the window. Staff level but `needs_review`: the florist knows the
  // recipe, the owner owns the catalogue and already has a filter for exactly
  // this on the products screen.
  fastify.post('/bench/recipe', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock');
    if (!auth) return;
    const body = request.body as {
      name?: string;
      price_cents?: number | null;
      image_url?: string | null;
      components?: Array<{ component_variant_id?: number; quantity?: number }>;
    };
    try {
      return await benchService.saveAsRecipe({
        storeId: auth.storeId,
        name: String(body.name ?? ''),
        priceCents: body.price_cents ?? null,
        imageUrl: body.image_url ?? null,
        components: (body.components ?? []).map((c) => ({
          component_variant_id: Number(c?.component_variant_id),
          quantity: Number(c?.quantity),
        })),
      });
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });

  fastify.get('/stock/documents', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    const q = request.query as {
      type?: string;
      status?: string;
      from?: string;
      to?: string;
    };
    return stockDocumentsService.listDocuments(auth.storeId, {
      type: q.type as StockDocumentType | undefined,
      status: q.status as 'draft' | 'posted' | 'voided' | 'reversed' | undefined,
      from: q.from,
      to: q.to,
    });
  });

  fastify.post('/stock/documents', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    try {
      const body = request.body as {
        type?: StockDocumentType;
        occurred_at?: string;
        supplier_id?: number | null;
        reason_code?: string | null;
        note?: string | null;
      };
      if (!body.type) return reply.code(400).send({ error: 'type required' });
      const doc = await stockDocumentsService.createDocument({
        storeId: auth.storeId,
        staffId: auth.staffId,
        type: body.type,
        occurredAt: body.occurred_at,
        supplierId: body.supplier_id,
        reasonCode: body.reason_code,
        note: body.note,
      });
      return reply.code(201).send(doc);
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });

  fastify.get('/stock/documents/:id', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    const { id } = request.params as { id: string };
    const doc = await stockDocumentsService.getDocument(auth.storeId, Number(id));
    if (!doc) return reply.code(404).send({ error: 'Document not found' });
    return doc;
  });

  fastify.patch('/stock/documents/:id', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    const { id } = request.params as { id: string };
    try {
      const body = request.body as {
        occurred_at?: string;
        supplier_id?: number | null;
        reason_code?: string | null;
        note?: string | null;
      };
      return await stockDocumentsService.updateDocumentMeta(auth.storeId, Number(id), {
        occurredAt: body.occurred_at,
        supplierId: body.supplier_id,
        reasonCode: body.reason_code,
        note: body.note,
      });
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });

  fastify.delete('/stock/documents/:id', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    const { id } = request.params as { id: string };
    try {
      await stockDocumentsService.voidDraft(auth.storeId, Number(id));
      return { ok: true };
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });

  fastify.post('/stock/documents/:id/lines', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    const { id } = request.params as { id: string };
    try {
      const body = request.body as {
        variant_id?: number;
        quantity?: number;
        unit_cost_cents?: number | null;
        unit_cost_milli?: number | null;
        counted_qty?: number | null;
        target_qty?: number;
        line_note?: string | null;
      };
      if (!body.variant_id) return reply.code(400).send({ error: 'variant_id required' });
      if (typeof body.target_qty === 'number') {
        return reply.code(201).send(
          await stockDocumentsService.addAdjustmentToTarget({
            storeId: auth.storeId,
            documentId: Number(id),
            variantId: body.variant_id,
            targetQty: body.target_qty,
            lineNote: body.line_note,
          })
        );
      }
      return reply.code(201).send(
        await stockDocumentsService.addLine({
          storeId: auth.storeId,
          documentId: Number(id),
          variantId: body.variant_id,
          quantity: body.quantity,
          unitCostMilli: unitCostMilliFromInput(body),
          countedQty: body.counted_qty,
          lineNote: body.line_note,
        })
      );
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });

  fastify.post('/stock/documents/:id/lines/placeholder', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    const { id } = request.params as { id: string };
    try {
      const body = request.body as {
        name?: string;
        quantity?: number;
        unit_cost_cents?: number | null;
        unit_cost_milli?: number | null;
        price_cents?: number;
        attributes?: unknown;
        unit?: string;
        sku?: string | null;
        barcode?: string | null;
        line_note?: string | null;
        /** An existing card the stub joins when posted (clothing S1). */
        product_id?: number | null;
      };
      if (!body.name?.trim() && body.product_id == null) {
        return reply.code(400).send({ error: 'name required' });
      }
      if (body.price_cents == null) return reply.code(400).send({ error: 'price_cents required' });
      if (!body.quantity || body.quantity <= 0) {
        return reply.code(400).send({ error: 'quantity must be positive' });
      }
      const line = await stockDocumentsService.addPlaceholderLine({
        storeId: auth.storeId,
        documentId: Number(id),
        name: body.name ?? '',
        quantity: body.quantity,
        priceCents: body.price_cents,
        unitCostMilli: unitCostMilliFromInput(body),
        attributes: body.attributes,
        unit: body.unit,
        sku: body.sku,
        barcode: body.barcode,
        lineNote: body.line_note,
        productId: body.product_id,
      });
      // «Можливо це вже є» is for a NEW name; a stub on a card named the card.
      const suggestions =
        body.product_id != null
          ? []
          : await stockDocumentsService.suggestSimilarProducts(auth.storeId, body.name ?? '');
      return reply.code(201).send({ ...line, similar_products: suggestions });
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });

  fastify.patch('/stock/documents/:id/lines/:lineId', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    const { id, lineId } = request.params as { id: string; lineId: string };
    try {
      const body = request.body as {
        quantity?: number;
        unit_cost_cents?: number | null;
        unit_cost_milli?: number | null;
        counted_qty?: number | null;
        line_note?: string | null;
        placeholder_name?: string;
        placeholder_attributes?: unknown;
        placeholder_unit?: string;
        placeholder_sku?: string | null;
        placeholder_barcode?: string | null;
        placeholder_price_cents?: number;
      };
      return await stockDocumentsService.updateLine({
        storeId: auth.storeId,
        documentId: Number(id),
        lineId: Number(lineId),
        quantity: body.quantity,
        unitCostMilli: unitCostMilliFromInput(body),
        countedQty: body.counted_qty,
        lineNote: body.line_note,
        placeholderName: body.placeholder_name,
        placeholderAttributes: body.placeholder_attributes,
        placeholderUnit: body.placeholder_unit,
        placeholderSku: body.placeholder_sku,
        placeholderBarcode: body.placeholder_barcode,
        placeholderPriceCents: body.placeholder_price_cents,
      });
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });

  fastify.delete('/stock/documents/:id/lines/:lineId', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    const { id, lineId } = request.params as { id: string; lineId: string };
    try {
      await stockDocumentsService.removeLine(auth.storeId, Number(id), Number(lineId));
      return { ok: true };
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });

  fastify.post('/stock/documents/:id/lines/bulk', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    const { id } = request.params as { id: string };
    try {
      const body = request.body as {
        tag_ids?: number[];
        product_ids?: number[];
        variant_ids?: number[];
      };
      return await stockDocumentsService.addBulkInventoryLines({
        storeId: auth.storeId,
        documentId: Number(id),
        tagIds: body.tag_ids,
        productIds: body.product_ids,
        variantIds: body.variant_ids,
      });
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });

  fastify.post('/stock/documents/:id/refresh-system-qty', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    const { id } = request.params as { id: string };
    try {
      return await stockDocumentsService.refreshSystemQty(auth.storeId, Number(id));
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });

  fastify.post('/stock/documents/:id/post', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    const { id } = request.params as { id: string };
    try {
      const idempotencyKey =
        typeof request.headers['idempotency-key'] === 'string'
          ? request.headers['idempotency-key']
          : undefined;
      return await stockDocumentsService.postDocument({
        storeId: auth.storeId,
        documentId: Number(id),
        staffId: auth.staffId,
        idempotencyKey,
      });
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });

  fastify.post('/stock/documents/:id/reverse', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    const { id } = request.params as { id: string };
    try {
      const body = request.body as { note?: string };
      return await stockDocumentsService.reverseDocument({
        storeId: auth.storeId,
        documentId: Number(id),
        staffId: auth.staffId,
        note: body.note,
      });
    } catch (error) {
      return reply.code(400).send({ error: errorMessage(error) });
    }
  });

  // ── Stock reports ─────────────────────────────────────

  fastify.get('/stock/reports/on-hand', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    return stockReportsService.listOnHand(auth.storeId);
  });

  fastify.get('/stock/reports/movements', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    const q = request.query as {
      from?: string;
      to?: string;
      variant_id?: string;
      reason?: string;
    };
    return stockReportsService.listMovements(auth.storeId, {
      from: q.from,
      to: q.to,
      variantId: q.variant_id ? Number(q.variant_id) : undefined,
      reason: q.reason as import('../types.js').StockReason | undefined,
    });
  });

  fastify.get('/stock/reports/document-summary', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    const q = request.query as { from?: string; to?: string };
    return stockReportsService.documentSummary(auth.storeId, { from: q.from, to: q.to });
  });

  fastify.get('/stock/reports/movement-summary', async (request, reply) => {
    const auth = await ensureModule(request, reply, 'stock', { owner: true });
    if (!auth) return;
    const q = request.query as { from?: string; to?: string };
    if (!q.from || !q.to) return reply.code(400).send({ error: 'from and to required' });
    return stockReportsService.movementReport(auth.storeId, q.from, q.to);
  });

  // ── GTIN enrichment ───────────────────────────────────
}
