import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";
import { db } from "../../server/database/db";
import { runWithTenant } from "../../server/core/tenant/context";
import { CompaniesRepository } from "../../server/modules/companies/companies.repository";

test("global director reads only the requested company's contract scope", async (t) => {
  let condition: unknown;
  const rows = [{ id: 1, companyId: 42, quantity: 2, unitPrice: "10.00" }];
  t.mock.method(db, "select", (() => ({
    from: () => ({ where: (where: unknown) => { condition = where; return Promise.resolve(rows); } }),
  })) as any);
  const result = await runWithTenant(
    { principal: { kind: "admin", userId: 7, role: "DIRECTOR", empresaId: null }, empresaId: null },
    () => new CompaniesRepository().listScopes(42),
  );
  assert.deepEqual(result, rows);
  const query = new PgDialect().sqlToQuery(condition as any);
  assert.deepEqual(query.params, [42]);
  assert.match(query.sql, /company_id/);
});

test("pinned users cannot read another company's contract scope", async (t) => {
  const select = t.mock.method(db, "select", (() => { throw new Error("unexpected query"); }) as any);
  await assert.rejects(() => runWithTenant(
    { principal: { kind: "company", empresaId: 10 }, empresaId: 10 },
    () => new CompaniesRepository().listScopes(42),
  ), /Tenant não autorizado/);
  assert.equal(select.mock.callCount(), 0);
});

test("scope updates constrain both scope and company IDs", async (t) => {
  let condition: unknown;
  t.mock.method(db, "update", (() => ({ set: () => ({ where: (where: unknown) => {
    condition = where;
    return { returning: async () => [{ id: 8, companyId: 42 }] };
  } }) })) as any);
  await runWithTenant(
    { principal: { kind: "admin", userId: 7, role: "DIRECTOR", empresaId: null }, empresaId: null },
    () => new CompaniesRepository().updateScope(8, 42, { quantity: 2 }),
  );
  assert.deepEqual(new PgDialect().sqlToQuery(condition as any).params, [8, 42]);
});
