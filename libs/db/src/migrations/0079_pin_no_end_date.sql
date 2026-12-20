-- Migration 0079: a pin has no end date (docs/plans/konnect-streamline.md, 2.2; Lee, 2026-12-17).
-- Never edit this file once released: change the schema in a new migration (README.md, "Changing
-- the schema").
--
-- A pin stays until someone unpins it. 0075 gave a pin an optional end date (pin.until), after which
-- reads left it out and the pins module's sweep deleted it; both are gone, so the column and its
-- index (pin_until) go. A pin whose end date had passed but wasn't swept yet is pinned again, as
-- every pin is now; there are none outside a developer's database, since 0075 was never released.
--
-- It drops a column no one reads and changes no row that stays, so it can't refuse a database and
-- needs no preflight.

drop index pin_until;
alter table pin drop column until;
