import assert from "node:assert/strict";
import test from "node:test";
import { addContractDays, brazilContractToday, contractCalendar, contractDeliveryDate, fixedContractApplies } from "../../server/jobs/contract-calendar";

test("terça e quinta do contrato correspondem às datas da mesma semana", () => {
  const calendar = contractCalendar("2026-12-22");
  assert.equal(calendar.weekday, "Terça-feira");
  assert.equal(contractDeliveryDate(calendar.mondayKey, "Terça-feira"), "2026-12-22");
  assert.equal(contractDeliveryDate(calendar.mondayKey, "Quinta-feira"), "2026-12-24");
  assert.equal(contractCalendar("2026-12-24").weekKey, calendar.weekKey);
});

test("virada do ano usa o ano ISO e mantém a semana alternada", () => {
  const calendar = contractCalendar("2027-01-01");
  assert.equal(calendar.mondayKey, "2026-12-28");
  assert.equal(calendar.weekKey, "2026-W53");
  assert.equal(contractCalendar("2027-01-04").weekKey, "2027-W01");
  assert.equal(addContractDays("2026-12-31", 1), "2027-01-01");
});

test("data brasileira e datas inválidas são tratadas explicitamente", () => {
  assert.equal(brazilContractToday(new Date("2026-12-22T01:00:00Z")), "2026-12-21");
  assert.throws(() => contractCalendar("2026-02-30"));
  assert.equal(contractDeliveryDate("2026-12-21", "Dia inválido"), null);
});

test("contrato fixo do cadastro da empresa respeita vigência inclusiva e situação", () => {
  const company = { active: true, clientType: "contratual", contractModel: "fixo", contractStartDate: "2026-12-22", contractEndDate: "2026-12-31" };
  assert.equal(fixedContractApplies(company, "2026-12-22"), true);
  assert.equal(fixedContractApplies(company, "2026-12-31"), true);
  assert.equal(fixedContractApplies(company, "2026-12-21"), false);
  assert.equal(fixedContractApplies(company, "2027-01-01"), false);
  assert.equal(fixedContractApplies({ ...company, active: false }, "2026-12-22"), false);
  assert.equal(fixedContractApplies({ ...company, contractModel: "variavel" }, "2026-12-22"), false);
});

test("rotating contractual scope models use the same active-date eligibility", () => {
  const company = { active: true, clientType: "contratual", contractModel: "rotacao5", contractStartDate: null, contractEndDate: null };
  assert.equal(fixedContractApplies(company, "2026-12-22"), true);
  assert.equal(fixedContractApplies({ ...company, contractModel: "rotacao4" }, "2026-12-22"), true);
  assert.equal(fixedContractApplies({ ...company, contractModel: "alternado" }, "2026-12-22"), false);
});
