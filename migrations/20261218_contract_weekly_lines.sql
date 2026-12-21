-- Additive schema. No existing scope, order or price is changed.
BEGIN;
CREATE TABLE IF NOT EXISTS contract_line_families (
  id serial PRIMARY KEY, code text NOT NULL UNIQUE, name text NOT NULL, active boolean NOT NULL DEFAULT true
);
INSERT INTO contract_line_families(code,name) VALUES
 ('ESTACAO','Estação'), ('VARIEDADE','Pote de Variedade'),
 ('MIX','Pote de Mix'), ('OLEAGINOSAS','Mix de Oleaginosas'),
 ('SNACK','Snacks Saudáveis'), ('PROCESSADO','Pote Processado')
ON CONFLICT (code) DO NOTHING;
CREATE TABLE IF NOT EXISTS contract_product_lines (
 id serial PRIMARY KEY, family_id integer NOT NULL REFERENCES contract_line_families(id),
 number integer NOT NULL CHECK (number > 0), name text NOT NULL, active boolean NOT NULL DEFAULT true,
 UNIQUE(family_id,number)
);
CREATE TABLE IF NOT EXISTS contract_scope_lines (
 scope_id integer PRIMARY KEY REFERENCES contract_scopes(id) ON DELETE CASCADE,
 line_id integer NOT NULL REFERENCES contract_product_lines(id)
);
CREATE TABLE IF NOT EXISTS weekly_line_compositions (
 id serial PRIMARY KEY, company_id integer NOT NULL REFERENCES companies(id),
 line_id integer NOT NULL REFERENCES contract_product_lines(id),
 week_start date NOT NULL, version integer NOT NULL CHECK (version > 0),
 status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PUBLISHED')),
 created_by integer NOT NULL REFERENCES users(id), published_by integer REFERENCES users(id),
 published_at timestamp, created_at timestamp NOT NULL DEFAULT now(),
 UNIQUE(company_id,line_id,week_start,version)
);
CREATE TABLE IF NOT EXISTS weekly_line_composition_items (
 id serial PRIMARY KEY, composition_id integer NOT NULL REFERENCES weekly_line_compositions(id) ON DELETE CASCADE,
 product_id integer NOT NULL REFERENCES products(id), quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
 UNIQUE(composition_id,product_id)
);
CREATE TABLE IF NOT EXISTS contract_line_order_snapshots (
 order_item_id integer PRIMARY KEY REFERENCES order_items(id),
 company_id integer NOT NULL REFERENCES companies(id),
 line_id integer NOT NULL REFERENCES contract_product_lines(id),
 composition_id integer REFERENCES weekly_line_compositions(id),
 snapshot jsonb NOT NULL
);

-- All access is mediated by the authenticated application server. Block direct
-- access through Supabase's anon/authenticated Data API roles.
ALTER TABLE contract_line_families ENABLE ROW LEVEL SECURITY;
ALTER TABLE contract_product_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE contract_scope_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE weekly_line_compositions ENABLE ROW LEVEL SECURITY;
ALTER TABLE weekly_line_composition_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE contract_line_order_snapshots ENABLE ROW LEVEL SECURITY;
COMMIT;
