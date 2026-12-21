const DAY_MS = 24 * 60 * 60 * 1000;

function parseMonday(value: string | null | undefined): number | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(timestamp)) return null;
  const date = new Date(timestamp);
  return date.toISOString().slice(0, 10) === value && date.getUTCDay() === 1 ? timestamp : null;
}

/** Returns 1..cycleLength for a Monday-anchored rotation, or null before/without its anchor. */
export function contractCycleWeekNumber(
  cycleStartMonday: string | null | undefined,
  currentMonday: string,
  cycleLength = 4,
): number | null {
  if (!Number.isInteger(cycleLength) || cycleLength < 2 || cycleLength > 5) return null;
  const start = parseMonday(cycleStartMonday);
  const current = parseMonday(currentMonday);
  if (start === null || current === null || current < start) return null;
  const elapsedDays = (current - start) / DAY_MS;
  if (!Number.isInteger(elapsedDays / 7)) return null;
  return (elapsedDays / 7) % cycleLength + 1;
}

export function contractScopeWeekMatches(input: {
  contractModel: string | null | undefined;
  weekNumber: number | null | undefined;
  isoWeek: number;
  currentMonday: string;
  cycleStartMonday: string | null | undefined;
}): boolean {
  if (input.weekNumber == null) return true;
  if (input.contractModel === "rotacao4" || input.contractModel === "rotacao5") {
    const cycleLength = input.contractModel === "rotacao5" ? 5 : 4;
    return contractCycleWeekNumber(input.cycleStartMonday, input.currentMonday, cycleLength) === input.weekNumber;
  }
  return input.weekNumber === 1 ? input.isoWeek % 2 === 1 : input.weekNumber === 2 && input.isoWeek % 2 === 0;
}
