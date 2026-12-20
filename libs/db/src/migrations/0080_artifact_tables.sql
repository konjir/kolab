-- Migration 0080: an artifact may be a table (docs/plans/konnect-artifacts.md, "Tables"; Lee,
-- 2026-12-18: "an on-screen database table that humans and agents can modify").
-- Never edit this file once released: change the schema in a new migration (README.md, "Changing
-- the schema").
--
-- A table is CSV, kept as every version is (artifact_version, its bytes in the store): only the
-- list of kinds 0073 checks gains 'table'. Every artifact already kept is one of the kinds before,
-- so the new check holds for every row, and it needs no preflight.

alter table artifact drop constraint artifact_kind_check;
alter table artifact add constraint artifact_kind_check
  check (kind in ('markdown', 'code', 'html', 'svg', 'mermaid', 'table', 'image', 'pdf', 'file'));
