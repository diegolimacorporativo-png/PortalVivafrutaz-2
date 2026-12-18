import { Router } from "express";
import { asyncHandler } from "../../shared/utils/asyncHandler";
import { validate } from "../../shared/middlewares/validate";
import { tenantContext } from "../../middleware/tenant";
import { requireTabPermission } from "../../middleware/requireTabPermission";
import { requireAuth, requireRole } from "../../core/http/requireAuth";
import { productionController } from "./production.controller";
import {
  generateBatchBodySchema,
  productionConsolidationQuerySchema,
  updateBatchStatusBodySchema,
  updateItemCheckBodySchema,
  listBatchesQuerySchema,
  batchIdParamSchema,
  productionExportParamsSchema,
  productionExportQuerySchema,
  manualBatchItemBodySchema,
  manualExportMappingBodySchema,
} from "./production.validation";
import { PRODUCTION_ACCESS_ROLES } from "./production-authorization";

export const productionRouter = Router();

// Production is an admin-only module. tenantContext then resolves the
// authenticated internal principal; production queries deliberately use an
// explicit global scope instead of the currently selected company.
productionRouter.use(
  requireAuth,
  requireRole([...PRODUCTION_ACCESS_ROLES]),
  tenantContext,
  requireTabPermission("production"),
);

productionRouter.get("/export-columns/in-natura", asyncHandler(productionController.inNaturaColumns));

// ─── Batch routes ──────────────────────────────────────────────

productionRouter.get(
  "/consolidated",
  validate(productionConsolidationQuerySchema, "query"),
  asyncHandler(productionController.consolidated),
);

productionRouter.post(
  "/contract-demand/prepare",
  validate(productionConsolidationQuerySchema, "body"),
  asyncHandler(productionController.prepareContractDemand),
);

// GET  /api/production/batches          — list batches
productionRouter.get(
  "/batches",
  validate(listBatchesQuerySchema, "query"),
  asyncHandler(productionController.list),
);

// POST /api/production/batches/generate — generate batch from orders
productionRouter.post(
  "/batches/generate",
  validate(generateBatchBodySchema, "body"),
  asyncHandler(productionController.generate),
);

productionRouter.patch(
  "/batches/:id/manual-export-mapping",
  validate(batchIdParamSchema, "params"),
  validate(manualExportMappingBodySchema, "body"),
  asyncHandler(productionController.updateManualExportMapping),
);

// Exports read the immutable global batch snapshot; the endpoint never
// recalculates from current orders or catalog rows.
productionRouter.get(
  "/batches/:id/export/:kind",
  validate(productionExportParamsSchema, "params"),
  validate(productionExportQuerySchema, "query"),
  asyncHandler(productionController.exportBatch),
);

// Manual production-only source: it adds an auditable row to the batch snapshot,
// without creating or changing commercial orders.
productionRouter.post(
  "/batches/:id/manual-items",
  validate(batchIdParamSchema, "params"),
  validate(manualBatchItemBodySchema, "body"),
  asyncHandler(productionController.addManualBatchItem),
);

// GET  /api/production/batches/:id      — get batch + items
productionRouter.get(
  "/batches/:id",
  validate(batchIdParamSchema, "params"),
  asyncHandler(productionController.getById),
);

// PATCH /api/production/batches/:id/status — transition status
productionRouter.patch(
  "/batches/:id/status",
  validate(batchIdParamSchema, "params"),
  validate(updateBatchStatusBodySchema, "body"),
  asyncHandler(productionController.updateStatus),
);

// DELETE /api/production/batches/:id    — delete batch (admin)
productionRouter.delete(
  "/batches/:id",
  validate(batchIdParamSchema, "params"),
  asyncHandler(productionController.deleteBatch),
);

// ─── Item routes ───────────────────────────────────────────────

// PATCH /api/production/batch-items/:itemId/check — update checked quantity
productionRouter.patch(
  "/batch-items/:itemId/check",
  asyncHandler(productionController.updateItemCheck),
);
