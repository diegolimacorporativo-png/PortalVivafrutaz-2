import assert from "node:assert/strict";
import { test } from "node:test";
import { contractCycleWeekNumber, contractScopeWeekMatches } from "../../server/jobs/contract-cycle.policy";

test("four-week contract cycles repeat from each company's Monday anchor", () => {
  const start = "2027-01-04";
  assert.equal(contractCycleWeekNumber(start, "2027-01-04"), 1);
  assert.equal(contractCycleWeekNumber(start, "2027-01-11"), 2);
  assert.equal(contractCycleWeekNumber(start, "2027-01-18"), 3);
  assert.equal(contractCycleWeekNumber(start, "2027-01-25"), 4);
  assert.equal(contractCycleWeekNumber(start, "2027-02-01"), 1);
});

test("five-week spreadsheet cycles repeat after the partial fifth workweek", () => {
  const start = "2027-01-04";
  assert.equal(contractCycleWeekNumber(start, "2027-01-25", 5), 4);
  assert.equal(contractCycleWeekNumber(start, "2027-02-01", 5), 5);
  assert.equal(contractCycleWeekNumber(start, "2027-02-08", 5), 1);
});

test("a cycle does not run without a valid per-company Monday anchor", () => {
  assert.equal(contractCycleWeekNumber(null, "2027-01-04"), null);
  assert.equal(contractCycleWeekNumber("2027-01-05", "2027-01-11"), null);
  assert.equal(contractCycleWeekNumber("2027-01-12", "2027-01-11"), null);
  assert.equal(contractCycleWeekNumber("2027-01-04", "2027-01-12"), null);
});

test("rotacao4 selects only its current cycle week while legacy alternation stays ISO-parity based", () => {
  const common = { contractModel: "rotacao4", isoWeek: 27, currentMonday: "2027-01-18", cycleStartMonday: "2027-01-04" };
  assert.equal(contractScopeWeekMatches({ ...common, weekNumber: 3 }), true);
  assert.equal(contractScopeWeekMatches({ ...common, weekNumber: 2 }), false);
  assert.equal(contractScopeWeekMatches({ ...common, weekNumber: null }), true);
  assert.equal(contractScopeWeekMatches({ ...common, cycleStartMonday: null, weekNumber: 3 }), false);
  assert.equal(contractScopeWeekMatches({ ...common, contractModel: "alternado", isoWeek: 27, weekNumber: 1 }), true);
  assert.equal(contractScopeWeekMatches({ ...common, contractModel: "alternado", isoWeek: 27, weekNumber: 2 }), false);
});

test("rotacao5 selects the fifth week using its company-specific anchor", () => {
  const input = { contractModel: "rotacao5", weekNumber: 5, isoWeek: 1, currentMonday: "2027-02-01", cycleStartMonday: "2027-01-04" };
  assert.equal(contractScopeWeekMatches(input), true);
  assert.equal(contractScopeWeekMatches({ ...input, weekNumber: 1 }), false);
});
