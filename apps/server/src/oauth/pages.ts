import { createHash } from 'node:crypto';
import type { Response } from 'express';
import { APP_DEV_REDIRECT_URIS, setupDigest, type SetupPlan, type TeamIntent, type TeamPlan } from '@konjir/engine';
import { escapeHtml, standalonePage, standalonePageCss } from '@konjir/brand';
import type { Access, PendingInvitation } from '@konjir/types';

/** Text made safe for HTML, in content and in attribute values. */
export const esc = escapeHtml;

/**
 * The pages' one style sheet, inline, allowed by its hash: the pages load nothing, and run no script.
 * It is Konjir's standalone page (@konjir/brand: the tokens of both themes, the wordmark, the
 * horizon), which the CLI's sign-in page is built on too, and the forms these pages add to it. Its
 * buttons are konnect's app's (.kb in @konjir/browser-ui's base.css): 44px tall, the brand's leaf
 * shape, the primary filled in the accent, any other with the leaf turned 180 degrees, so signing in and the app look the same.
 */
const STYLE = [
  standalonePageCss(),
  'fieldset{border:0;padding:0;margin:16px 0}legend{font-weight:600;margin-bottom:6px}',
  'label.opt{display:flex;gap:8px;align-items:flex-start;padding:6px 0}label.opt small{display:block;color:var(--ink-muted)}',
  'input[type=radio],input[type=checkbox]{accent-color:var(--accent);margin-top:5px}',
  'input[type=text]{width:100%;min-height:44px;padding:8px 12px;border:1px solid var(--line-strong);border-radius:var(--r-md);background:var(--surface-raised);color:var(--ink);font:inherit;margin-top:4px}',
  '.row{display:flex;flex-wrap:wrap;gap:10px;margin-top:20px}',
  'button{font:inherit;font-weight:600;min-height:44px;padding:8px 22px;border-radius:18px 22px 22px 6px;border:1px solid var(--line-strong);background:transparent;color:var(--ink);cursor:pointer}',
  'button:hover{border-color:var(--ink-muted)}',
  'button.primary{border-radius:22px 6px 18px 22px;background:var(--accent);border-color:var(--accent);color:var(--on-accent)}button.primary:hover{filter:brightness(1.07)}',
  '.err{color:var(--boundary);font-weight:600}',
  'dl.locked{margin:16px 0}dl.locked dt{font-weight:600;margin-top:10px}dl.locked dd{margin:2px 0 0}dl.locked small{display:block;color:var(--ink-muted)}',
  'ul.choices{list-style:none;padding:0;margin:8px 0}ul.choices li{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;padding:8px 0;border-top:1px solid var(--line-strong)}',
  'ul.choices li:first-child{border-top:0}ul.choices small{display:block;color:var(--ink-muted)}ul.choices .row{margin-top:0}',
  '.note{font-weight:600}',
  'button.link{min-height:0;padding:0;border:0;background:none;color:var(--accent);text-decoration:underline;font-size:.9em}',
  // The sign-in page's buttons, one per identity provider (signInPage).
  '.idps{display:flex;flex-direction:column;gap:12px;margin:20px 0 8px}',
  'a.idp{display:flex;align-items:center;justify-content:center;gap:8px;min-height:48px;padding:10px 22px;border-radius:24px 7px 19px 24px;border:1px solid var(--accent);background:var(--accent);color:var(--on-accent);font-weight:600;text-decoration:none}a.idp:hover{filter:brightness(1.07)}',
].join('\n');
const STYLE_HASH = createHash('sha256').update(STYLE).digest('base64');
const csp = (formTargets: string[]) =>
  [`default-src 'none'`, `style-src 'sha256-${STYLE_HASH}'`, `form-action ${["'self'", ...formTargets].join(' ')}`, `frame-ancestors 'none'`, `base-uri 'none'`].join('; ');

/**
 * Where a form on the consent page may lead, as a CSP source, besides konnect itself: the redirect
 * URI the client gets its answer at. A browser holds a form submission's redirects to the page's
 * `form-action` too (CSP3), so under `form-action 'self'` alone konnect's 303 to an app's own
 * listener, http://127.0.0.1:<port>/… for OpenCode, is blocked after the consent has gone through.
 * A redirect URI is https, or http on loopback, on a host registration checked (validRedirectHost),
 * so this is its origin, port and all. The one exception is any IPv6 literal host, which a CSP
 * source can't name: loopback http, `http://[::1]:<port>`, or https, `https://[2001:db8::1]/…`
 * (registration takes either). Then the scheme alone, `http:` or `https:` (CSP3 lets `http:` match
 * https too). That is broader, but the page's only form posts to konnect, and konnect's 303 goes only
 * to the sign-in's own registered redirect URI. Konnect's app's https ones, APP_HTTPS_REDIRECT_URIS, are
 * https like any others. One of its development builds' (APP_DEV_REDIRECT_URIS, which registration
 * took only on a server that allows them) has no origin: then its scheme, `com.konjir.konnect.dev:`
 * say, which matches that scheme alone. Anything else, none.
 */
export function formActionSource(redirectUri: string): string | undefined {
  if (APP_DEV_REDIRECT_URIS.includes(redirectUri)) return redirectUri.slice(0, redirectUri.indexOf(':') + 1);
  let u: URL;
  try { u = new URL(redirectUri); } catch { return undefined; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return undefined;
  if (/^\[[0-9a-f:.]+\]$/.test(u.hostname)) return u.protocol;
  return /^https?:\/\/[a-z0-9.-]+(:\d+)?$/.test(u.origin) ? u.origin : undefined;
}

/**
 * Sends one of the authorization server's pages: no script, nothing loaded from anywhere, never
 * framed (clickjacking), never cached, and a referrer for konnect alone, so a code or state in its URL
 * goes nowhere else. The policy is `same-origin`, never `no-referrer`: under `no-referrer` a browser
 * sends `Origin: null` with the page's own form POST (Fetch, "serializing a request origin"), and
 * POST /oauth/consent refuses any origin but konnect's. Its forms post to konnect only, and lead on to
 * konnect or to `formTargets` (formActionSource).
 */
export function sendPage(res: Response, status: number, title: string, body: string, opts: { formTargets?: string[] } = {}) {
  res.status(status);
  res.setHeader('content-security-policy', csp(opts.formTargets ?? []));
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'same-origin');
  res.setHeader('cache-control', 'no-store');
  res.type('html').send(standalonePage({ title: `${title} · konnect`, body, css: STYLE }));
}

/** A page that says what went wrong and what to do; it never redirects anywhere. */
export function sendError(res: Response, status: number, message: string) {
  sendPage(res, status, 'Sign-in stopped', `<h1>Sign-in stopped</h1><div class="card"><p class="err">${esc(message)}</p>
<p class="muted">Close this tab and start again from the app you were connecting, or from konnect's own page.</p></div>`);
}

const describe = (a: Access) => (a.level ? a.level[0].toUpperCase() + a.level.slice(1) : 'no access');

export interface ConsentView {
  /** The sign-in's id, which names its binding cookie: not secret. */
  signIn: string;
  csrf: string;
  client: string;
  /** Where the client receives its answer: what the person can check the client by, since its name is its own say-so. */
  redirect: string;
  /** The web interface, which is for people: no agents. */
  web: boolean;
  /** The person is a Konjir admin: choosing Yourself gives the client every admin verb, as them (D111), and the page says so. */
  konjirAdmin?: boolean;
  /** Whether the person may make a team here (only a Konjir admin may): the page offers a new team only then. */
  makesTeams?: boolean;
  person: string; login: string; provider: string; created: boolean;
  teams: { id: string; title: string; access: Access }[];
  agents: string[];
  /** Those of `agents` signed in now: choosing one ends that session (ENF4), and the page says so. */
  signedIn?: string[];
  /**
   * What to preselect: from the client's scope, or the last choice. `team` is a form value:
   * `team:<name>` or `@new`, so no team's name can be taken for a new one; empty chooses none.
   */
  pick: { team?: string; as?: string; label?: string; newName?: string; newTitle?: string };
  error?: string;
  /**
   * The invitations waiting for the account that signed in (invitationsFor): konnect's own web
   * sign-in only, which offers each to accept (and sign in there) or decline, as the `choose:kolab`
   * page does.
   */
  invitations?: PendingInvitation[];
  /** What the last choice did, when it didn't end the sign-in: an invitation declined. */
  note?: string;
  /**
   * The agent and team the client's scope names together (D97): the page offers those
   * alone, or, when the agent isn't a live agent of the person's or the team isn't one they reach,
   * nothing to allow. `step` is which of several sign-ins this is, display only.
   */
  lock?: { agent: string; team: string; step: { n: number; of: number } | null };
  /**
   * The team the client's scope names (`konjir login --team`) when the person can't reach it
   * (D106): the page says so, with the hint the setup page gives (Konnect.teamHint: their own teams,
   * and one whose title is that name), and preselects no other team.
   */
  unreached?: { team?: string; meant: string; yours: string };
}

/** What the page says of a team the sign-in asked for that the person can't reach (D106). */
const unreachedSays = (u: NonNullable<ConsentView['unreached']>, locked: boolean) =>
  u.team === undefined ? `${locked ? 'it asks to work in' : 'It asks for'} a team you can't reach.`
    : `${locked ? 'it asks to work in' : 'It asks for'} the team ${u.team}, and you can't reach a team of that name.${u.meant}${locked ? u.yours : ''}`;

/** The title and heading of a page locked to one agent: the agent, and which of several sign-ins it is. */
export function lockedTitle(lock: NonNullable<ConsentView['lock']>, allowed: boolean): string {
  const step = lock.step && lock.step.of > 1 ? ` (agent ${lock.step.n} of ${lock.step.of})` : '';
  return allowed ? `Sign in as ${lock.agent}${step}` : `Sign-in can't be allowed${step}`;
}

/** Whether a locked page has anything to allow: the agent is a live agent of the person's, and the team one they reach. */
export const lockAllowed = (v: ConsentView) => !!v.lock && v.agents.includes(v.lock.agent) && v.teams.some((k) => k.id === v.lock!.team);

/**
 * The consent page locked to the agent and team the client's scope names (D97): no list of
 * agents, no new agent and no Yourself, nor any other team, so nothing on it can sign in
 * anyone else; the server refuses any other choice too. Its title and heading name the agent, and
 * "agent N of M" when `konjir connect` signs several in. An agent that isn't the person's, or a
 * team they can't reach, is never named (D59): the page says it can't be allowed, and offers only
 * Deny.
 */
function lockedConsentPage(v: ConsentView & { lock: NonNullable<ConsentView['lock']> }): string {
  const { lock } = v;
  const allowed = lockAllowed(v);
  const team = v.teams.find((k) => k.id === lock.team);
  const step = lock.step && lock.step.of > 1
    ? `<p><strong>Agent ${lock.step.n} of ${lock.step.of}.</strong> Each agent signs in on a page of its own, one after another${allowed ? `: this one is for <code>${esc(lock.agent)}</code> alone` : ''}.</p>` : '';
  const hidden = `<input type="hidden" name="sign_in" value="${esc(v.signIn)}">
<input type="hidden" name="csrf" value="${esc(v.csrf)}">`;
  const intro = `<p class="muted">Signed in with ${esc(v.provider)} as <code>${esc(v.login)}</code>. ${v.created ? `Welcome: you are <code>${esc(v.person)}</code> here, new to konnect.` : `You are <code>${esc(v.person)}</code> here.`}</p>`;
  const asks = `<p><strong>${esc(v.client)}</strong> asks to work in konnect, and gets its answer at <code>${esc(v.redirect)}</code>. Its name is what it calls itself: allow it only if you just connected it.</p>`;
  if (!allowed) {
    const why = !v.agents.includes(lock.agent)
      ? 'it asks to work as an agent that isn\'t a live agent of yours.'
      : v.unreached ? esc(unreachedSays(v.unreached, true)) :'it asks to work in a team you can\'t reach.';
    return `<h1>${esc(lockedTitle(lock, false))}</h1>
${intro}
<form class="card" method="post" action="/oauth/consent">
${step}${asks}
<p class="err" role="alert">This sign-in can't be allowed: ${why} Deny it, then check the app's configuration, or run konjir connect again.</p>
${hidden}
<div class="row"><button type="submit" name="decision" value="deny">Deny</button></div>
</form>`;
  }
  return `<h1>Sign in as <code>${esc(lock.agent)}</code>${lock.step && lock.step.of > 1 ? ` <span class="muted">(agent ${lock.step.n} of ${lock.step.of})</span>` : ''}</h1>
${intro}
<form class="card" method="post" action="/oauth/consent">
${step}${asks}
${v.error ? `<p class="err" role="alert">${esc(v.error)}</p>` : ''}
${hidden}
<input type="hidden" name="as" value="agent:${esc(lock.agent)}">
<input type="hidden" name="team" value="team:${esc(lock.team)}">
<dl class="locked">
<dt>Work as</dt><dd><code>${esc(lock.agent)}</code><small>${v.signedIn?.includes(lock.agent) ? '<strong>Signed in elsewhere now: allowing this ends that session.</strong> An agent holds one session at a time.' : 'An agent of yours: its own actor and session, never more access than you'}</small></dd>
<dt>In the team</dt><dd><code>${esc(team!.id)}</code> ${esc(team!.title)}<small>You hold ${esc(describe(team!.access))}</small></dd>
</dl>
<p class="muted">This page signs in <code>${esc(lock.agent)}</code> and no one else. To sign in as anyone else, deny it and start again from your app.</p>
<div class="row"><button class="primary" type="submit" name="decision" value="allow">Allow as ${esc(lock.agent)}</button><button type="submit" name="decision" value="deny">Deny</button></div>
</form>`;
}

/** How many of a person's agents the consent page lists before folding the rest away. */
export const AGENTS_SHOWN = 20;

/**
 * The consent page (D55): who signed in, which client asks, and the choice of who it acts as, in
 * which team. An MCP client defaults to an agent of yours (D30): a new one unless the
 * controller picks one, and an agent signed in now is marked, since an agent holds one session
 * (ENF4) and choosing it ends that one. Acting as yourself ends only your session through this
 * same client, if any (D103): a person holds one on each machine.
 */
export function consentPage(v: ConsentView): string {
  if (v.lock && !v.web) return lockedConsentPage({ ...v, lock: v.lock });
  const checked = (on: boolean) => (on ? ' checked' : '');
  // Someone with no team yet makes one here, unless an invitation waits for them: then nothing is
  // chosen for them (the controller's pick), and they accept it, decline it, or make a team, by hand.
  const team = v.pick.team ?? (v.teams[0] ? `team:${v.teams[0].id}` : '@new');
  const waiting = v.web ? v.invitations ?? [] : [];
  // A form of its own, so pressing Enter in the main form's fields never accepts an invitation.
  const invitations = waiting.length ? `<form class="card" method="post" action="/oauth/consent">
${invitationList(waiting, v.login, v.provider)}
<input type="hidden" name="sign_in" value="${esc(v.signIn)}">
<input type="hidden" name="csrf" value="${esc(v.csrf)}">
</form>` : '';
  const newcomer = waiting.length > 0 && !v.teams.length;
  const as = v.pick.as ?? (v.web ? 'self' : 'new-agent');
  const agentOption = (a: string) => `<label class="opt"><input type="radio" name="as" value="agent:${esc(a)}"${checked(as === `agent:${a}`)}><span><code>${esc(a)}</code><small>${v.signedIn?.includes(a) ? '<strong>Signed in elsewhere now: choosing it here ends that session.</strong> An agent holds one session at a time.' : 'An agent of yours: its own actor and session, never more access than you'}</small></span></label>`;
  // A person may have a thousand agents: the chosen one and those signed in now, then the rest up to
  // AGENTS_SHOWN, in the order given (more only if more are signed in); any more are folded away, still in the same choice.
  const first = new Set(v.agents.filter((a) => as === `agent:${a}` || v.signedIn?.includes(a)));
  for (const a of v.agents) if (first.size < AGENTS_SHOWN) first.add(a);
  const shown = v.agents.filter((a) => first.has(a));
  const folded = v.agents.filter((a) => !first.has(a));
  const who = v.web ? '' : `<fieldset><legend>Work as</legend>
${shown.map(agentOption).join('\n')}
${folded.length ? `<details><summary>${folded.length} more agent${folded.length === 1 ? '' : 's'} of yours</summary>\n${folded.map(agentOption).join('\n')}\n</details>` : ''}
<label class="opt"><input type="radio" name="as" value="new-agent"${checked(as === 'new-agent')}><span>A new agent of yours, <code>${esc(v.person)}-</code><input type="text" name="agent_label" value="${esc(v.pick.label ?? 'agent')}" maxlength="24" aria-label="The new agent's name" pattern="[a-z0-9][a-z0-9\\-]*"></span></label>
<label class="opt"><input type="radio" name="as" value="self"${checked(as === 'self')}><span>Yourself, <code>${esc(v.person)}</code><small>${v.konjirAdmin ? '<strong>You are a Konjir admin: this app can run every admin verb as you.</strong> ' : ''}Replaces only a sign-in of yours through this same app; yours elsewhere, such as konnect's web page, stay open</small></span></label>
</fieldset>`;
  return `<h1>Sign in to konnect</h1>
<p class="muted">Signed in with ${esc(v.provider)} as <code>${esc(v.login)}</code>. ${v.created ? `Welcome: you are <code>${esc(v.person)}</code> here, new to konnect.` : `You are <code>${esc(v.person)}</code> here.`}</p>
${v.note ? `<p class="note" role="status">${esc(v.note)}</p>` : ''}
${newcomer ? invitations : ''}
<form class="card" method="post" action="/oauth/consent">
<p><strong>${esc(v.client)}</strong> ${v.web ? 'opens a session for you.' : `asks to work in konnect, and gets its answer at <code>${esc(v.redirect)}</code>. Its name is what it calls itself: allow it only if you just connected it. It gets a token that lasts 15 minutes and renews itself until you sign out or revoke it.`}</p>
${v.error ? `<p class="err" role="alert">${esc(v.error)}</p>` : ''}
${v.unreached ? `<p class="err" role="alert">${esc(unreachedSays(v.unreached, false))} No team is chosen for you: choose one below, or deny it, and ask again with the name of one of the teams below.</p>` : ''}
${newcomer && v.makesTeams ? `<p>You are a member of no team yet, and no team is chosen for you. To make a team of your own instead of accepting ${waiting.length === 1 ? 'the invitation' : 'an invitation'} above, choose it below and Allow.</p>` : ''}
${!v.teams.length && !v.makesTeams ? `<p class="note" role="status">You are a member of no team yet. ${waiting.length ? `Accept ${waiting.length === 1 ? 'the invitation' : 'an invitation'} above to join a team.` : 'Accept an invitation waiting for you in konnect\'s app, or ask a team\'s owner to invite you: only a Konjir admin makes teams here.'}</p>` : ''}
<input type="hidden" name="sign_in" value="${esc(v.signIn)}">
<input type="hidden" name="csrf" value="${esc(v.csrf)}">
${who}
<fieldset><legend>In the team</legend>
${v.teams.map((k) => `<label class="opt"><input type="radio" name="team" value="team:${esc(k.id)}"${checked(team === `team:${k.id}`)}><span><code>${esc(k.id)}</code> ${esc(k.title)}<small>You hold ${esc(describe(k.access))}</small></span></label>`).join('\n')}
${v.makesTeams ? `<label class="opt"><input type="radio" name="team" value="@new"${checked(team === '@new')}><span>A new private team of your own
<small><strong>Name</strong>: its address, unique on this server, the one <code>konjir connect --team</code> takes. Name it for what the team is, not for yourself. Lowercase letters, digits and '-'.</small>
<input type="text" name="new_team_name" value="${esc(v.pick.newName ?? '')}" maxlength="40" placeholder="for example acme-platform" aria-label="The new team's name, its address: what konjir connect --team takes">
<small><strong>Title</strong>: what people read. Leave it empty to use the name.</small>
<input type="text" name="new_team_title" value="${esc(v.pick.newTitle ?? '')}" maxlength="100" placeholder="for example Linkly: short links that expire" aria-label="The new team's title, what people read; empty uses the name"></span></label>` : ''}
</fieldset>
<div class="row"><button class="primary" type="submit" name="decision" value="allow">Allow</button><button type="submit" name="decision" value="deny">Deny</button></div>
</form>
${newcomer ? '' : invitations}`;
}

/**
 * The invitations waiting for an account, as a sign-in page lists them, each with its own Accept
 * (`pick=accept:<id>`) and Decline (`pick=decline:<id>`). Any team's owner can invite any
 * account, so an invitation is shown as what it is: by the team's name and the inviter's own login
 * (a title is the inviter's say-so), with Accept the primary button and Decline the secondary, as everywhere: primary is the positive action.
 */
function invitationList(invitations: PendingInvitation[], login: string, provider: string): string {
  return `<fieldset><legend>Invitations for <code>${esc(login)}</code></legend>
<p class="muted">Any team's owner on konnect can invite any ${esc(provider)} account. Accept only one you expected, from someone you know. Accepting joins that team as a member, at Read: you read and send messages there, and sign in to it.</p>
<ul class="choices">
${invitations.map((i) => `<li><span>konnect <code>${esc(i.team)}</code><small>From ${i.invited_by_login ? `${esc(provider)} user <code>${esc(i.invited_by_login)}</code>` : `<code>${esc(i.invited_by)}</code>`}${i.owner !== i.invited_by ? `, for <code>${esc(i.owner)}</code>` : ''}, with ${esc(describe({ level: i.level }))}.${i.title && i.title !== i.team ? ` Its title, as its owner gives it: ${esc(i.title)}` : ''}</small></span>
<span class="row"><button class="primary" type="submit" name="pick" value="accept:${esc(i.id)}">Accept and sign in</button><button type="submit" name="pick" value="decline:${esc(i.id)}">Decline</button></span></li>`).join('\n')}
</ul></fieldset>`;
}

/** What the setup page shows (konjir connect, Lee's instruction of 2026-11-01). */
export interface SetupView {
  signIn: string;
  csrf: string;
  client: string;
  redirect: string;
  person: string; login: string; provider: string; created: boolean;
  /** What allowing it does: the team and each agent. Absent when the request itself can't be a setup. */
  plan?: SetupPlan;
  /** Why it can't be allowed: then the page offers only Deny. */
  refused?: string;
}

/**
 * The setup page: one page for everything `konjir connect` asks, locked to it. It names the team
 * (made now, private and theirs, or theirs already, with what they hold there), each agent (made
 * now, or theirs already, and whether allowing this ends a session it holds elsewhere,
 * ENF4), and the app asking. Nothing on it to choose: Allow or Deny. A setup that can't be allowed
 * says why, plainly, and offers only Deny; the app is told why when the person denies it.
 */
export function setupPage(v: SetupView): string {
  const hidden = `<input type="hidden" name="sign_in" value="${esc(v.signIn)}">
<input type="hidden" name="csrf" value="${esc(v.csrf)}">`;
  const intro = `<p class="muted">Signed in with ${esc(v.provider)} as <code>${esc(v.login)}</code>. ${v.created ? `Welcome: you are <code>${esc(v.person)}</code> here, new to konnect.` : `You are <code>${esc(v.person)}</code> here.`}</p>`;
  const asks = `<p><strong>${esc(v.client)}</strong> on this computer asks to set up Konjir, and gets its answer at <code>${esc(v.redirect)}</code>. Allow it only if you just ran <code>konjir connect</code>.</p>`;
  const plan = v.plan;
  const list = plan && !v.refused ? `<dl class="locked">
<dt>konnect</dt><dd><code>${esc(plan.team.id)}</code>${plan.team.made || plan.team.title === plan.team.id ? '' : ` ${esc(plan.team.title)}`}<small>${plan.team.made ? 'New: made now, private, yours' : `Yours, existing: you hold ${plan.team.access ? esc(describe(plan.team.access)) : 'access'}`}</small></dd>
<dt>Agents</dt>${plan.agents.map((a) => {
    const status = a.made ? 'New: made now' : a.signedIn ? '<strong>Yours, existing, signed in elsewhere now: allowing this ends that session.</strong>' : 'Yours, existing';
    return `<dd><code>${esc(a.agent)}</code><small>${status}</small></dd>`;
  }).join('\n')}
<dt>For</dt><dd>${esc(v.client)}<small>Each agent signs in here, as itself, with no more access than you hold in <code>${esc(plan.team.id)}</code>, at most Write. Its sign-in renews itself until you revoke it or archive the agent.</small></dd>
</dl>` : '';
  if (v.refused) {
    return `<h1>This setup can't be allowed</h1>
${intro}
<form class="card" method="post" action="/oauth/consent">
${asks}
<p class="err" role="alert">${esc(v.refused)}</p>
<p class="muted">Nothing was made. Deny it; <code>konjir connect</code> says the same in your terminal.</p>
${hidden}
<div class="row"><button type="submit" name="decision" value="deny">Deny</button></div>
</form>`;
  }
  const n = plan!.agents.length;
  return `<h1>Set up ${n === 1 ? 'an agent' : `${n} agents`} in <code>${esc(plan!.team.id)}</code></h1>
${intro}
<form class="card" method="post" action="/oauth/consent">
${asks}
${(plan!.notes ?? []).map((n) => `<p class="err" role="alert">${esc(n)}</p>`).join('\n')}
${list}
${hidden}
<input type="hidden" name="shown" value="${esc(setupDigest(plan!))}">
<div class="row"><button class="primary" type="submit" name="decision" value="allow">Allow</button><button type="submit" name="decision" value="deny">Deny</button></div>
</form>`;
}

/** What a person's own sign-in page shows, whose scope leaves the team to it (personScope): who signed in, and the app asking. */
interface PersonView {
  signIn: string;
  csrf: string;
  client: string;
  redirect: string;
  /** The redirect is konnect's own app's (appRedirect), on a phone as likely as a computer: the page says "this device". */
  native?: boolean;
  person: string; login: string; provider: string; created: boolean;
  /** The person is a Konjir admin: the app works as them, with every admin verb (D111), and the page says so. */
  konjirAdmin?: boolean;
  error?: string;
  /** Why it can't be allowed at all (a scope that names its team badly, an app not on this device): then only Deny. */
  refused?: string;
}

/** A `choose:kolab` sign-in's page: the invitations waiting for this account, and the teams the person is a member of. */
export interface ChooseView extends PersonView {
  invitations: PendingInvitation[];
  teams: { id: string; title: string; access: Access }[];
  /** What the last choice did, when it didn't end the sign-in: an invitation declined. */
  note?: string;
  /** The person may make a team (a Konjir admin, or anyone where konnect is open): the page says how. */
  makesTeams?: boolean;
}

/**
 * The page konnect's own app's `choose:kolab` sign-in shows a person with a team (signInApp): about
 * who signed in alone, naming and choosing no team, which the app shows and changes itself.
 */
export type ContinueView = PersonView;

/** A `team:<name>` sign-in's page: what allowing it does (TeamPlan). */
export interface TeamView extends PersonView {
  plan?: TeamPlan;
  /** What the app asked for beside the name (personScope): only to join, or only to create. */
  intent?: TeamIntent;
}

const personHidden = (v: PersonView) => `<input type="hidden" name="sign_in" value="${esc(v.signIn)}">
<input type="hidden" name="csrf" value="${esc(v.csrf)}">`;
const personIntro = (v: PersonView) => `<p class="muted">Signed in with ${esc(v.provider)} as <code>${esc(v.login)}</code>. ${v.created ? `Welcome: you are <code>${esc(v.person)}</code> here, new to konnect.` : `You are <code>${esc(v.person)}</code> here.`}</p>`;
const personAsks = (v: PersonView) => `<p><strong>${esc(v.client)}</strong> on this ${v.native ? 'device' : 'computer'} asks to work in konnect as you, <code>${esc(v.person)}</code>, and gets its answer at <code>${esc(v.redirect)}</code>. Its name is what it calls itself: allow it only if you just started it. It gets a token that lasts 15 minutes and renews itself until you sign out or revoke it.${v.konjirAdmin ? ' <strong>You are a Konjir admin: this app can run every admin verb as you.</strong>' : ''}</p>`;
const denyOnly = (v: PersonView, why: string) => `<h1>This sign-in can't be allowed</h1>
${personIntro(v)}
<form class="card" method="post" action="/oauth/consent">
${personAsks(v)}
<p class="err" role="alert">${esc(why)}</p>
<p class="muted">Nothing was made or joined. Deny it; the app says the same.</p>
${personHidden(v)}
<div class="row"><button type="submit" name="decision" value="deny">Deny</button></div>
</form>`;

/**
 * The page of a sign-in that names no team (`choose:kolab`): each invitation waiting for the account
 * that signed in, to accept (which joins and signs in there at once) or decline, and each team the
 * person is a member of, to sign in to. With neither, it says so, and how to make a team to a person who may. Every
 * choice is a button of its own; Deny ends the sign-in.
 */
export function choosePage(v: ChooseView): string {
  if (v.refused) return denyOnly(v, v.refused);
  // Below the person's own teams (invitationList).
  const invitations = v.invitations.length ? invitationList(v.invitations, v.login, v.provider) : '';
  const teams = v.teams.length ? `<fieldset><legend>Your teams</legend>
<ul class="choices">
${v.teams.map((k) => `<li><span><code>${esc(k.id)}</code>${k.title && k.title !== k.id ? ` ${esc(k.title)}` : ''}<small>You hold ${esc(describe(k.access))}</small></span>
<span class="row"><button class="primary" type="submit" name="pick" value="team:${esc(k.id)}">Sign in to ${esc(k.id)}</button></span></li>`).join('\n')}
</ul></fieldset>` : '';
  const none = !v.invitations.length && !v.teams.length
    ? `<p><strong>No invitation waits for <code>${esc(v.login)}</code>, and you are a member of no team yet.</strong> ${v.makesTeams ? ' To make a team of your own, run <code>konnect team create &lt;name&gt;</code>.' : ''} To join a team, ask its owner to invite your ${esc(v.provider)} account, <code>${esc(v.login)}</code>, then sign in again.${v.makesTeams ? '' : ' Only a Konjir admin makes teams here.'}</p>` : '';
  return `<h1>Choose where to sign in</h1>
${personIntro(v)}
<form class="card" method="post" action="/oauth/consent">
${personAsks(v)}
${v.note ? `<p class="note" role="status">${esc(v.note)}</p>` : ''}
${v.error ? `<p class="err" role="alert">${esc(v.error)}</p>` : ''}
${personHidden(v)}
${teams}
${invitations}
${none}
<div class="row"><button type="submit" name="decision" value="deny">${none ? 'Close' : 'Deny'}</button></div>
</form>`;
}

/**
 * The page of konnect's own app's `choose:kolab` sign-in for a person with a team (ContinueView): who
 * signed in, and the app asking, as on every person's page (its name its own say-so, its redirect
 * URI, a Konjir admin told what it can do), on one primary button, *Continue as @<login>*
 * (`pick=continue`), and *Use a different GitHub account* (`pick=other-account`), which asks the
 * identity provider again. It names and chooses no team: Continue opens the session where konnect
 * says (appSignInTeam), and the app moves it from there. Nothing leaves for the app until it is posted.
 */
export function continuePage(v: ContinueView): string {
  return `<h1>Continue as <code>@${esc(v.login)}</code></h1>
${personIntro(v)}
<form class="card" method="post" action="/oauth/consent">
${personAsks(v)}
${v.error ? `<p class="err" role="alert">${esc(v.error)}</p>` : ''}
${personHidden(v)}
<div class="row"><button class="primary" type="submit" name="pick" value="continue">Continue as @${esc(v.login)}</button></div>
<p><button class="link" type="submit" name="pick" value="other-account">Use a different ${esc(v.provider)} account</button></p>
</form>`;
}

/**
 * The page of a make-or-switch sign-in (`team:<name>`): locked to the team its scope names. Free,
 * it offers to make it, private and theirs, with no agent; theirs already, to sign in to it; anyone
 * else's, it says so, with a free name to try, and offers only Deny. Allow or Deny, nothing else.
 */
export function teamPage(v: TeamView): string {
  const plan = v.plan;
  if (v.refused || !plan) return denyOnly(v, v.refused ?? 'this sign-in names no team konnect can make or sign in to');
  if (plan.kind === 'refused') return denyOnly(v, plan.refused);
  const made = plan.kind === 'make';
  return `<h1>${made ? 'Make' : 'Sign in to'} <code>${esc(plan.team)}</code></h1>
${personIntro(v)}
<form class="card" method="post" action="/oauth/consent">
${personAsks(v)}
${v.error ? `<p class="err" role="alert">${esc(v.error)}</p>` : ''}
<p><strong>${made
    ? `Allowing it creates a new team, <code>${esc(plan.team)}</code>, and joins no existing one.`
    : `Allowing it joins <code>${esc(plan.team)}</code>, a team you are already a member of, and creates nothing.`}</strong>${v.intent
    ? ` ${esc(v.client)} asked only to ${v.intent === 'join' ? 'join an existing team' : 'create a new team'}.` : ''}</p>
<dl class="locked">
<dt>konnect</dt><dd><code>${esc(plan.team)}</code>${plan.kind === 'member' && plan.title !== plan.team ? ` ${esc(plan.title)}` : ''}<small>${made ? 'New: made now, private, yours. No agent is made.' : `You are a member: you hold ${esc(describe(plan.access))}`}</small></dd>
<dt>Works as</dt><dd><code>${esc(v.person)}</code><small>You yourself, not an agent</small></dd>
</dl>
${personHidden(v)}
<input type="hidden" name="shown" value="${made ? 'make' : 'member'}">
<div class="row"><button class="primary" type="submit" name="decision" value="allow">${made ? `Make ${esc(plan.team)} and sign in` : 'Allow'}</button><button type="submit" name="decision" value="deny">Deny</button></div>
</form>`;
}

/** What the sign-in page shows, when konnect has several identity providers (signInPage). */
export interface SignInView {
  /** The client's name, its own say-so, and where it gets its answer. */
  client: string;
  redirect: string;
  /** konnect's own web page signing in. */
  web: boolean;
  /** Each provider, in order, and where its button leads: this same authorization, naming it. */
  providers: { id: string; label: string; href: string }[];
}

/**
 * konnect's sign-in page, when it has several identity providers (Lee, 2026-11-23): a button for each,
 * "Sign in with <label>", each a link to the same authorization naming its provider, so nothing is
 * started until the person picks one. Whichever they pick, the consent page that follows says what
 * the app gets.
 */
export function signInPage(v: SignInView): string {
  const button = (p: SignInView['providers'][number]) => `<a class="idp" href="${esc(p.href)}">Sign in with ${esc(p.label)}</a>`;
  return `<h1>Sign in to konnect</h1>
<div class="card">
<p>${v.web ? 'Sign in to konnect\'s web page.' : `<strong>${esc(v.client)}</strong> asks to work in konnect, and gets its answer at <code>${esc(v.redirect)}</code>. Its name is what it calls itself. You choose what it gets once you have signed in.`}</p>
<div class="idps">
${v.providers.map(button).join('\n')}
</div>
<p class="muted">konnect keeps only the account's id there, and your username: no email, no password.</p>
</div>`;
}
