-- Migration 0067: web push to konnect in a browser (docs/plans/konnect-pwa-self-hosting.md, part 4).
-- Never edit this file once released: change the schema in a new migration (README.md, "Changing the schema").
-- PROTOTYPE (branch proto-push): the shape the real migration will take, not yet reviewed for release.
--
-- konnect, installed from a browser, subscribes with the browser's push service (FCM for Chrome and
-- Edge's Chromium, Mozilla's autopush for Firefox, Apple's for Safari) and gives Kolab the
-- subscription: the endpoint it POSTs to, and the keys a push's payload is encrypted to (RFC 8291).
-- A subscription is the person's, as a push_device (0058) is: pushed messages from every team they
-- are a member of, and only while the sign-in it was made from is live.
--
--   web_push_subscription  one row per endpoint: the person whose konnect made it, the sign-in
--                          (grant_id) it came from, its keys (p256dh, the browser's P-256 public key,
--                          65 bytes uncompressed; auth, its 16-byte secret; both base64url), and when
--                          it was made and last seen. Only a person's. It names no kolab.
--   web_push_vapid         Kolab's VAPID key pair (RFC 8292), one row: made on first start, unless the
--                          server is given its own (KONJIR_VAPID_PUBLIC_KEY and _PRIVATE_KEY), when
--                          the row keeps only the public key in use. A subscription is made to one
--                          public key, so a new key drops every subscription; konnect subscribes again.
--
-- Two new tables and a new action in the audit log. No row that exists changes, so it needs no preflight.

create table web_push_subscription (
  endpoint     text primary key
                 constraint web_push_subscription_endpoint_check check (char_length(endpoint) <= 2000 and endpoint ~ '^https?://'),
  actor_id     text not null references actor(id) on update cascade,
  p256dh       text not null constraint web_push_subscription_p256dh_check check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth         text not null constraint web_push_subscription_auth_check check (auth ~ '^[A-Za-z0-9_-]{22}$'),
  grant_id     text references oauth_grant(id),
  created_at   timestamptz not null default clock_timestamp(),
  last_seen_at timestamptz not null default clock_timestamp()
);
create index web_push_subscription_actor on web_push_subscription(actor_id);
create index web_push_subscription_grant on web_push_subscription(grant_id);

-- Only a person subscribes: the same check as a device's (0058).
create trigger web_push_subscription_person before insert or update of actor_id on web_push_subscription
  for each row execute function kj_push_device_person();

create table web_push_vapid (
  id          int primary key default 1 constraint web_push_vapid_one check (id = 1),
  public_key  text not null constraint web_push_vapid_public_check check (public_key ~ '^[A-Za-z0-9_-]{87}$'),
  -- Null when the server is given its key pair, which then lives only in its environment.
  private_key text constraint web_push_vapid_private_check check (private_key is null or private_key ~ '^[A-Za-z0-9_-]{43}$'),
  created_at  timestamptz not null default clock_timestamp()
);

-- Kolab reads and writes both as kj_system, or as its own login, as it does push_device. No
-- session's role is granted either, and the key pair is never readable by kj_system: only Kolab's
-- own login reads it.
alter table web_push_subscription enable row level security;
alter table web_push_vapid enable row level security;
create policy system_all on web_push_subscription for all to kj_system using (true) with check (true);
grant select, insert, update, delete on web_push_subscription to kj_system;

-- A person unregistering a subscription leaves no row of its own, so the audit log says so, as it
-- does a device (0058). Its subject is the person (0060's re-keying reads it so).
create or replace function kj_audit_subject_is_actor(p_action text) returns boolean
language sql immutable as $$
  select p_action in ('grant.set', 'grant.removed', 'member.set', 'member.removed', 'team_member.added', 'team_member.removed',
                      'admin.granted', 'admin.revoked', 'admin.elevated', 'admin.lowered', 'push_device.unregistered', 'host.ended',
                      'account.deleted', 'web_push.unregistered')
$$;

alter table audit_event drop constraint audit_event_action_check;
alter table audit_event add constraint audit_event_action_check check (action in
  ('grant.set', 'grant.removed', 'member.set', 'member.removed',
   'team_member.added', 'team_member.removed', 'outbox.retried',
   'admin.granted', 'admin.revoked', 'admin.elevated', 'admin.lowered', 'break_glass.used',
   'work_lease.set', 'repository.registered', 'repository.archived', 'policy.set', 'ruling.backdated',
   'host.ended', 'kolab.erased', 'push_device.unregistered', 'account.deleted', 'web_push.unregistered'));   -- AUDIT_ACTIONS in @konjir/types
