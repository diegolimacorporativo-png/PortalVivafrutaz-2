import assert from "node:assert/strict";
import { test } from "node:test";
import { canManageComposition, requireMonday } from "../../server/modules/contract-lines/contract-lines.policy";
import { expandContractLineSource, selectLineComposition, type PublishedLineComposition } from "../../server/modules/contract-lines/line-composition-snapshot";

const weekA = "2026-12-14";
const weekB = "2026-12-21";
function composition(input: Partial<PublishedLineComposition> & Pick<PublishedLineComposition, "id" | "companyId" | "lineId" | "weekStart" | "version">): PublishedLineComposition {
  return { status: "PUBLISHED", publishedAt: null, items: [], ...input };
}
function fruit(productId: number, productName: string, quantity: number, unit = "UN") {
  return { productId, productName, category: "Frutas In Natura", unit,
    productionClassification: "IN_NATURA" as const, isIndustrialized: false, quantity };
}
function source(companyId: number, quantity: number) {
  return { itemId: companyId, orderId: companyId + 100, orderCode: `VF-${companyId}`,
    companyId, companyName: `Empresa ${companyId}`, deliveryDate: "2026-12-15", quantity,
    productionOrigin: "CONTRACT_FIXED" };
}

test("gerente de produção compõe/publica, mas catálogo continua restrito e cliente não tem leitura", () => {
  assert.equal(canManageComposition("PRODUCTION_MANAGER", "compose"), true);
  assert.equal(canManageComposition("PRODUCTION_MANAGER", "read"), true);
  assert.equal(canManageComposition("PRODUCTION_MANAGER", "catalog"), false);
  assert.equal(canManageComposition("COMERCIAL", "compose"), false);
  assert.equal(canManageComposition("CLIENT", "read"), false);
  assert.equal(canManageComposition("DIRECTOR", "catalog"), true);
});

test("programação semanal exige uma segunda-feira real", () => {
  assert.equal(requireMonday("2026-12-14"), "2026-12-14");
  assert.throws(() => requireMonday("2026-12-15"));
  assert.throws(() => requireMonday("2026-02-30"));
});

test("duas empresas usam Estação na mesma semana com frutas diferentes e sem compartilhar composição", () => {
  const entries = [
    composition({ id: 1, companyId: 10, lineId: 5, weekStart: weekA, version: 1, items: [fruit(101, "Pera", 2)] }),
    composition({ id: 2, companyId: 20, lineId: 5, weekStart: weekA, version: 1, items: [fruit(102, "Mexerica", 3)] }),
  ];
  assert.equal(selectLineComposition(10, 5, weekA, null, entries)?.items[0].productName, "Pera");
  assert.equal(selectLineComposition(20, 5, weekA, null, entries)?.items[0].productName, "Mexerica");
  assert.equal(selectLineComposition(30, 5, weekA, null, entries), null);
});

test("Estação, Estação 1 e terceira linha permanecem composições independentes da mesma empresa", () => {
  const entries = [
    composition({ id: 11, companyId: 10, lineId: 1, weekStart: weekA, version: 1, items: [fruit(1, "Pera", 1)] }),
    composition({ id: 12, companyId: 10, lineId: 2, weekStart: weekA, version: 1, items: [fruit(2, "Banana", 2)] }),
    composition({ id: 13, companyId: 10, lineId: 3, weekStart: weekA, version: 1, items: [fruit(3, "Kiwi", 3)] }),
  ];
  assert.deepEqual([1, 2, 3].map(lineId => selectLineComposition(10, lineId, weekA, null, entries)?.id), [11, 12, 13]);
});

test("a mesma linha e empresa podem ter composição diferente em semanas diferentes", () => {
  const entries = [
    composition({ id: 21, companyId: 10, lineId: 5, weekStart: weekA, version: 1, items: [fruit(1, "Maçã", 2)] }),
    composition({ id: 22, companyId: 10, lineId: 5, weekStart: weekB, version: 1, items: [fruit(2, "Uva", 4)] }),
  ];
  assert.equal(selectLineComposition(10, 5, weekA, null, entries)?.items[0].productName, "Maçã");
  assert.equal(selectLineComposition(10, 5, weekB, null, entries)?.items[0].productName, "Uva");
});

test("quantidades por unidade são multiplicadas pela quantidade comercial do pedido", () => {
  const expanded = expandContractLineSource(source(10, 10), {
    id: 30, companyId: 10, lineId: 5, weekStart: weekA, version: 2,
    items: [fruit(1, "Pera", 2), fruit(2, "Maçã", 1), fruit(3, "Uva", 1)],
  });
  assert.deepEqual(expanded.map(item => [item.productName, item.quantity, item.unit]), [
    ["Pera", 20, "UN"], ["Maçã", 10, "UN"], ["Uva", 10, "UN"],
  ]);
  assert.equal(expanded[0].contractCompositionSnapshot?.version, 2);
  assert.equal(expanded[0].contractCompositionSnapshot?.quantityPerUnit, 2);
});

test("consolidação soma frutas iguais entre empresas sem agrupar unidades incompatíveis", () => {
  const companyA = expandContractLineSource(source(10, 10), {
    id: 31, companyId: 10, lineId: 5, weekStart: weekA, version: 1, items: [fruit(1, "Pera", 2, "UN")],
  });
  const companyB = expandContractLineSource(source(20, 20), {
    id: 32, companyId: 20, lineId: 5, weekStart: weekA, version: 1, items: [fruit(1, "Pera", 3, "UN")],
  });
  const kg = expandContractLineSource(source(30, 4), {
    id: 33, companyId: 30, lineId: 5, weekStart: weekA, version: 1, items: [fruit(1, "Pera", 2, "KG")],
  });
  assert.equal(companyA[0].quantity + companyB[0].quantity, 80);
  assert.notEqual(companyA[0].unit, kg[0].unit);
  assert.equal(companyA[0].contractCompositionSnapshot?.companyId, 10);
  assert.equal(companyB[0].contractCompositionSnapshot?.companyId, 20);
});

test("seleção da versão publicada mais recente não altera a versão anteriormente fixada", () => {
  const entries = [
    composition({ id: 41, companyId: 10, lineId: 5, weekStart: weekA, version: 1, items: [fruit(1, "Pera", 2)] }),
    composition({ id: 42, companyId: 10, lineId: 5, weekStart: weekA, version: 2, items: [fruit(2, "Manga", 3)] }),
    composition({ id: 43, companyId: 10, lineId: 5, weekStart: weekA, version: 3, status: "DRAFT", items: [fruit(3, "Kiwi", 4)] }),
  ];
  assert.equal(selectLineComposition(10, 5, weekA, null, entries)?.id, 42);
  assert.equal(selectLineComposition(10, 5, weekA, 41, entries)?.items[0].productName, "Pera");
});

test("composição de outra empresa é rejeitada e linha sem programação permanece pendente", () => {
  assert.throws(() => expandContractLineSource(source(20, 5), {
    id: 51, companyId: 10, lineId: 5, weekStart: weekA, version: 1, items: [fruit(1, "Pera", 1)],
  }), /outra empresa/);
  assert.equal(selectLineComposition(20, 5, weekA, null, [
    composition({ id: 51, companyId: 10, lineId: 5, weekStart: weekA, version: 1, items: [fruit(1, "Pera", 1)] }),
  ]), null);
});

test("quantidades sem unidade compatível não são convertidas nem somadas", () => {
  const output = expandContractLineSource(source(10, 1), {
    id: 61, companyId: 10, lineId: 5, weekStart: weekA, version: 1,
    items: [fruit(1, "Pera", 2, "UN"), fruit(2, "Maçã", 500, "G")],
  });
  assert.deepEqual(output.map(item => item.unit), ["UN", "G"]);
  assert.deepEqual(output.map(item => item.quantity), [2, 500]);
});

