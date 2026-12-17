import assert from "node:assert/strict";
import { test } from "node:test";
import { CompaniesController } from "../../server/modules/companies/companies.controller";

function responseCapture() {
  let body: any;
  return {
    response: {
      status() { return this; },
      json(value: unknown) { body = value; return this; },
    } as any,
    body: () => body,
  };
}

test("company list responses omit password hashes in paginated and unpaginated results", async () => {
  const company = { id: 1, companyName: "Empresa teste", password: "bcrypt-hash" };
  const controller = new CompaniesController({
    list: async () => [company],
    listPaginated: async () => ({ data: [company], total: 1, page: 1, limit: 25, totalPages: 1 }),
  } as any);

  const plain = responseCapture();
  await controller.list({ query: {} } as any, plain.response);
  assert.deepEqual(plain.body().data, [{ id: 1, companyName: "Empresa teste" }]);
  assert.equal(JSON.stringify(plain.body()).includes("bcrypt-hash"), false);

  const paginated = responseCapture();
  await controller.list({ query: { page: "1", limit: "25" } } as any, paginated.response);
  assert.deepEqual(paginated.body().data.data, [{ id: 1, companyName: "Empresa teste" }]);
  assert.equal(paginated.body().data.total, 1);
  assert.equal(JSON.stringify(paginated.body()).includes("bcrypt-hash"), false);
});

test("company detail response omits password hash", async () => {
  const controller = new CompaniesController({
    get: async () => ({ id: 2, companyName: "Empresa detalhe", password: "bcrypt-hash" }),
  } as any);
  const capture = responseCapture();

  await controller.get({ params: { id: "2" } } as any, capture.response);

  assert.deepEqual(capture.body().data, { id: 2, companyName: "Empresa detalhe" });
  assert.equal(JSON.stringify(capture.body()).includes("bcrypt-hash"), false);
});
