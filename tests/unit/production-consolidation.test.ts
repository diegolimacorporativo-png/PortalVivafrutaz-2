import assert from "node:assert/strict";
import test from "node:test";
import { runWithTenant } from "../../server/core/tenant/context";
import { assertProductionGlobalAccess } from "../../server/modules/production/production-authorization";
import { consolidateProduction } from "../../server/modules/production/production-consolidation";
import type { ProductionConsolidationSource } from "../../server/modules/production/production-consolidation";

const date = "2026-11-05";
function source(overrides: Partial<ProductionConsolidationSource> = {}): ProductionConsolidationSource {
  return {
    itemId: 1,
    orderId: 100,
    orderCode: "VF-100",
    companyId: 10,
    companyName: "Empresa A",
    deliveryDate: date,
    productId: 7,
    productName: "Maçã Gala",
    category: "Frutas",
    unit: "UN",
    productionClassification: "IN_NATURA",
    sourceDescriptionSnapshot: "Maçã Nacional Gala",
    quantity: 100,
    workflowStatus: "APPROVED",
    productionOrigin: "FREE",
    specialRequestApprovedAndMaterialized: false,
    contractOccurrenceValid: false,
    ...overrides,
  };
}

test("consolida várias empresas por identidade oficial e mantém cada item rastreável", () => {
  const result = consolidateProduction(date, [
    source({ itemId: 11, orderId: 100, companyId: 10, companyName: "Empresa A", quantity: 100 }),
    source({ itemId: 22, orderId: 200, companyId: 20, companyName: "Empresa B", quantity: 150, sourceDescriptionSnapshot: "Gala" }),
    source({ itemId: 33, orderId: 300, companyId: 30, companyName: "Empresa C", quantity: 50, sourceDescriptionSnapshot: "Maçã Gala 170g" }),
  ], []);
  assert.equal(result.products.length, 1);
  assert.equal(result.products[0].totalQuantity, 300);
  assert.deepEqual(result.products[0].sources.map((item) => item.itemId), [11, 22, 33]);
  assert.deepEqual(result.products[0].sources.map((item) => item.quantity), [100, 150, 50]);
  assert.deepEqual(result.products[0].sources.map((item) => item.companyId), [10, 20, 30]);
  assert.deepEqual(result.products[0].sources.map((item) => item.orderId), [100, 200, 300]);
});

test("descrições alternativas com o mesmo productId consolidam; productIds distintos não se misturam", () => {
  const result = consolidateProduction(date, [
    source({ itemId: 1, productId: 7, sourceDescriptionSnapshot: "Maçã Gala" }),
    source({ itemId: 2, productId: 7, sourceDescriptionSnapshot: "Maçã Nacional Gala", quantity: 2 }),
    source({ itemId: 3, productId: 8, productName: "Maçã Gala Orgânica", sourceDescriptionSnapshot: "Maçã Gala", quantity: 3 }),
  ], []);
  assert.equal(result.products.length, 2);
  assert.equal(result.products.find((product) => product.productId === 7)?.totalQuantity, 102);
  assert.equal(result.products.find((product) => product.productId === 8)?.totalQuantity, 3);
});

test("preserva a classificação de industrializado na origem persistida do lote", () => {
  const result = consolidateProduction(date, [source({ isIndustrialized: true })], []);
  assert.equal(result.products.length, 1);
  assert.equal(result.products[0].sources[0].isIndustrialized, true);
});

test("expands a company-specific published contract line into real production fruits", () => {
  const result = consolidateProduction(date, [source({
    productionOrigin: "CONTRACT_FIXED", contractOccurrenceValid: true,
    companyId: 10, companyName: "Empresa A", quantity: 10, contractLineId: 4,
    contractLineSnapshot: { id: 9, companyId: 10, lineId: 4, weekStart: "2026-11-02", version: 1,
      items: [{ productId: 10, productName: "Pera", category: "Frutas In Natura", unit: "UN",
        productionClassification: "IN_NATURA", isIndustrialized: false, quantity: 2 }] },
  }), source({
    itemId: 2, orderId: 101, productionOrigin: "CONTRACT_FIXED", contractOccurrenceValid: true,
    companyId: 20, companyName: "Empresa B", quantity: 8, contractLineId: 4,
    contractLineSnapshot: { id: 10, companyId: 20, lineId: 4, weekStart: "2026-11-02", version: 1,
      items: [{ productId: 11, productName: "Mexerica", category: "Frutas In Natura", unit: "UN",
        productionClassification: "IN_NATURA", isIndustrialized: false, quantity: 3 }] },
  }), source({
    itemId: 3, orderId: 102, productionOrigin: "CONTRACT_FIXED", contractOccurrenceValid: true,
    companyId: 30, companyName: "Empresa C", quantity: 5, contractLineId: 4,
    contractLineSnapshot: { id: 11, companyId: 30, lineId: 4, weekStart: "2026-11-02", version: 2,
      items: [{ productId: 10, productName: "Pera", category: "Frutas In Natura", unit: "UN",
        productionClassification: "IN_NATURA", isIndustrialized: false, quantity: 1 }] },
  })], []);
  assert.equal(result.products.length, 2);
  assert.equal(result.products.find(product => product.productName === "Pera")?.totalQuantity, 25);
  assert.equal(result.products.find(product => product.productName === "Mexerica")?.totalQuantity, 24);
  assert.equal(result.products.find(product => product.productName === "Pera")?.sources[0].contractCompositionSnapshot?.companyId, 10);
  assert.equal(result.pending.unidentifiedItems.length, 0);
});

test("unknown contract line without a published composition stays blocked", () => {
  const result = consolidateProduction(date, [source({
    productionOrigin: "CONTRACT_FIXED", contractOccurrenceValid: true, contractLineId: 4,
    contractLineSnapshot: null,
  })], []);
  assert.equal(result.products.length, 0);
  assert.equal(result.pending.unidentifiedItems[0].reason, "LINHA_CONTRATUAL_NAO_RECONHECIDA");
});

test("keeps the chosen catalog product while retaining its contract spreadsheet line", () => {
  const result = consolidateProduction(date, [source({
    productionOrigin: "CONTRACT_FIXED", contractOccurrenceValid: true,
    contractLineId: 22, contractLineName: "Pote Mix 100g plástico", contractLineFamilyCode: "MIX",
    quantity: 8, unit: "pote", category: "Frutas Processadas - (embalagem plástica)",
  })], []);
  assert.equal(result.pending.unidentifiedItems.length, 0);
  assert.equal(result.products.length, 1);
  assert.equal(result.products[0].productName, "Maçã Gala");
  assert.equal(result.products[0].category, "Frutas Processadas - (embalagem plástica)");
  assert.equal(result.products[0].productionClassification, "PROCESSADOS");
  assert.equal(result.products[0].totalQuantity, 8);
  assert.equal(result.products[0].sources[0].contractLineName, "Pote Mix 100g plástico");
});

test("exports explicit single-variety and mix packaging lines separately", () => {
  const names = ["Pote 100g 1 variedade plástico", "Pote 100g 1 variedade biodegradável", "Pote Mix 100g biodegradável"] as const;
  const result = consolidateProduction(date, names.map((contractLineName, index) => source({
    itemId: index + 1, orderId: 200 + index, productionOrigin: "CONTRACT_FIXED", contractOccurrenceValid: true,
    contractLineId: 20 + index, contractLineName,
    contractLineFamilyCode: contractLineName.startsWith("Pote Mix") ? "MIX" : "VARIEDADE",
    quantity: index + 1, unit: "pote",
  })), []);
  assert.equal(result.pending.unidentifiedItems.length, 0);
  assert.deepEqual(result.products.map((product) => product.productName), ["Maçã Gala", "Maçã Gala", "Maçã Gala"]);
  assert.deepEqual(result.products.map((product) => product.sources[0].contractLineName).sort(), [...names].sort());
  assert.deepEqual(result.products.map((product) => product.totalQuantity).sort(), [1, 2, 3]);
});

test("keeps Fruta da Estação in the In Natura production classification", () => {
  const result = consolidateProduction(date, [source({
    productionOrigin: "CONTRACT_FIXED", contractOccurrenceValid: true,
    contractLineId: 1, contractLineName: "Fruta da Estação", contractLineFamilyCode: "ESTACAO",
    quantity: 12,
  })], []);
  assert.equal(result.products[0].productName, "Maçã Gala");
  assert.equal(result.products[0].productionClassification, "IN_NATURA");
  assert.equal(result.products[0].sources[0].contractLineName, "Fruta da Estação");
});

test("mantém embalagens Bio e P07 separadas no mesmo produto e preserva o endereço no snapshot de origem", () => {
  const result = consolidateProduction(date, [
    source({ itemId: 1, subCategoryId: 11, subCategoryName: "Pote biodegradável 100g", deliveryAddressId: 71, deliveryAddress: {
      id: 71, companyId: 10, label: "Unidade Centro", logradouro: "Rua A", numero: "10", complemento: null,
      bairro: "Centro", cidade: "São Paulo", estado: "SP", cep: "01000-000",
    } }),
    source({ itemId: 2, subCategoryId: 12, subCategoryName: "P07 plástico 100g", deliveryAddressId: 72, deliveryAddress: {
      id: 72, companyId: 10, label: "Unidade Norte", logradouro: "Rua B", numero: "20", complemento: null,
      bairro: "Norte", cidade: "São Paulo", estado: "SP", cep: "02000-000",
    } }),
  ], []);

  assert.equal(result.products.length, 2);
  assert.deepEqual(result.products.map((product) => product.totalQuantity), [100, 100]);
  assert.deepEqual(result.products.map((product) => product.sources[0].subCategoryName), ["Pote biodegradável 100g", "P07 plástico 100g"]);
  assert.deepEqual(result.products.map((product) => product.sources[0].deliveryAddressId), [71, 72]);
});

test("consolida a mesma subcategoria entre empresas mesmo com IDs locais diferentes", () => {
  const result = consolidateProduction(date, [
    source({ itemId: 1, companyId: 10, subCategoryId: 101, subCategoryName: "Pote Bio 100g", quantity: 2 }),
    source({ itemId: 2, companyId: 20, subCategoryId: 902, subCategoryName: "Pote biodegradavel 100g", quantity: 3 }),
  ], []);
  assert.equal(result.products.length, 1);
  assert.equal(result.products[0].totalQuantity, 5);
  assert.equal(result.products[0].subCategoryId, null);
  assert.equal(result.products[0].sources.length, 2);
});

test("não converte unidades nem mistura datas diferentes", () => {
  const result = consolidateProduction(date, [
    source({ itemId: 1, unit: "UN", quantity: 4 }),
    source({ itemId: 2, unit: "KG", quantity: 5 }),
    source({ itemId: 3, deliveryDate: "2026-11-06", quantity: 9 }),
  ], []);
  assert.equal(result.products.length, 2);
  assert.deepEqual(result.products.map((product) => product.unit).sort(), ["KG", "UN"]);
  assert.equal(result.products.reduce((sum, product) => sum + product.totalQuantity, 0), 9);
  assert.equal(result.pending.ineligibleOrders[0].reason, "DATA_DIVERGENTE_DA_PRODUCAO_SOLICITADA");
});

test("aplica elegibilidade das três origens e exclui origem sem comprovação", () => {
  const result = consolidateProduction(date, [
    source({ itemId: 1, quantity: 1, productionOrigin: "FREE", workflowStatus: "APPROVED" }),
    source({ itemId: 2, orderId: 102, quantity: 2, productionOrigin: "FREE", workflowStatus: "PENDING_APPROVAL" }),
    source({ itemId: 3, orderId: 103, quantity: 3, productionOrigin: "CONTRACT_FIXED", workflowStatus: "PENDING_APPROVAL", contractOccurrenceValid: true }),
    source({ itemId: 4, orderId: 104, quantity: 4, productionOrigin: "CONTRACT_FIXED", workflowStatus: "PENDING_APPROVAL", contractOccurrenceValid: false }),
    source({ itemId: 5, orderId: 105, quantity: 5, productionOrigin: "SPECIAL", workflowStatus: "APPROVED", specialRequestApprovedAndMaterialized: true }),
    source({ itemId: 6, orderId: 106, quantity: 6, productionOrigin: "SPECIAL", workflowStatus: "PENDING_APPROVAL", specialRequestApprovedAndMaterialized: false }),
    source({ itemId: 7, orderId: 107, quantity: 7, productionOrigin: null, workflowStatus: "APPROVED" }),
  ], []);
  assert.equal(result.products[0].totalQuantity, 9);
  assert.deepEqual(result.products[0].sources.map((item) => item.origin).sort(), ["CONTRACT_FIXED", "FREE", "SPECIAL"]);
  assert.equal(result.pending.ineligibleOrders.length, 4);
  assert.equal(result.pending.inconsistentOrigins.length, 2);
});

test("ocorrências contratuais ausentes e produto desconhecido não viram quantidade produtiva; demais categorias recebem In Natura", () => {
  const result = consolidateProduction(date, [
    source({ itemId: 1, productId: null, productName: null, quantity: 8 }),
    source({ itemId: 2, productId: 9, productName: "Kiwi", productionClassification: null, quantity: 12 }),
  ], [], [{
    companyId: 10, companyName: "Empresa A", contractId: 5, contractScopeId: 70,
    productId: 3, productName: "Uva", quantity: 30, deliveryDate: date,
    reason: "OCORRENCIA_CONTRATUAL_SEM_PEDIDO_MATERIALIZADO",
  }]);
  assert.equal(result.products.length, 1);
  assert.equal(result.products[0].productionClassification, "IN_NATURA");
  assert.equal(result.products[0].totalQuantity, 12);
  assert.equal(result.pending.unidentifiedItems.length, 1);
  assert.equal(result.pending.unclassifiedItems.length, 0);
  assert.equal(result.pending.missingContractOccurrences.length, 1);
});

test("classifica automaticamente categorias processadas e aplica In Natura às demais", () => {
  const result = consolidateProduction(date, [
    source({ itemId: 1, category: "FRUTAS PROCESSADAS - (EMBALAGEM PLÁSTICA)", productionClassification: null }),
    source({ itemId: 2, productId: 8, productName: "Pêssego", category: "Frutas In Natura", productionClassification: null }),
    source({ itemId: 3, productId: 9, productName: "Produto legado", category: "Categoria", productionClassification: null }),
  ], []);
  assert.equal(result.products.find((item) => item.productId === 7)?.productionClassification, "PROCESSADOS");
  assert.equal(result.products.find((item) => item.productId === 8)?.productionClassification, "IN_NATURA");
  assert.equal(result.products.find((item) => item.productId === 9)?.productionClassification, "IN_NATURA");
  assert.equal(result.pending.unclassifiedItems.length, 0);
});

test("acesso global é validado pelo principal interno, não pela empresa selecionada", () => {
  const internal = { principal: { kind: "admin" as const, empresaId: 10, userId: 1, role: "OPERATIONS_MANAGER" }, empresaId: 10 };
  assert.doesNotThrow(() => runWithTenant(internal, () => assertProductionGlobalAccess()));
  assert.throws(() => runWithTenant({ ...internal, principal: { ...internal.principal, role: "CLIENT" } }, () => assertProductionGlobalAccess()), /não autorizado/);
  assert.throws(() => runWithTenant({ principal: { kind: "company" as const, empresaId: 10 }, empresaId: 10 }, () => assertProductionGlobalAccess()), /não autorizado/);
});
