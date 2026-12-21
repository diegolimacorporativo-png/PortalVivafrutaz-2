import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CONTRACT_SCOPE_LINE_CATEGORY,
  CONTRACT_SCOPE_LINE_PRODUCTS,
  isContractScopeLineProduct,
} from "../../server/modules/contract-lines/contract-production-lines";

test("the six contractual production lines are explicit and carry no recipe labels", () => {
  assert.deepEqual(CONTRACT_SCOPE_LINE_PRODUCTS.map((line) => line.name), [
    "Fruta da Estação",
    "Pote 100g 1 variedade plástico",
    "Pote 100g 1 variedade biodegradável",
    "Snacks Saudáveis",
    "Pote Mix 100g plástico",
    "Pote Mix 100g biodegradável",
  ]);
  assert.equal(CONTRACT_SCOPE_LINE_PRODUCTS[0].classification, "IN_NATURA");
  assert.deepEqual(CONTRACT_SCOPE_LINE_PRODUCTS.slice(1).map((line) => line.classification), [
    "PROCESSADOS", "PROCESSADOS", "PROCESSADOS", "PROCESSADOS", "PROCESSADOS",
  ]);
  assert.deepEqual(CONTRACT_SCOPE_LINE_PRODUCTS.map((line) => line.familyCode), [
    "ESTACAO", "VARIEDADE", "VARIEDADE", "SNACK", "MIX", "MIX",
  ]);
  assert.equal(isContractScopeLineProduct({ category: CONTRACT_SCOPE_LINE_CATEGORY, name: "Fruta da Estação" }), true);
  assert.equal(isContractScopeLineProduct({ category: CONTRACT_SCOPE_LINE_CATEGORY, name: "Banana" }), false);
});
