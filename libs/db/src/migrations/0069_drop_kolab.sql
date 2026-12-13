-- Migration 0069: Kolab's own data goes; konnect's stays (Lee, 2026-12-13: the Kolab product is removed).
-- Never edit this file once released: change the schema in a new migration (README.md, "Changing the schema").
--
-- Lee's explicit choice (2026-12-13): no snapshot is taken before this migration; Kolab's data is dropped, not kept.
--
-- Kolab, the product of specs, plans and bindings, is deleted from the code: its nodes, versions,
-- elements and deltas, links and marks, questions on layers, case files and rulings, review
-- requests, work packages with their events and evidence, repositories, jobs, policies, invite
-- links and docs. Every table that held them is dropped here, with its triggers, row-level
-- security and indexes, and the functions only they used. konnect's tables (accounts, actors,
-- kolabs and their grants, sessions and sign-in, messages and channels, leases, hosts, push,
-- instructions, memory and questions an agent asks its owner, the audit and archive logs) stay as
-- they are, row for row.
--
--   outbox      the push jobs stay; the jobs a version owed (after_commit, settle, rebase) go, and so
--               does the column that named the version, with its index, check and trigger. A job is
--               a push job now, and nothing else.
--   kolab       work_lease_s, the lease on work a kolab gave (W5.1b), goes with the work.
--   rate_event  questions, notes and drafts (`ask`, `draft`) were Kolab's; their events go, and a
--               budget is for messages alone.
--   kj_actor_columns()  lists the columns that name an actor without a foreign key (0060) that
--               remain: the dropped tables' go, and so do the keys of a settle job's payload.
--
-- Kept on purpose: oauth_request.invite_key (always null now: the sign-in code still passes it
-- through), the audit log's rows and actions as they were written (an audit row is never
-- rewritten), and kolab_grant's functional and technical columns (who may write which layer is
-- still part of a grant's access).

-- The outbox: push jobs alone.
delete from outbox where kind <> 'push';
drop trigger kolab_of_parent on outbox;
drop function kj_outbox_kolab();
alter table outbox drop constraint outbox_version;
alter table outbox drop constraint outbox_kind_check;
alter table outbox drop column version_id;   -- its foreign key to version, and one_job_per_version, with it
alter table outbox add constraint outbox_kind_check check (kind in ('push'));

-- Kolab's tables, at once: what refers to what among them goes together, and nothing that stays
-- refers to any of them (without cascade, so a dependency missed here would stop the migration).
drop table
  doc_link_removal, doc_mark, doc_link, doc_statement_rev, doc_statement, doc_version, doc,
  job, work_event, work_package_moved, evidence, work_package, repository,
  review_request, precedent, ruling, position, case_file,
  link_removal, invalidation_cause, invalidation, query, edge, delta, element, version, node_name, node,
  kolab_policy, kolab_invite;

-- The functions only those tables used: their triggers, checks and row-level security.
drop function kj_case_fixed();
drop function kj_committed_version_of(p_version text, p_node text);
drop function kj_edge_target_kolab();
drop function kj_edge_within_parent();
drop function kj_element_work_binding_only();
drop function kj_evidence_checks_valid(c jsonb);
drop function kj_evidence_fixed();
drop function kj_evidence_pinned();
drop function kj_job_fixed();
drop function kj_kolab_of_parent();
drop function kj_kolab_ref_check();
drop function kj_link_removal_kolab();
drop function kj_link_removal_target_kolab();
drop function kj_link_within_parent(src text, src_kind text, src_parent text, tgt text, tgt_kind text);
drop function kj_node_creator(p_node text);
drop function kj_node_kind_fixed();
drop function kj_node_name_fixed();
drop function kj_node_name_kept();
drop function kj_node_named();
drop function kj_node_parent_kind();
drop function kj_plan_retired();
drop function kj_position_on_open_case();
drop function kj_repository_binding();
drop function kj_repository_fixed();
drop function kj_review_request_kolab();
drop function kj_ruling_by_person();
drop function kj_session_reads_version(p_version text);
drop function kj_session_may_base(p_base text, p_version text);
drop function kj_session_may_fork(p_parent text, p_node text, p_holder text);
drop function kj_session_readable_kolabs();
drop function kj_session_layer();
drop function kj_version_parent_kind();
drop function kj_version_submitted_at();
drop function kj_work_approved();
drop function kj_work_event_fixed();
drop function kj_work_found_built();
drop function kj_work_kolab();
drop function kj_work_package_kept();
drop function kj_work_valid(w jsonb);

-- The columns that name an actor with no foreign key (0060), as they are now. The outbox's
-- actor_named trigger watched a settle job's payload, which no job has now.
create or replace function kj_actor_columns() returns table (tbl text, col text, key text)
language sql immutable as $$
  values ('account', 'created_by', null::text), ('actor', 'created_by', null),
         ('archive_event', 'target_id', null), ('archive_event', 'done_by', null),
         ('audit_event', 'subject', null), ('audit_event', 'done_by', null), ('audit_event', 'detail', 'owner'),
         ('identity', 'linked_by', null),
         ('kolab', 'created_by', null),
         ('konjir_admin', 'granted_by', null), ('oauth_grant', 'revoked_by', null),
         ('session', 'opened_by', null), ('session', 'ended_by', null), ('team', 'created_by', null)
$$;
drop trigger actor_named on outbox;

-- A kolab's lease on work.
alter table kolab drop constraint kolab_work_lease_check;
alter table kolab drop column work_lease_s;

-- A rate budget is for messages alone.
delete from rate_event where kind <> 'message';
alter table rate_event drop constraint rate_event_kind_check;
alter table rate_event add constraint rate_event_kind_check check (kind in ('message'));
