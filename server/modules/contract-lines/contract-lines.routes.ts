import { Router } from "express";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../../database/db";
import { requireAuth } from "../../core/http/requireAuth";
import { asyncHandler } from "../../core/http/asyncHandler";
import { tenantContext } from "../../middleware/tenant";
import { getTenantContext } from "../../core/tenant/context";
import { GLOBAL_SCOPE_ROLES } from "@shared/user-roles";
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from "../../shared/errors/AppError";
import { contractLineFamilies as families, contractProductLines as lines, contractScopeLines as links,
  contractScopes, weeklyLineCompositions as compositions, weeklyLineCompositionItems as items,
  products, companies } from "@shared/schema";
import { resolveProductionClassification } from "../../../shared/production-classification";
import { canManageComposition, requireMonday } from "./contract-lines.policy";

export const contractLinesRouter = Router();
contractLinesRouter.use(requireAuth, tenantContext);

const gate = (action: "read" | "compose" | "catalog") => (_req: any, _res: any, next: any) => {
  const principal = getTenantContext()?.principal;
  if (principal?.kind !== "admin" || !canManageComposition(principal.role ?? "", action)) {
    return next(new ForbiddenError("Perfil sem permissão para linhas contratuais."));
  }
  next();
};

function assertCompanyAccess(companyId: number) {
  const ctx = getTenantContext();
  if (!ctx || ctx.principal.kind !== "admin" ||
    (ctx.empresaId !== null ? ctx.empresaId !== companyId : !(GLOBAL_SCOPE_ROLES as readonly string[]).includes(ctx.principal.role ?? ""))) {
    throw new ForbiddenError("Empresa fora do escopo autorizado.");
  }
}

const id = (value: unknown) => {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number <= 0) throw new BadRequestError("Identificador inválido.");
  return number;
};
const lineBody = z.object({ familyId: z.number().int().positive(), name: z.string().trim().min(1).max(100).optional() });
const compositionBody = z.object({ weekStart: z.string(), items: z.array(z.object({
  productId: z.number().int().positive(), quantity: z.number().finite().positive().max(99999999999),
})).min(1).max(500) });
function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new BadRequestError("Dados inválidos.");
  return result.data;
}
function validateCompositionBody(body: unknown) {
  const parsed = parse(compositionBody, body);
  try { requireMonday(parsed.weekStart); } catch { throw new BadRequestError("Informe a segunda-feira válida da semana."); }
  if (new Set(parsed.items.map(item => item.productId)).size !== parsed.items.length) throw new BadRequestError("Produto repetido.");
  return parsed;
}

async function assertLineAssignedToCompany(executor: any, companyId: number, lineId: number) {
  const [assigned] = await executor.select({ id: links.lineId }).from(links)
    .innerJoin(contractScopes, eq(contractScopes.id, links.scopeId))
    .where(and(eq(contractScopes.companyId, companyId), eq(links.lineId, lineId))).limit(1).for("share");
  if (!assigned) throw new BadRequestError("A linha não está vinculada ao escopo desta empresa.");
}

async function validateCompositionProducts(executor: any, productItems: Array<{ productId: number }>) {
  for (const item of productItems) {
    const [product] = await executor.select({
      id: products.id, name: products.name, category: products.category, unit: products.unit,
      active: products.active, empresaId: products.empresaId,
      productionClassification: products.productionClassification, isIndustrialized: products.isIndustrialized,
    }).from(products).where(eq(products.id, item.productId));
    if (!product?.active || product.empresaId != null || !product.unit?.trim()) {
      throw new BadRequestError("A composição aceita somente produtos globais ativos com unidade cadastrada.");
    }
    // Resolve classification using the same catalog rule as the production export.
    resolveProductionClassification(product.category, product.productionClassification);
  }
}

async function compositionWithItems(executor: any, companyId: number, lineId: number, row: any) {
  const compositionItems = await executor.select({
    id: items.id, productId: products.id, productName: products.name, category: products.category,
    unit: products.unit, productionClassification: products.productionClassification,
    isIndustrialized: products.isIndustrialized, quantity: items.quantity,
  }).from(items).innerJoin(products, eq(products.id, items.productId)).where(eq(items.compositionId, row.id));
  return { ...row, companyId, lineId, items: compositionItems.map((item: any) => ({
    ...item,
    productionClassification: resolveProductionClassification(item.category, item.productionClassification),
    isIndustrialized: item.isIndustrialized === true,
    quantity: Number(item.quantity),
  })) };
}

contractLinesRouter.get("/", gate("read"), asyncHandler(async (_req, res) => {
  const [familyRows, lineRows] = await Promise.all([
    db.select().from(families).orderBy(asc(families.id)),
    db.select().from(lines).orderBy(asc(lines.familyId), asc(lines.number)),
  ]);
  res.json({ families: familyRows, lines: lineRows });
}));

contractLinesRouter.post("/families", gate("catalog"), asyncHandler(async (req, res) => {
  const body = parse(z.object({ code: z.string().trim().regex(/^[A-Z0-9_]{2,30}$/), name: z.string().trim().min(1).max(100) }), req.body);
  const [row] = await db.insert(families).values(body).onConflictDoNothing({ target: families.code }).returning();
  if (!row) throw new ConflictError("Já existe uma família com este código.");
  res.status(201).json(row);
}));

contractLinesRouter.patch("/families/:id", gate("catalog"), asyncHandler(async (req, res) => {
  const body = parse(z.object({ name: z.string().trim().min(1).max(100).optional(), active: z.boolean().optional() }), req.body);
  const [row] = await db.update(families).set(body).where(eq(families.id, id(req.params.id))).returning();
  if (!row) throw new NotFoundError("Família não encontrada.");
  res.json(row);
}));

contractLinesRouter.post("/lines", gate("catalog"), asyncHandler(async (req, res) => {
  const body = parse(lineBody, req.body);
  const row = await db.transaction(async tx => {
    const [family] = await tx.select().from(families).where(eq(families.id, body.familyId)).for("update");
    if (!family?.active) throw new BadRequestError("Família inexistente ou inativa.");
    const [maximum] = await tx.select({ number: sql<number>`coalesce(max(${lines.number}), 0)` })
      .from(lines).where(eq(lines.familyId, body.familyId));
    const number = Number(maximum.number) + 1;
    const defaultName = number === 1 ? family.name : `${family.name} ${number - 1}`;
    const [created] = await tx.insert(lines).values({ familyId: body.familyId, number, name: body.name || defaultName }).returning();
    return created;
  });
  res.status(201).json(row);
}));

contractLinesRouter.patch("/lines/:id", gate("catalog"), asyncHandler(async (req, res) => {
  const body = parse(z.object({ name: z.string().trim().min(1).max(100).optional(), active: z.boolean().optional() }), req.body);
  const [row] = await db.update(lines).set(body).where(eq(lines.id, id(req.params.id))).returning();
  if (!row) throw new NotFoundError("Linha não encontrada.");
  res.json(row);
}));

contractLinesRouter.get("/companies/:companyId/scopes", gate("read"), asyncHandler(async (req, res) => {
  const companyId = id(req.params.companyId); assertCompanyAccess(companyId);
  res.json(await db.select({ scopeId: contractScopes.id, lineId: links.lineId }).from(contractScopes)
    .leftJoin(links, eq(links.scopeId, contractScopes.id)).where(eq(contractScopes.companyId, companyId)));
}));

contractLinesRouter.put("/companies/:companyId/scopes/:scopeId", gate("catalog"), asyncHandler(async (req, res) => {
  const companyId = id(req.params.companyId), scopeId = id(req.params.scopeId); assertCompanyAccess(companyId);
  const body = parse(z.object({ lineId: z.number().int().positive().nullable() }), req.body);
  await db.transaction(async tx => {
    const [scope] = await tx.select().from(contractScopes)
      .where(and(eq(contractScopes.id, scopeId), eq(contractScopes.companyId, companyId))).for("update");
    if (!scope) throw new NotFoundError("Escopo não encontrado.");
    if (body.lineId === null) { await tx.delete(links).where(eq(links.scopeId, scopeId)); return; }
    const [company] = await tx.select().from(companies).where(eq(companies.id, companyId)).for("share");
    if (!company?.active || company.clientType !== "contratual") throw new BadRequestError("Linhas contratuais só podem ser vinculadas a clientes contratuais ativos.");
    const [line] = await tx.select().from(lines).where(eq(lines.id, body.lineId)).for("share");
    const [family] = line ? await tx.select().from(families).where(eq(families.id, line.familyId)).for("share") : [];
    if (!line?.active || !family?.active) throw new BadRequestError("Linha ou família inexistente ou inativa.");
    await tx.insert(links).values({ scopeId, lineId: body.lineId }).onConflictDoUpdate({ target: links.scopeId, set: { lineId: body.lineId } });
  });
  res.json({ scopeId, lineId: body.lineId });
}));

contractLinesRouter.get("/companies/:companyId/lines", gate("read"), asyncHandler(async (req, res) => {
  const companyId = id(req.params.companyId); assertCompanyAccess(companyId);
  const rows = await db.select({ id: lines.id, familyId: lines.familyId, familyName: families.name,
    number: lines.number, name: lines.name, active: lines.active, scopeId: contractScopes.id,
    scopeProductId: contractScopes.productId, scopeQuantity: contractScopes.quantity, dayOfWeek: contractScopes.dayOfWeek,
    scopeProductName: products.name,
  }).from(links)
    .innerJoin(contractScopes, eq(contractScopes.id, links.scopeId))
    .innerJoin(lines, eq(lines.id, links.lineId))
    .innerJoin(families, eq(families.id, lines.familyId))
    .leftJoin(products, eq(products.id, contractScopes.productId))
    .where(eq(contractScopes.companyId, companyId)).orderBy(asc(lines.familyId), asc(lines.number), asc(contractScopes.dayOfWeek));
  res.json(rows);
}));

contractLinesRouter.get("/companies/:companyId/lines/:lineId/compositions", gate("read"), asyncHandler(async (req, res) => {
  const companyId = id(req.params.companyId), lineId = id(req.params.lineId); assertCompanyAccess(companyId);
  await assertLineAssignedToCompany(db, companyId, lineId);
  const principal = getTenantContext()?.principal;
  const role = principal?.kind === "admin" ? principal.role ?? "" : "";
  const filters = [eq(compositions.companyId, companyId), eq(compositions.lineId, lineId)];
  if (!canManageComposition(role, "compose")) filters.push(eq(compositions.status, "PUBLISHED"));
  const rows = await db.select().from(compositions).where(and(...filters))
    .orderBy(desc(compositions.weekStart), desc(compositions.version));
  res.json(await Promise.all(rows.map(row => compositionWithItems(db, companyId, lineId, row))));
}));

contractLinesRouter.post("/companies/:companyId/lines/:lineId/compositions", gate("compose"), asyncHandler(async (req, res) => {
  const companyId = id(req.params.companyId), lineId = id(req.params.lineId); assertCompanyAccess(companyId);
  const body = validateCompositionBody(req.body);
  const row = await db.transaction(async tx => {
    const [company] = await tx.select().from(companies).where(eq(companies.id, companyId)).for("update");
    if (!company?.active || company.clientType !== "contratual") throw new BadRequestError("A programação só pode ser criada para uma empresa contratual ativa.");
    await assertLineAssignedToCompany(tx, companyId, lineId);
    const [line] = await tx.select().from(lines).where(eq(lines.id, lineId)).for("update");
    const [family] = line ? await tx.select().from(families).where(eq(families.id, line.familyId)).for("share") : [];
    if (!line?.active || !family?.active) throw new BadRequestError("Linha ou família inativa.");
    await validateCompositionProducts(tx, body.items);
    const [maximum] = await tx.select({ version: sql<number>`coalesce(max(${compositions.version}), 0)` }).from(compositions)
      .where(and(eq(compositions.companyId, companyId), eq(compositions.lineId, lineId), eq(compositions.weekStart, body.weekStart)));
    const [created] = await tx.insert(compositions).values({ companyId, lineId, weekStart: body.weekStart,
      version: Number(maximum.version) + 1, createdBy: id((req as any).session.userId) }).returning();
    await tx.insert(items).values(body.items.map(item => ({ compositionId: created.id, productId: item.productId, quantity: String(item.quantity) })));
    return created;
  });
  res.status(201).json(row);
}));

contractLinesRouter.put("/companies/:companyId/compositions/:compositionId", gate("compose"), asyncHandler(async (req, res) => {
  const companyId = id(req.params.companyId); assertCompanyAccess(companyId);
  const compositionId = id(req.params.compositionId), body = validateCompositionBody(req.body);
  await db.transaction(async tx => {
    const [row] = await tx.select().from(compositions)
      .where(and(eq(compositions.id, compositionId), eq(compositions.companyId, companyId))).for("update");
    if (!row || row.status !== "DRAFT" || row.weekStart !== body.weekStart) throw new BadRequestError("Somente rascunhos da mesma empresa e semana podem ser editados.");
    await assertLineAssignedToCompany(tx, companyId, row.lineId);
    await validateCompositionProducts(tx, body.items);
    await tx.delete(items).where(eq(items.compositionId, row.id));
    await tx.insert(items).values(body.items.map(item => ({ compositionId: row.id, productId: item.productId, quantity: String(item.quantity) })));
  });
  res.json({ success: true });
}));

contractLinesRouter.post("/companies/:companyId/compositions/:compositionId/publish", gate("compose"), asyncHandler(async (req, res) => {
  const companyId = id(req.params.companyId); assertCompanyAccess(companyId);
  const compositionId = id(req.params.compositionId);
  const result = await db.transaction(async tx => {
    const [row] = await tx.select().from(compositions)
      .where(and(eq(compositions.id, compositionId), eq(compositions.companyId, companyId))).for("update");
    if (!row || row.status !== "DRAFT") throw new BadRequestError("Somente rascunhos desta empresa podem ser publicados.");
    const [company] = await tx.select().from(companies).where(eq(companies.id, companyId)).for("update");
    if (!company?.active || company.clientType !== "contratual") throw new BadRequestError("Empresa contratual inativa.");
    await assertLineAssignedToCompany(tx, companyId, row.lineId);
    const [line] = await tx.select().from(lines).where(eq(lines.id, row.lineId)).for("update");
    const [family] = line ? await tx.select().from(families).where(eq(families.id, line.familyId)).for("share") : [];
    if (!line?.active || !family?.active) throw new BadRequestError("Linha ou família inativa não pode ser publicada.");
    const [latest] = await tx.select().from(compositions).where(and(eq(compositions.companyId, companyId),
      eq(compositions.lineId, row.lineId), eq(compositions.weekStart, row.weekStart), eq(compositions.status, "PUBLISHED")))
      .orderBy(desc(compositions.version)).limit(1);
    if (latest && latest.version >= row.version) throw new ConflictError("Já existe versão publicada igual ou posterior.");
    const entries = await tx.select().from(items).where(eq(items.compositionId, row.id));
    if (!entries.length) throw new BadRequestError("Composição vazia.");
    await validateCompositionProducts(tx, entries);
    const [updated] = await tx.update(compositions).set({ status: "PUBLISHED",
      publishedBy: id((req as any).session.userId), publishedAt: new Date() }).where(eq(compositions.id, row.id)).returning();
    return updated;
  });
  res.json(result);
}));
