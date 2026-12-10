/**
 * The app's sign-in, for every screen: the person signs in once, with GitHub, and moves between the
 * teams their account belongs to. Who they are and the team they are in, signing in (or accepting an
 * invitation, or making a team, all through Kolab's page), switching teams, and signing out. Tokens
 * stay in here (LoginStore, Tokens); screens get the MCP client, never a token.
 */
import type { Client } from '@modelcontextprotocol/client';
import Constants from 'expo-constants';
import Storage from '@/kv';
import { Platform } from 'react-native';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { appExtra } from '@/config';
import { deleteAccount, type AccountDeleted } from '@/kolab/account';
import { forgetPairings } from '@/kolab/hosts';
import { kolabTeams, type TeamsAdapter } from '@/kolab/teams';
import { PUSH_TOKEN_KEY, unregisterDevice } from '@/push';
import { BadServer, defaultServer, loadServer, saveServer, serverUrl } from '@/server';
import { teamClient } from './mcp';
import { peekPending, takePending } from './pending-link';
import { secureKV } from './secure-kv';
import { discover, InvalidClient, redirectFor, resumeSignIn, signIn as signInWith, takeResumed, type KolabOAuth, type SignInAsk } from './sign-in';
import { LoginStore, type Login, type SecureKV, type Who } from './store';
import { tabLock } from './tab-lock';
import { TeamChanged, Tokens, Unreachable } from './tokens';

export interface Auth {
  ready: boolean;
  /** The Kolab MCP URL the app talks to: Konjir's, or the server chosen on this phone. */
  url: string;
  /**
   * The Kolab server the app talks to (server.ts). `use` takes what the person typed, or null for
   * Konjir's own; it checks that a Kolab answers there before keeping it, and only while signed out:
   * each server has its own sign-in, so the phone is never signed in to one while showing another.
   */
  server: { isDefault: boolean; use(typed: string | null): Promise<void> };
  /** Who is signed in, and the team the app shows; nothing while signed out. */
  current?: Who;
  /** The signed-in team, as a list (empty while signed out). */
  teams: Who[];
  adapter: TeamsAdapter;
  /** Signs in through Kolab's page: a team or an invitation to pick, or `team` to make. Resolves with the team. */
  signIn(ask: SignInAsk): Promise<string>;
  /**
   * In a browser, on the page Kolab sent back to (app/oauth.tsx): finishes the sign-in this tab
   * began before it left for Kolab's page. Resolves with where the person was going, if anywhere;
   * with nothing at all when the page is no answer to a sign-in, as on a phone, always.
   */
  resumeSignIn(): Promise<{ team: string; next?: string } | undefined>;
  /** Signs this phone out: the sign-in is revoked at Kolab and forgotten. */
  signOut(): Promise<{ revoked: boolean }>;
  /**
   * Deletes the person's account at Kolab (konjir_delete_my_account), named `account` as they typed
   * it; then this phone forgets the sign-in, as signing out does, and its app registration, which
   * Kolab deleted with the account. Refused (AccountBlocked, with the teams to deal with first), the
   * phone stays signed in.
   */
  deleteAccount(account: string): Promise<AccountDeleted>;
  /** Moves the sign-in to another of the person's teams. */
  switchTeam(team: string): Promise<void>;
  /**
   * The MCP client for the team the sign-in is in now, connected once and shared; a new one for each
   * team. With `team`, only for that team: TeamChanged if the sign-in has moved on.
   */
  client(team?: string): Promise<Client>;
  /** A sign-in Kolab moved because the person lost the team (removed, left, archived, erased). */
  moved?: { from: string; to?: string };
  clearMoved(): void;
  /** Counts sign-ins on this phone, so what follows one (registering for push) runs again after each. */
  signIns: number;
}

const AuthContext = createContext<Auth | null>(null);

export function useAuth(): Auth {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error('useAuth needs an AuthProvider');
  return auth;
}

/**
 * fetch for Kolab's discovery document and its token and revocation endpoints. In a browser it
 * gives up after 20 s, the answer's body included: a request that stalls there would hold the turn
 * every tab of the app waits for (tab-lock.web.ts). Tokens takes a request that failed for Kolab
 * out of reach, and tries again.
 */
const timedFetch: typeof fetch = (u, init) => {
  if (Platform.OS !== 'web') return fetch(u, init);
  const stalled = new AbortController();
  const timer = setTimeout(() => stalled.abort(), 20_000);
  // The timer outlives the headers, so a body that stalls is cut off too; once the body is read it
  // has nothing left to stop.
  return fetch(u, { ...init, signal: stalled.signal }).catch((e: unknown) => { clearTimeout(timer); throw e; });
};

export function AuthProvider({ children, kv = secureKV, adapter = kolabTeams }: { children: ReactNode; kv?: SecureKV; adapter?: TeamsAdapter }) {
  // The server chosen on this phone, read before anything else; until then, nothing is shown as read.
  const [chosen, setChosen] = useState<string>();
  useEffect(() => {
    let live = true;
    void loadServer().catch(() => defaultServer()).then((u) => { if (live) setChosen(u); });
    return () => { live = false; };
  }, []);
  const url = chosen ?? defaultServer();
  const scheme = [Constants.expoConfig?.scheme].flat()[0] ?? 'com.konjir.konnect';
  // Kolab ended the sign-in: a count, so the same thing twice is seen twice.
  const [ended, setEnded] = useState(0);
  // The kept sign-in names another team than the one shown (a switch that landed late): read it again.
  const [changed, setChanged] = useState(0);
  const [moved, setMoved] = useState<{ from: string; to?: string }>();
  const [signIns, setSignIns] = useState(0);
  const { store, tokens } = useMemo(() => {
    const store = new LoginStore(kv, url);
    let oauth: Promise<KolabOAuth> | undefined;
    const endpoints = () => (oauth ??= discover(url, timedFetch).catch((e) => { oauth = undefined; throw e; }));
    return { store, tokens: new Tokens({ store, endpoints, fetch: timedFetch, lock: (f, waitMs) => tabLock(store.lockName(), f, waitMs), onSignedOut: () => setEnded((n) => n + 1), onTeamMoved: (from, to) => setMoved({ from, to }), onTeamChanged: () => setChanged((n) => n + 1) }) };
  }, [kv, url]);
  // One MCP client per team: its token source is bound to that team, so a request in flight when
  // the sign-in moves never reaches the new team (Tokens' TeamChanged).
  const client = useRef<{ team: string; client: Promise<Client> } | undefined>(undefined);
  const [state, setShown] = useState<{ ready: boolean; who?: Who }>({ ready: false });
  // The team the sign-in is in now, for a caller holding an `auth` from an earlier render (a timer,
  // a request that outlived its screen): client() compares with this, never with that render's team.
  const latestTeam = useRef<string | undefined>(undefined);
  // A sign-in or a change of server under way: each waits for the other to finish, so a sign-in
  // never completes at one server while the app has moved to another.
  const busy = useRef<'signing in' | 'choosing a server' | undefined>(undefined);
  const exclusive = async <T,>(what: 'signing in' | 'choosing a server', f: () => Promise<T>): Promise<T> => {
    if (busy.current) throw new BadServer(`Wait: the app is ${busy.current}.`);
    busy.current = what;
    try { return await f(); } finally { busy.current = undefined; }
  };
  const latestWho = useRef<Who | undefined>(undefined);
  const setState = useCallback((s: { ready: boolean; who?: Who }) => { latestTeam.current = s.who?.team; latestWho.current = s.who; setShown(s); }, []);

  const read = useCallback(async () => ({ ready: true, who: await store.who() }), [store]);
  const reload = useCallback(async () => setState(await read()), [read, setState]);
  useEffect(() => {
    if (chosen === undefined) return;
    let live = true;
    // Sign-ins an earlier build kept per team are revoked and forgotten: one sign-in now.
    void store.takeLegacy().then((old) => { for (const l of old) void tokens.revoke(l); }).catch(() => undefined)
      .then(read).then((s) => { if (live) setState(s); });
    return () => { live = false; };
  }, [chosen, store, tokens, read, setState]);

  const dropClient = useCallback(() => {
    const c = client.current;
    client.current = undefined;
    void c?.client.then((x) => x.close()).catch(() => undefined);
  }, []);
  // The codes of the machines this phone was paired with are the person's, and go with the sign-in however it
  // ends: signing out, deleting the account, leaving the last team (which signs out), or the server ending it.
  const forgetCodes = useCallback(() => forgetPairings(kv).catch(() => undefined), [kv]);
  useEffect(() => { if (ended) { dropClient(); void forgetCodes(); void read().then(setState); } }, [ended, dropClient, forgetCodes, read, setState]);
  // Kolab moved the sign-in (the team was lost): a new client for the new team, and the team shown.
  useEffect(() => { if (moved) { dropClient(); void read().then(setState); } }, [moved, dropClient, read, setState]);
  useEffect(() => { if (changed) { dropClient(); void read().then(setState); } }, [changed, dropClient, read, setState]);
  // Another tab of the app signed out, signed in or moved to another team: this one shows the same.
  // Its refreshing the same sign-in is nothing to show, and no reason to drop a client mid-request.
  useEffect(() => store.watch(() => void store.who().then((now) => {
    const was = latestWho.current;
    if (now?.actor !== was?.actor || now?.team !== was?.team || now?.role !== was?.role) setChanged((n) => n + 1);
  }, () => undefined)), [store]);
  // A browser sent back from Kolab's page into a tab another tab has signed in meanwhile: the
  // answer is still taken out of the address bar, and what this tab kept for it forgotten.
  const signedInNow = state.ready && !!state.who;
  useEffect(() => { if (signedInNow) { try { takeResumed(); } catch { /* an answer nobody waits for */ } } }, [signedInNow]);
  /** What follows Kolab's answer, on a phone and in a browser: the sign-in kept in place of the one before. */
  const keep = useCallback(async (login: Login, redirect: string) => {
    await store.keepClient(login.clientId, redirect);
    // The sign-in this one replaces is ended at Kolab, not left to lapse; nothing refreshes meanwhile.
    await tokens.replace(login);
    dropClient();
    await reload();
    setSignIns((n) => n + 1);
  }, [store, tokens, dropClient, reload]);
  // The sign-in this page load is the second half of, taken up once however often it is asked for.
  const resuming = useRef<Promise<{ team: string; next?: string } | undefined> | undefined>(undefined);
  // Signed out again, the sign-in that was resumed is over: the screen that takes an answer, shown
  // once more, asks afresh, and is never handed the answer of the sign-in before.
  useEffect(() => { if (!signedInNow) resuming.current = undefined; }, [signedInNow]);
  /**
   * A request for the team shown was refused as another team's (TeamChanged): the kept sign-in
   * moved without the app being told. The app shows the kept team again, never stays stuck refusing.
   */
  const resync = useCallback(async () => {
    const who = await store.who();
    if (who?.team !== latestTeam.current) setChanged((n) => n + 1);
  }, [store]);

  const auth: Auth = {
    ready: state.ready, url, adapter, moved, signIns,
    server: {
      isDefault: url === defaultServer(),
      use: (typed) => exclusive('choosing a server', async () => {
        if (Platform.OS === 'web') throw new BadServer('konnect in a browser talks to Konjir\'s Kolab alone. The phone app can use another.');
        if (latestTeam.current) throw new BadServer('Sign out before choosing another server.');
        const next = typed === null ? defaultServer() : serverUrl(typed);
        if (next === url) return;
        // A Kolab answers there, with the sign-in konnect needs, or the choice isn't kept.
        try { await discover(next); } catch (e) {
          throw new BadServer(`No Kolab answered at ${new URL(next).host}: ${e instanceof Error ? e.message : String(e)}`);
        }
        if (latestTeam.current) throw new BadServer('Sign out before choosing another server.');
        await saveServer(next);
        // Signed out here, so nothing to drop but a client; the new server's own sign-in, if this phone
        // kept one there before, is read when its store is.
        dropClient();
        // A link opened while signed out was meant for the server shown then, not this one.
        takePending();
        setChosen(next);
      }),
    },
    clearMoved: () => setMoved(undefined),
    current: state.who,
    teams: state.who ? [state.who] : [],
    signIn: (ask) => exclusive('signing in', async () => {
      const clientName = `konnect (${appExtra().variant})`;
      // A registration Kolab no longer knows is forgotten before Kolab's page opens (signIn asks),
      // and a new one is kept before it opens, so closing the page keeps it.
      const variant = appExtra().variant;
      const redirect = redirectFor(variant, scheme);
      const next = peekPending();
      const opts = { url, scheme, variant, ask, clientName, onClientGone: () => store.forgetClient(), onRegistered: (id: string) => store.keepClient(id, redirect), ...(next ? { next } : {}) };
      const kept = await store.client(redirect);
      let login;
      try {
        login = await signInWith({ ...opts, clientId: kept });
      } catch (e) {
        // Kolab refused the registration all the same (invalid_client): register again, once.
        // Cancelling the sheet, or any other failure, keeps the registration.
        if (!kept || !(e instanceof InvalidClient)) throw e;
        await store.forgetClient();
        login = await signInWith(opts);
      }
      await keep(login, redirect);
      return login.team;
    }),
    resumeSignIn: () => (resuming.current ??= exclusive('signing in', async () => {
      const back = takeResumed();
      if (!back) return undefined;
      // Begun at the server this tab shows, or it is no sign-in of this page's.
      if (back.url !== url) throw new BadServer('The sign-in that came back was begun at another server: start again.');
      let login;
      try {
        login = await resumeSignIn(back);
      } catch (e) {
        // Kolab no longer knows the registration: forgotten, so the next sign-in registers again.
        if (e instanceof InvalidClient) await store.forgetClient().catch(() => undefined);
        throw e;
      }
      await keep(login, back.redirectUri);
      return { team: login.team, ...(back.next ? { next: back.next } : {}) };
    })),
    signOut: async () => {
      // The phone stops hearing from Kolab before its sign-in ends (S4; a Kolab without push refuses, and that's fine).
      // Only Konjir's Kolab was ever given the push token (PushManager), so only it is told to forget it.
      const token = url === defaultServer() ? await Storage.getItem(PUSH_TOKEN_KEY).catch(() => null) : null;
      if (token && state.who) await auth.client().then((c) => unregisterDevice(c, token)).catch(() => undefined);
      dropClient();
      await forgetCodes();
      const r = await tokens.signOut();
      await reload();
      return r;
    },
    deleteAccount: async (account) => {
      const deleted = await deleteAccount(await auth.client(), account);
      // Kolab ended every sign-in and forgot every device already: the phone forgets its own, as
      // signing out does (whose revoke Kolab no longer needs), and the registration Kolab deleted.
      dropClient();
      await forgetCodes();
      await tokens.signOut().catch(() => undefined);
      await store.forgetClient().catch(() => undefined);
      await reload();
      return deleted;
    },
    switchTeam: async (team) => {
      if (!state.who || team === state.who.team) return;
      try {
        await tokens.switchTeam(team, async (accessToken) => {
          const c = await teamClient(url, { token: async () => accessToken, renew: async () => accessToken });
          try { return await adapter.switchTo(c, team); } finally { await c.close().catch(() => undefined); }
        });
      } catch (e) {
        // Kolab moved the sign-in, and its new token is still on the way (Unreachable): the switch
        // is done, and the token comes with the refresh going on in the background. Otherwise it failed.
        if (!(e instanceof Unreachable) || (await store.who())?.team !== team) throw e;
      }
      dropClient();
      await reload();
    },
    client: (asked) => {
      // Always the team the sign-in is in now. A caller that asks for another (it started before a
      // switch) gets TeamChanged, and the client in use is left alone.
      const team = latestTeam.current ?? '';
      if (asked !== undefined && asked !== team) return Promise.reject(new TeamChanged(`asked for ${asked}, but the sign-in is in ${team || 'no team'}`));
      if (!client.current || client.current.team !== team) {
        dropClient();
        const caught = (e: unknown): never => { if (e instanceof TeamChanged) void resync(); throw e; };
        const c = teamClient(url, { token: () => tokens.accessToken(team).catch(caught), renew: (refused) => tokens.renew(refused, team).catch(caught) });
        const entry = { team, client: c };
        c.catch(() => { if (client.current === entry) client.current = undefined; });
        client.current = entry;
      }
      return client.current.client;
    },
  };
  return <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>;
}
