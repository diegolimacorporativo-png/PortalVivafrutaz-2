import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import bcrypt from "bcryptjs";
import test from "node:test";
import { validateIsolatedPreviewApiUrl, validateIsolatedPreviewDatabaseUrl, verifyIsolatedPreviewDatabase } from "../../server/core/runtimeMode";

if (process.env.ISOLATED_REMOTE_HOMOLOGATION_MODE === "1") {
  throw new Error("Este teste só aceita PostgreSQL local descartável; modo remoto bloqueado.");
}
const databaseUrl = validateIsolatedPreviewDatabaseUrl(process.env.ISOLATED_PREVIEW_DATABASE_URL, process.env.NODE_ENV);
const apiUrl = validateIsolatedPreviewApiUrl(process.env.ISOLATED_PREVIEW_API_URL);

async function request(path: string, init: RequestInit = {}, cookie?: string, companyId?: number) {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  if (cookie) headers.set("cookie", cookie);
  if (companyId != null) headers.set("x-empresa-id", String(companyId));
  const response = await fetch(new URL(path, apiUrl), { ...init, headers });
  const body = await response.json().catch(() => null);
  return { status: response.status, body, cookie: response.headers.get("set-cookie")?.split(";")[0] };
}

async function login(email: string, password: string, type: "admin" | "company") {
  const response = await request("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password, type }) });
  assert.equal(response.status, 200, `login ${type} fixture failed`);
  assert.ok(response.cookie);
  return response.cookie!;
}

test("HTTP: programação da mesma linha fica isolada por empresa e cliente não lê composições", { timeout: 90_000 }, async () => {
  const pool = new Pool({ connectionString: databaseUrl, ssl: false, max: 1, connectionTimeoutMillis: 5000 });
  const ids = { companyIds: [] as number[], userIds: [] as number[], productIds: [] as number[], scopeIds: [] as number[], familyIds: [] as number[], lineIds: [] as number[], sessionCookies: [] as string[] };
  try {
    await verifyIsolatedPreviewDatabase((sql) => pool.query(sql), process.env.ISOLATED_PREVIEW_DATA_DIR);
    const health = await request("/api/health");
    assert.equal(health.status, 200, "HTTP server must be running on the same isolated preview");

    const runId = randomBytes(8).toString("hex");
    const adminPassword = randomBytes(24).toString("hex");
    const companyPassword = randomBytes(24).toString("hex");
    const adminHash = await bcrypt.hash(adminPassword, 4);
    const companyHash = await bcrypt.hash(companyPassword, 4);
    const companyRows = await pool.query<{ id: number }>(`
      INSERT INTO companies (company_name, contact_name, email, password, allowed_order_days, client_type, contract_model)
      VALUES ('Preview Contract A ' || $1, 'Synthetic', $2, $3, '[]'::jsonb, 'contratual', 'fixo'),
             ('Preview Contract B ' || $1, 'Synthetic', $4, $5, '[]'::jsonb, 'contratual', 'fixo')
      RETURNING id`, [runId, `a-${runId}@example.invalid`, companyHash, `b-${runId}@example.invalid`, companyHash]);
    const companyA = companyRows.rows[0].id, companyB = companyRows.rows[1].id;
    ids.companyIds.push(companyA, companyB);
    const admin = await pool.query<{ id: number }>(`INSERT INTO users (empresa_id,name,email,password,role,password_changed_at)
      VALUES (NULL,'Preview Contract Admin',$1,$2,'ADMIN',NOW()) RETURNING id`, [`admin-${runId}@example.invalid`, adminHash]);
    ids.userIds.push(admin.rows[0].id);

    const products = await pool.query<{ id: number }>(`INSERT INTO products (name,category,unit,active,production_classification,empresa_id)
      VALUES ('Preview Pear ' || $1,'Frutas In Natura','UN',true,'IN_NATURA',NULL),
             ('Preview Tangerine ' || $1,'Frutas In Natura','UN',true,'IN_NATURA',NULL)
      RETURNING id`, [runId]);
    const pearId = products.rows[0].id, tangerineId = products.rows[1].id;
    ids.productIds.push(pearId, tangerineId);
    const scopeRows = await pool.query<{ id: number }>(`INSERT INTO contract_scopes (company_id,day_of_week,product_id,quantity)
      VALUES ($1,'Terça-feira',$2,10),($3,'Terça-feira',$2,20) RETURNING id`, [companyA, pearId, companyB]);
    const scopeA = scopeRows.rows[0].id, scopeB = scopeRows.rows[1].id;
    ids.scopeIds.push(scopeA, scopeB);

    const adminCookie = await login(`admin-${runId}@example.invalid`, adminPassword, "admin");
    const companyCookie = await login(`a-${runId}@example.invalid`, companyPassword, "company");
    ids.sessionCookies.push(adminCookie, companyCookie);

    const family = await request("/api/contract-lines/families", { method: "POST", body: JSON.stringify({ code: `ISO_${runId.toUpperCase()}`, name: "Estação" }) }, adminCookie, companyA);
    assert.equal(family.status, 201, JSON.stringify(family.body));
    ids.familyIds.push(family.body.id);
    const line = await request("/api/contract-lines/lines", { method: "POST", body: JSON.stringify({ familyId: family.body.id, name: "Estação" }) }, adminCookie, companyA);
    assert.equal(line.status, 201, JSON.stringify(line.body));
    ids.lineIds.push(line.body.id);

    for (const [companyId, scopeId] of [[companyA, scopeA], [companyB, scopeB]] as const) {
      const link = await request(`/api/contract-lines/companies/${companyId}/scopes/${scopeId}`,
        { method: "PUT", body: JSON.stringify({ lineId: line.body.id }) }, adminCookie, companyId);
      assert.equal(link.status, 200, JSON.stringify(link.body));
    }

    const monday = "2026-12-14";
    const compositionA = await request(`/api/contract-lines/companies/${companyA}/lines/${line.body.id}/compositions`,
      { method: "POST", body: JSON.stringify({ weekStart: monday, items: [{ productId: pearId, quantity: 2 }] }) }, adminCookie, companyA);
    assert.equal(compositionA.status, 201, JSON.stringify(compositionA.body));
    const compositionB = await request(`/api/contract-lines/companies/${companyB}/lines/${line.body.id}/compositions`,
      { method: "POST", body: JSON.stringify({ weekStart: monday, items: [{ productId: tangerineId, quantity: 3 }] }) }, adminCookie, companyB);
    assert.equal(compositionB.status, 201, JSON.stringify(compositionB.body));

    for (const [companyId, composition] of [[companyA, compositionA.body], [companyB, compositionB.body]] as const) {
      const published = await request(`/api/contract-lines/companies/${companyId}/compositions/${composition.id}/publish`,
        { method: "POST" }, adminCookie, companyId);
      assert.equal(published.status, 200, JSON.stringify(published.body));
    }
    const readA = await request(`/api/contract-lines/companies/${companyA}/lines/${line.body.id}/compositions`, {}, adminCookie, companyA);
    const readB = await request(`/api/contract-lines/companies/${companyB}/lines/${line.body.id}/compositions`, {}, adminCookie, companyB);
    assert.equal(readA.status, 200); assert.equal(readB.status, 200);
    assert.deepEqual(readA.body[0].items.map((item: any) => item.productName), [`Preview Pear ${runId}`]);
    assert.deepEqual(readB.body[0].items.map((item: any) => item.productName), [`Preview Tangerine ${runId}`]);

    const crossTenant = await request(`/api/contract-lines/companies/${companyB}/lines/${line.body.id}/compositions`, {}, adminCookie, companyA);
    assert.equal(crossTenant.status, 403, "tenant A must not read tenant B's schedule");
    const customerRead = await request(`/api/contract-lines/companies/${companyA}/lines/${line.body.id}/compositions`, {}, companyCookie, companyA);
    assert.ok(customerRead.status === 401 || customerRead.status === 403, "customer portal session must not read admin compositions");
  } finally {
    for (const cookie of ids.sessionCookies) {
      const encoded = cookie.split("=")[1]?.split(".")[0];
      if (encoded) await pool.query('DELETE FROM "session" WHERE sid = $1', [decodeURIComponent(encoded)]).catch(() => {});
    }
    if (ids.scopeIds.length) {
      await pool.query("DELETE FROM contract_scope_lines WHERE scope_id = ANY($1::int[])", [ids.scopeIds]);
      await pool.query("DELETE FROM contract_scopes WHERE id = ANY($1::int[])", [ids.scopeIds]);
    }
    if (ids.lineIds.length) await pool.query("DELETE FROM weekly_line_compositions WHERE line_id = ANY($1::int[])", [ids.lineIds]);
    if (ids.lineIds.length) await pool.query("DELETE FROM contract_product_lines WHERE id = ANY($1::int[])", [ids.lineIds]);
    if (ids.familyIds.length) await pool.query("DELETE FROM contract_line_families WHERE id = ANY($1::int[])", [ids.familyIds]);
    if (ids.productIds.length) await pool.query("DELETE FROM products WHERE id = ANY($1::int[])", [ids.productIds]);
    if (ids.userIds.length) await pool.query("DELETE FROM users WHERE id = ANY($1::int[])", [ids.userIds]);
    if (ids.companyIds.length) await pool.query("DELETE FROM companies WHERE id = ANY($1::int[])", [ids.companyIds]);
    await pool.end();
  }
});
