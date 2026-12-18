export interface PublishedLineComposition {
  id: number;
  companyId: number;
  lineId: number;
  weekStart: string;
  version: number;
  status: string;
  publishedAt: Date | string | null;
  items: Array<{ productId: number; productName: string; category: string; unit: string; productionClassification: "IN_NATURA" | "PROCESSADOS"; isIndustrialized: boolean; quantity: string | number }>;
}

export function selectLineComposition(
  companyId: number,
  lineId: number | null | undefined,
  weekStart: string,
  pinnedCompositionId: number | null | undefined,
  compositions: PublishedLineComposition[],
) {
  if (lineId == null) return null;
  const eligible = compositions.filter(entry => entry.companyId === companyId && entry.lineId === lineId &&
    entry.weekStart === weekStart && entry.status === "PUBLISHED")
    .sort((a, b) => b.version - a.version);
  const selected = pinnedCompositionId != null
    ? eligible.find(entry => entry.id === pinnedCompositionId)
    : eligible[0];
  if (!selected) return null;
  return {
    id: selected.id, companyId, lineId, weekStart: selected.weekStart, version: selected.version,
    publishedAt: selected.publishedAt,
    items: selected.items.map(item => ({ ...item, quantity: Number(item.quantity) })),
  };
}

export interface ContractLineSource {
  itemId: number;
  orderId: number;
  orderCode: string | null;
  companyId: number;
  companyName: string;
  deliveryDate: string | Date;
  quantity: number;
  productionOrigin: string;
  routeId?: number | null;
  routeName?: string;
  deliveryAddressId?: number | null;
  deliveryAddress?: unknown;
}

export interface ComposedProduct {
  productId: number;
  productName: string;
  category: string;
  unit: string;
  productionClassification: "IN_NATURA" | "PROCESSADOS";
  isIndustrialized: boolean;
  quantity: number;
}

/** Expands commercial units into real production products using the published per-unit recipe. */
export function expandContractLineSource(source: ContractLineSource, composition: {
  id: number; companyId: number; lineId: number; weekStart: string; version: number;
  items: ComposedProduct[];
}) {
  if (composition.companyId !== source.companyId) throw new Error("Composição de outra empresa.");
  if (!Number.isFinite(source.quantity) || source.quantity <= 0) throw new Error("Quantidade comercial inválida.");
  return composition.items.map(item => {
    const totalQuantity = source.quantity * item.quantity;
    if (!Number.isFinite(item.quantity) || item.quantity <= 0 || !Number.isFinite(totalQuantity)) {
      throw new Error("Quantidade da composição inválida.");
    }
    return {
      ...source,
      productId: item.productId,
      productName: item.productName,
      category: item.category,
      unit: item.unit,
      productionClassification: item.productionClassification,
      isIndustrialized: item.isIndustrialized,
      quantity: totalQuantity,
      contractCompositionSnapshot: {
        compositionId: composition.id,
        companyId: composition.companyId,
        lineId: composition.lineId,
        weekStart: composition.weekStart,
        version: composition.version,
        commercialQuantity: source.quantity,
        quantityPerUnit: item.quantity,
      },
    };
  });
}
