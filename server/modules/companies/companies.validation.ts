import { z } from "zod";
import {
  insertCompanySchema,
  insertContractScopeSchema,
  insertContractAdjustmentSchema,
  insertCompanyAddressSchema,
} from "@shared/schema";

/**
 * Validation layer for the companies module.
 *
 * Architecture decision: we extend the auto-generated Drizzle insert schemas
 * (single source of truth from `@shared/schema`) and tighten them where the
 * HTTP layer needs stricter rules than the database. Controllers never touch
 * Zod directly — they receive parsed, typed data via validateRequest.
 */

// ── Path params ──────────────────────────────────────────────────────────
const numericId = z
  .union([z.string(), z.number()])
  .transform((v) => Number(v))
  .refine((n) => Number.isInteger(n) && n > 0, { message: "ID inválido" });

export const idParamSchema = z.object({ id: numericId });

export const scopeParamSchema = z.object({
  id: numericId,
  scopeId: numericId,
});

export const adjParamSchema = z.object({
  id: numericId,
  adjId: numericId,
});

export const addressParamSchema = z.object({
  companyId: numericId,
  addrId: numericId,
});

// ── Numeric coercion helper ──────────────────────────────────────────────
// drizzle-zod maps PostgreSQL numeric() → z.string(), but HTTP clients may
// send numbers or strings.  This helper accepts both (plus null/undefined)
// and always produces string | null — exactly what Drizzle/PG expects for
// numeric columns.
const numericCoerce = z
  .union([z.string(), z.number(), z.null()])
  .optional()
  .transform((v) => (v == null || v === "" ? null : String(v)));

// ── Companies CRUD ──────────────────────────────────────────────────────
// Override every numeric() column so the route accepts number | string | null
// from the client while the repository always receives string | null.
const companyNumericOverrides = {
  adminFee:         numericCoerce,
  latitude:         numericCoerce,
  longitude:        numericCoerce,
  minWeeklyBilling: numericCoerce,
  manualAvgCost:    numericCoerce,
};

const contractCycleDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Informe a data inicial do ciclo.")
  .nullable().optional().refine((value) => {
    if (!value) return true;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value && parsed.getUTCDay() === 1;
  }, "O início do ciclo precisa ser uma segunda-feira.");

export const createCompanySchema = insertCompanySchema
  .omit({ password: true })
  .extend({
    ...companyNumericOverrides,
    contractCycleStartDate: contractCycleDate,
    // The database column remains NOT NULL for legacy compatibility, while
    // company onboarding may omit this contact until the customer supplies it.
    contactName: z.string().trim().optional().default(""),
    password: z.string().min(8, "A senha deve ter pelo menos 8 caracteres"),
  });
// Password changes are accepted only on authenticated internal management
// flows; customer portal sessions cannot change company credentials.
export const updateCompanySchema = createCompanySchema.partial().extend({
  // Company edit forms from older clients submit password: "" when the
  // operator is not changing credentials. Treat blank as omitted; non-empty
  // values still require the normal minimum length.
  password: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(8, "A senha deve ter pelo menos 8 caracteres").optional(),
  ),
});

// ── /my/preferred-order-type (company portal self-service) ──────────────
export const updatePreferredOrderTypeSchema = z.object({
  preferredOrderType: z.enum(["semanal", "mensal", "pontual"], {
    errorMap: () => ({ message: "Tipo inválido" }),
  }),
});

// ── /delivery-suggestions ───────────────────────────────────────────────
export const deliverySuggestionsQuerySchema = z.object({
  city: z.string().optional(),
});

// ── Contract scopes ─────────────────────────────────────────────────────
export const createContractScopeBodySchema = z.object({
  dayOfWeek: z.string().min(1, "Dia da semana obrigatório"),
  weekNumber: z.number().int().min(1).max(5).nullable().optional(),
  scopeCategory: z.string().nullable().optional(),
  productId: z.union([z.string(), z.number()]).transform((v) => Number(v)),
  quantity: z
    .union([z.string(), z.number()])
    .transform((v) => Number(v) || 1)
    .optional(),
  unitPrice: z
    .union([z.string(), z.number(), z.null()])
    .optional()
    .transform((v) => (v == null || v === "" ? null : String(v))),
  averageCost: z
    .union([z.string(), z.number(), z.null()])
    .optional()
    .transform((v) => (v == null || v === "" ? null : String(v))),
  observation: z.string().nullable().optional(),
});

export const updateContractScopeBodySchema = createContractScopeBodySchema
  .partial()
  .extend({
    productId: z
      .union([z.string(), z.number()])
      .transform((v) => Number(v))
      .optional(),
  });

// ── Contract management ─────────────────────────────────────────────────
export const updateContractInfoSchema = z.object({
  contractStartDate: z.string().nullable().optional(),
  contractEndDate: z.string().nullable().optional(),
  contractVigencia: z
    .enum(["prazo_indefinido", "prazo_determinado"])
    .nullable()
    .optional(),
});

export const createContractAdjustmentBodySchema = insertContractAdjustmentSchema
  .omit({ companyId: true, responsibleUserId: true, responsibleEmail: true });

export const updateContractAdjustmentBodySchema = insertContractAdjustmentSchema
  .partial()
  .omit({ companyId: true, responsibleUserId: true, responsibleEmail: true });

export const sendAdjustmentEmailBodySchema = z.object({
  emailSubject: z.string().optional(),
  emailBody: z.string().optional(),
});

// ── Company addresses ───────────────────────────────────────────────────
export const createCompanyAddressBodySchema = insertCompanyAddressSchema.omit({
  companyId: true,
});
export const updateCompanyAddressBodySchema =
  insertCompanyAddressSchema.partial();

// ── GPS ─────────────────────────────────────────────────────────────────
export const gpsToggleSchema = z.object({
  enabled: z.boolean(),
});
