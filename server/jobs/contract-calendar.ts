const DAYS = ["Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado"];

export function contractCalendar(dateKey: string) {
  const date = new Date(`${dateKey}T12:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dateKey) {
    throw new Error("Data contratual inválida");
  }
  const weekday = DAYS[date.getUTCDay()];
  const monday = new Date(date);
  monday.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  const thursday = new Date(monday);
  thursday.setUTCDate(monday.getUTCDate() + 3);
  const year = thursday.getUTCFullYear();
  const isoWeek = Math.ceil(((thursday.getTime() - Date.UTC(year, 0, 1, 12)) / 86400000 + 1) / 7);
  const mondayKey = monday.toISOString().slice(0, 10);
  return { weekday, mondayKey, isoWeek, weekKey: `${year}-W${String(isoWeek).padStart(2, "0")}` };
}

export function addContractDays(dateKey: string, days: number): string {
  contractCalendar(dateKey);
  const date = new Date(`${dateKey}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function brazilContractToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function contractDeliveryDate(mondayKey: string, dayOfWeek: string): string | null {
  const index = ["Segunda-feira", "Terça-feira", "Quarta-feira", "Quinta-feira", "Sexta-feira", "Sábado", "Domingo"].indexOf(dayOfWeek);
  return index < 0 ? null : addContractDays(mondayKey, index);
}

export function fixedContractApplies(
  company: { active: boolean; clientType: string | null; contractModel: string | null; contractStartDate: string | null; contractEndDate: string | null },
  date: string,
): boolean {
  contractCalendar(date);
  return company.active && company.clientType === "contratual" && ["fixo", "rotacao4", "rotacao5"].includes(company.contractModel ?? "") &&
    (!company.contractStartDate || company.contractStartDate <= date) &&
    (!company.contractEndDate || company.contractEndDate >= date);
}
