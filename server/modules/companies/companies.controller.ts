import type { Request, Response } from "express";
import { getTenantContext } from "../../core/tenant/context";
import { GLOBAL_USER_MANAGEMENT_ROLES } from "@shared/user-roles";
import {
  companiesService,
  CompaniesService,
} from "./companies.service";
import { ok, created, noContent } from "../../core/http/apiResponse";
import { ForbiddenError, UnauthorizedError } from "../../shared/errors/AppError";

function withoutCompanyPassword<T extends { password?: unknown }>(company: T): Omit<T, "password"> {
  const { password: _passwordHash, ...safeCompany } = company;
  return safeCompany;
}

/**
 * CompaniesController — thin HTTP adapter.
 *
 * Architecture decision: controllers do three things and nothing else:
 *   1. Pull pre-validated input out of `req` (validation already happened).
 *   2. Call the service.
 *   3. Shape the response via apiResponse helpers.
 * No business logic, no DB calls, no Zod, no try/catch (asyncHandler does it).
 */
export class CompaniesController {
  constructor(
    private readonly service: CompaniesService = companiesService,
  ) {}

  private getUserId(req: Request): number {
    const userId = (req as any).userId ?? (req as any).session?.userId;
    if (!userId) throw new UnauthorizedError();
    return userId;
  }

  // ── Companies CRUD ─────────────────────────────────────────────────────
  list = async (req: Request, res: Response) => {
    if ((req.query as any).page !== undefined) {
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 25));
      const search = req.query.search as string | undefined;
      const status = req.query.status as string | undefined;
      const clientType = req.query.clientType as string | undefined;
      const result = await this.service.listPaginated({ page, limit, search, status, clientType });
      return ok(res, { ...result, data: result.data.map(withoutCompanyPassword) });
    }
    const result = await this.service.list();
    console.log("[COMPANIES_LIST]", {
      userId: (req as any).session?.userId,
      role: (req as any).session?.role ?? (req as any).user?.role,
      tenant: (req as any).empresaId ?? null,
      total: result.length,
    });
    return ok(res, result.map(withoutCompanyPassword));
  };

  get = async (req: Request, res: Response) => {
    const id = Number((req.params as any).id);
    return ok(res, withoutCompanyPassword(await this.service.get(id)));
  };

  create = async (req: Request, res: Response) => {
    const body = {
      ...req.body,
      mustChangePassword: false,
      passwordTemporary: false,
      passwordChangedAt: new Date(),
    };
    console.warn("[CREATE_COMPANY_BACKEND]", {
      userId: (req as any).session?.userId,
      role: (req as any).session?.role ?? (req as any).user?.role,
      body: { ...body, password: "[REDACTED]" },
    });
    const company = await this.service.create(body as any);
    const { password: _passwordHash, ...safeCompany } = company;
    res.status(201).json(safeCompany);
  };

  update = async (req: Request, res: Response) => {
    const id = Number((req.params as any).id);
    const updates = req.body as Record<string, unknown>;
    const principal = getTenantContext()?.principal;
    const canManageCompanyPassword =
      principal?.kind === "admin" &&
      GLOBAL_USER_MANAGEMENT_ROLES.some((role) => role === principal.role);
    if (updates.password !== undefined && !canManageCompanyPassword) {
      throw new ForbiddenError("A redefinição da senha da empresa só pode ser feita pela equipe interna.");
    }

    const payload = updates.password !== undefined
      ? {
          ...updates,
          mustChangePassword: false,
          passwordTemporary: false,
          passwordChangedAt: new Date(),
          loginAttempts: 0,
          isLocked: false,
        }
      : updates;
    const { password: _passwordHash, ...safeCompany } = await this.service.update(id, payload as any);
    return ok(res, safeCompany);
  };

  remove = async (req: Request, res: Response) => {
    const id = Number((req.params as any).id);
    await this.service.delete(id);
    return noContent(res);
  };

  // ── /my/preferred-order-type ───────────────────────────────────────────
  updatePreferredOrderType = async (req: Request, res: Response) => {
    const companyId = (req as any).session?.companyId;
    if (!companyId) throw new UnauthorizedError();
    const out = await this.service.updatePreferredOrderType(
      companyId,
      (req.body as any).preferredOrderType,
    );
    return ok(res, out);
  };

  // ── /delivery-suggestions ──────────────────────────────────────────────
  deliverySuggestions = async (req: Request, res: Response) => {
    const city = (req.query as any).city as string | undefined;
    return ok(res, await this.service.deliverySuggestions(city));
  };

  // ── Contract scopes ────────────────────────────────────────────────────
  listScopes = async (req: Request, res: Response) => {
    const id = Number((req.params as any).id);
    return ok(res, await this.service.listScopes(id));
  };

  createScope = async (req: Request, res: Response) => {
    const id = Number((req.params as any).id);
    return created(res, await this.service.createScope(id, req.body));
  };

  updateScope = async (req: Request, res: Response) => {
    const id = Number((req.params as any).id);
    const scopeId = Number((req.params as any).scopeId);
    return ok(res, await this.service.updateScope(scopeId, id, req.body));
  };

  deleteScope = async (req: Request, res: Response) => {
    const id = Number((req.params as any).id);
    const scopeId = Number((req.params as any).scopeId);
    await this.service.deleteScope(scopeId, id);
    return noContent(res);
  };

  // ── Contract management ────────────────────────────────────────────────
  updateContractInfo = async (req: Request, res: Response) => {
    const id = Number((req.params as any).id);
    const userId = this.getUserId(req);
    return ok(res, await this.service.updateContractInfo(id, req.body, userId));
  };

  listAdjustments = async (req: Request, res: Response) => {
    const id = Number((req.params as any).id);
    return ok(res, await this.service.listAdjustments(id));
  };

  createAdjustment = async (req: Request, res: Response) => {
    const id = Number((req.params as any).id);
    const userId = this.getUserId(req);
    return created(
      res,
      await this.service.createAdjustment(id, req.body, userId),
    );
  };

  updateAdjustment = async (req: Request, res: Response) => {
    const id = Number((req.params as any).id);
    const adjId = Number((req.params as any).adjId);
    return ok(res, await this.service.updateAdjustment(adjId, id, req.body));
  };

  sendAdjustmentEmail = async (req: Request, res: Response) => {
    const id = Number((req.params as any).id);
    const adjId = Number((req.params as any).adjId);
    const userId = this.getUserId(req);
    return ok(
      res,
      await this.service.sendAdjustmentEmail(id, adjId, req.body, userId),
    );
  };

  // ── generate-orders-from-scope ─────────────────────────────────────────
  generateOrdersFromScope = async (req: Request, res: Response) => {
    const id = Number((req.params as any).id);
    return ok(res, await this.service.generateOrdersFromScope(id));
  };

  // ── Company addresses ──────────────────────────────────────────────────
  listAddresses = async (req: Request, res: Response) => {
    const id = Number((req.params as any).id);
    return ok(res, await this.service.listAddresses(id));
  };

  createAddress = async (req: Request, res: Response) => {
    const id = Number((req.params as any).id);
    return created(res, await this.service.createAddress(id, req.body));
  };

  updateAddress = async (req: Request, res: Response) => {
    const companyId = Number((req.params as any).companyId);
    const addrId = Number((req.params as any).addrId);
    return ok(
      res,
      await this.service.updateAddress(addrId, companyId, req.body),
    );
  };

  deleteAddress = async (req: Request, res: Response) => {
    const companyId = Number((req.params as any).companyId);
    const addrId = Number((req.params as any).addrId);
    await this.service.deleteAddress(addrId, companyId);
    return noContent(res);
  };

  setPrimaryAddress = async (req: Request, res: Response) => {
    const companyId = Number((req.params as any).companyId);
    const addrId = Number((req.params as any).addrId);
    return ok(res, await this.service.setPrimaryAddress(companyId, addrId));
  };

  // ── GPS ────────────────────────────────────────────────────────────────
  gpsStatus = async (req: Request, res: Response) => {
    const id = Number((req.params as any).id);
    return ok(res, await this.service.gpsStatus(id));
  };

  gpsToggle = async (req: Request, res: Response) => {
    const id = Number((req.params as any).id);
    const userId = this.getUserId(req);
    return ok(
      res,
      await this.service.gpsToggle(id, (req.body as any).enabled, userId),
    );
  };
}

export const companiesController = new CompaniesController();
