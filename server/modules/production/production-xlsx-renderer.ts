import * as XLSX from "xlsx";
import { ValidationError } from "../../shared/errors/AppError";
import {
  resolveInNaturaHeader,
  resolveHygieneStatus,
  type HeaderCandidate,
  type ProductionExportBatch,
  type ProductionExportItem,
  type ProductionExportSource,
} from "./production-xlsx-mapping";
import { patchXlsxWorksheet, type XlsxCellUpdate } from "./xlsx-ooxml";
import {
  CONTRACT_SCOPE_IN_NATURA_COLUMN,
  CONTRACT_SCOPE_IN_NATURA_HEADER,
  CONTRACT_SCOPE_LINE_CATEGORY,
} from "../contract-lines/contract-production-lines";

const IN_NATURA_FIRST_DATA_ROW = 12;
const IN_NATURA_LAST_DATA_ROW = 219;

function dateLabel(value: string): string {
  const date = new Date(`${value}T12:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new ValidationError("A data salva no lote é inválida e não pode ser exportada.");
  }
  const weekdays = ["DOMINGO", "SEGUNDA-FEIRA", "TERÇA-FEIRA", "QUARTA-FEIRA", "QUINTA-FEIRA", "SEXTA-FEIRA", "SÁBADO"];
  return `DATA: ${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)} - ${weekdays[date.getUTCDay()]}`;
}

function excelColumn(columnNumber: number): string {
  return XLSX.utils.encode_col(columnNumber - 1);
}

function normalize(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR")
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

function isIndustrializedExportItem(
  item: ProductionExportItem,
  source: ProductionExportSource,
  mappedToIndustrializedHeader: boolean,
): boolean {
  if (source.isIndustrialized === true || mappedToIndustrializedHeader) return true;

  const category = normalize(item.category ?? "");
  const name = normalize(item.productName);
  // Catalog entries in these approved operational groups (industrialized
  // goods and beverages such as soda/juice) belong in the existing generic
  // "Produtos Industrializados" area of the In Natura workbook. Keep the
  // match limited to explicit category/name markers; never invent a column.
  return /\bindustrializad[oa]s?\b/.test(category) || /\bbebidas\b/.test(category) ||
    /^(?:coca cola|suco|barrinha|barrinhas)(?: |$)/.test(name);
}

function collectSources(batch: ProductionExportBatch, classification: ProductionExportItem["productionClassification"]): Array<{
  item: ProductionExportItem;
  source: ProductionExportSource;
}> {
  return batch.items.filter((item) => item.productionClassification === classification)
    .flatMap((item) => item.orderBreakdown.map((source) => ({ item, source })));
}

/** Renders into the official sanitized template and changes only selected cell XML values. */
export function renderInNaturaWorkbook(template: Buffer, batch: ProductionExportBatch): Buffer {
  const workbook = XLSX.read(template, { type: "buffer", cellStyles: true, cellFormula: true });
  const sheetName = workbook.SheetNames[0];
  const sheet = sheetName ? workbook.Sheets[sheetName] : undefined;
  if (!sheet) throw new ValidationError("O modelo In Natura não contém a aba operacional esperada.");

  const candidates: HeaderCandidate[] = [];
  for (let column = 0; column < 126; column++) {
    const cell = sheet[XLSX.utils.encode_cell({ r: 7, c: column })];
    if (typeof cell?.v === "string" && cell.v.trim()) {
      const fillColor = (cell as XLSX.CellObject & { s?: { fgColor?: { rgb?: string } } }).s?.fgColor?.rgb;
      candidates.push({
        column: column + 1,
        header: cell.v.trim(),
        hygieneStatus: resolveHygieneStatus(cell.v, fillColor) ?? undefined,
      });
    }
  }
  if (!candidates.some((candidate) => normalize(candidate.header) === normalize(CONTRACT_SCOPE_IN_NATURA_HEADER))) {
    candidates.push({ column: CONTRACT_SCOPE_IN_NATURA_COLUMN, header: CONTRACT_SCOPE_IN_NATURA_HEADER });
  }
  if (!candidates.length) throw new ValidationError("O modelo In Natura está sem cabeçalhos de produtos.");

  const companies = new Map<number, {
    display: string;
    routes: Set<string>;
    productQuantities: Map<number, { quantity: number; subCategoryId: number | null; productId: number }>;
    industrializedProducts: Map<string, { productName: string; unit: string; quantity: number }>;
  }>();
  const unresolved: Array<Record<string, unknown>> = [];
  // A template column is the approved operational identity. Different catalog
  // IDs may intentionally map to the same official item (for example Pêssego
  // and Pêssego Nacional); only incompatible units make a shared column unsafe.
  const columnOwners = new Map<number, string>();
  const industrializedHeaders = candidates.filter((candidate) =>
    normalize(candidate.header).startsWith("produtos industrializados"),
  );
  for (const { item, source } of collectSources(batch, "IN_NATURA")) {
    if (source.excludedFromExport) continue;
    const industrializedHeader = industrializedHeaders.length === 1 ? industrializedHeaders[0] : null;
    const mappedToIndustrializedHeader = Boolean(industrializedHeader && source.manualExportHeader?.trim() === industrializedHeader.header.trim());
    const isIndustrialized = isIndustrializedExportItem(item, source, mappedToIndustrializedHeader);
    if (isIndustrialized) {
      if (!industrializedHeader) {
        unresolved.push({ batchItemId: item.batchItemId, itemId: source.itemId, orderId: source.orderId, companyId: source.companyId, companyName: source.companyName, productId: item.productId, productName: item.productName, reason: industrializedHeaders.length ? "CABECALHO_INDUSTRIALIZADOS_AMBIGUO" : "COLUNA_INDUSTRIALIZADOS_AUSENTE" });
        continue;
      }
      const destination = companies.get(source.companyId) ?? {
        display: source.companyName,
        routes: new Set<string>(),
        productQuantities: new Map(),
        industrializedProducts: new Map(),
      };
      if (source.routeName?.trim() && source.routeName !== "Sem Rota") destination.routes.add(source.routeName.trim());
      const key = `${item.productId}:${item.unit}`;
      const previous = destination.industrializedProducts.get(key);
      destination.industrializedProducts.set(key, {
        productName: item.productName,
        unit: item.unit,
        quantity: (previous?.quantity ?? 0) + Number(source.quantity),
      });
      companies.set(source.companyId, destination);
      continue;
    }
    const contractStationHeader = source.contractLineName === CONTRACT_SCOPE_IN_NATURA_HEADER
      ? source.contractLineName : null;
    const exportHeader = contractStationHeader ?? source.manualExportHeader;
    const manualMatches = exportHeader
      ? candidates.filter((candidate) => normalize(candidate.header) === normalize(exportHeader))
      : [];
    const columnMatch = source.manualExportColumn
      ? candidates.find((candidate) => candidate.column === source.manualExportColumn) : undefined;
    const resolved = source.manualExportColumn
      ? (columnMatch ? { column: columnMatch.column, status: "matched" as const } : { status: "unmatched" as const })
      : exportHeader
      ? (manualMatches.length === 1 ? { column: manualMatches[0].column, status: "matched" as const } : { status: manualMatches.length ? "ambiguous" as const : "unmatched" as const })
      : resolveInNaturaHeader(item.productName, source.subCategoryName, candidates, item.category);
    if (resolved.status !== "matched") {
      unresolved.push({ batchItemId: item.batchItemId, itemId: source.itemId, sourceKey: source.itemId != null ? `item:${source.itemId}` : source.requestId ? `manual:${source.requestId}` : null, sourceType: source.sourceType, orderId: source.orderId, companyId: source.companyId, companyName: source.companyName, productId: item.productId, productName: item.productName, subCategoryId: source.subCategoryId ?? null, subCategoryName: source.subCategoryName ?? null, reason: resolved.status === "ambiguous" ? "CABECALHO_EXCEL_AMBIGUO" : "PRODUTO_SEM_COLUNA_EXATA_NO_MODELO" });
      continue;
    }
    const identity = normalize(item.unit);
    const columnOwner = columnOwners.get(resolved.column);
    if (columnOwner && columnOwner !== identity) {
      unresolved.push({ batchItemId: item.batchItemId, itemId: source.itemId, orderId: source.orderId, companyId: source.companyId, companyName: source.companyName, productId: item.productId, productName: item.productName, reason: "COLISAO_GLOBAL_DE_IDENTIDADE_NA_COLUNA_EXCEL" });
      continue;
    }
    columnOwners.set(resolved.column, identity);
    const destination = companies.get(source.companyId) ?? { display: source.companyName, routes: new Set<string>(), productQuantities: new Map(), industrializedProducts: new Map() };
    if (source.routeName?.trim() && source.routeName !== "Sem Rota") destination.routes.add(source.routeName.trim());
    const previous = destination.productQuantities.get(resolved.column);
    destination.productQuantities.set(resolved.column, {
      quantity: (previous?.quantity ?? 0) + Number(source.quantity),
      productId: item.productId,
      subCategoryId: source.subCategoryId ?? null,
    });
    companies.set(source.companyId, destination);
  }
  if (unresolved.length) {
    const explain = (reason: unknown) => {
      switch (reason) {
        case "PRODUTO_SEM_COLUNA_EXATA_NO_MODELO": return "sem coluna correspondente no modelo oficial";
        case "CABECALHO_EXCEL_AMBIGUO": return "mais de uma coluna possível no modelo oficial";
        case "COLISAO_GLOBAL_DE_IDENTIDADE_NA_COLUNA_EXCEL": return "colisão de produtos na mesma coluna oficial";
        case "COLISAO_DE_PRODUTO_OU_EMBALAGEM_NA_MESMA_COLUNA": return "produto/embalagem incompatível na coluna oficial";
        default: return String(reason).toLocaleLowerCase("pt-BR");
      }
    };
    const examples = unresolved.slice(0, 3).map((entry) => {
      const subject = entry.sourceType === "MANUAL_PRODUCTION"
        ? `registro manual da empresa ${entry.companyName ?? "não identificada"}`
        : entry.productName ? `produto “${entry.productName}”, pedido ${entry.orderId ?? "não identificado"}` : `pedido ${entry.orderId ?? "não identificado"}`;
      return `${subject}: ${explain(entry.reason)}`;
    }).join("; ");
    throw new ValidationError(
      `A exportação In Natura foi bloqueada: ${examples}${unresolved.length > 3 ? `; e mais ${unresolved.length - 3} pendência(s)` : ""}.`,
      { unresolved },
    );
  }
  if (!companies.size) throw new ValidationError("O lote não possui itens In Natura com origem para exportar.");
  const companyRows = [...companies.entries()];
  if (companyRows.length > IN_NATURA_LAST_DATA_ROW - IN_NATURA_FIRST_DATA_ROW + 1) {
    throw new ValidationError(`O modelo In Natura comporta ${IN_NATURA_LAST_DATA_ROW - IN_NATURA_FIRST_DATA_ROW + 1} linhas de empresa; o lote possui ${companyRows.length}.`);
  }

  const updates: Map<string, XlsxCellUpdate> = new Map([
    ["CH3", { value: dateLabel(batch.productionDate) }],
    [`${excelColumn(CONTRACT_SCOPE_IN_NATURA_COLUMN)}7`, { value: CONTRACT_SCOPE_LINE_CATEGORY }],
    [`${excelColumn(CONTRACT_SCOPE_IN_NATURA_COLUMN)}8`, { value: CONTRACT_SCOPE_IN_NATURA_HEADER }],
  ]);
  companyRows.forEach(([, company], index) => {
    const row = IN_NATURA_FIRST_DATA_ROW + index;
    updates.set(`B${row}`, { value: company.display });
    updates.set(`C${row}`, { value: [...company.routes].sort().join(" / ") });
    for (const [column, value] of company.productQuantities) updates.set(`${excelColumn(column)}${row}`, { value: value.quantity });
    if (company.industrializedProducts.size) {
      const industrializedColumn = industrializedHeaders[0].column;
      const details = [...company.industrializedProducts.values()]
        .sort((a, b) => a.productName.localeCompare(b.productName, "pt-BR"))
        .map(({ productName, unit, quantity }) => `${productName} — ${quantity.toLocaleString("pt-BR", { maximumFractionDigits: 3 })} ${unit}`)
        .join("; ");
      updates.set(`${excelColumn(industrializedColumn)}${row}`, { value: details });
    }
  });
  return patchXlsxWorksheet(template, "xl/worksheets/sheet1.xml", updates);
}
