-- Explicit anchor date for contractual four-week rotations.
-- Existing contract scopes and company dates are left untouched.
ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS contract_cycle_start_date date;
