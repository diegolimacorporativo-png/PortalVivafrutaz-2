export const CONTRACT_SCOPE_LINE_CATEGORY = "Linhas Contratuais";
export const CONTRACT_SCOPE_IN_NATURA_HEADER = "Fruta da Estação";
// DC follows the existing TOTAL FRUTAS column and stays inside the template's
// current A:DR worksheet bounds, keeping contract quantity out of fruit totals.
export const CONTRACT_SCOPE_IN_NATURA_COLUMN = 107;

export const CONTRACT_SCOPE_LINE_PRODUCTS = [
  { name: "Fruta da Estação", familyCode: "ESTACAO", classification: "IN_NATURA", workbook: "in-natura" },
  { name: "Pote 100g 1 variedade plástico", familyCode: "VARIEDADE", classification: "PROCESSADOS", workbook: "processed" },
  { name: "Pote 100g 1 variedade biodegradável", familyCode: "VARIEDADE", classification: "PROCESSADOS", workbook: "processed" },
  { name: "Snacks Saudáveis", familyCode: "SNACK", classification: "PROCESSADOS", workbook: "processed" },
  { name: "Pote Mix 100g plástico", familyCode: "MIX", classification: "PROCESSADOS", workbook: "processed" },
  { name: "Pote Mix 100g biodegradável", familyCode: "MIX", classification: "PROCESSADOS", workbook: "processed" },
] as const;

export type ContractScopeLineProductName = typeof CONTRACT_SCOPE_LINE_PRODUCTS[number]["name"];

export function isContractScopeLineProduct(value: { name?: string | null; category?: string | null }): boolean {
  return value.category === CONTRACT_SCOPE_LINE_CATEGORY &&
    CONTRACT_SCOPE_LINE_PRODUCTS.some((line) => line.name === value.name);
}
