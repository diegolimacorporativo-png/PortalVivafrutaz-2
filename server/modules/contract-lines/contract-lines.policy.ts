import { contractCalendar } from "../../jobs/contract-calendar";

export function requireMonday(value: string): string {
  const calendar = contractCalendar(value);
  if (calendar.mondayKey !== value) throw new Error("Selecione a segunda-feira da semana.");
  return value;
}

export function canManageComposition(role: string, action: "read" | "compose" | "catalog"): boolean {
  if (["MASTER", "ADMIN", "DIRECTOR", "DEVELOPER"].includes(role)) return true;
  if (role === "PRODUCTION_MANAGER") return action !== "catalog";
  if (role === "OPERATIONS_MANAGER" || role === "PURCHASE_MANAGER") return action === "read";
  return false;
}

