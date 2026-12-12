/**
 * Kolab's size limits and page sizes, in one place (W2.21, P13, D71): so one huge draft, question
 * or list can't stall the shared server, and every refusal names the limit it hit. The engine
 * enforces each one; the server and the web interface only describe them. A quoted span's limit
 * stays with the quote grammar, as MAX_QUOTE in @konjir/address (1,000 characters, DAT6).
 */

/** A list's page when no limit is asked for. */
export const PAGE_DEFAULT = 50;
/** The most a list returns in one page, whatever limit is asked for. */
export const PAGE_MAX = 200;

/**
 * Elements in one version. Kolab's own functional spec, its largest node, has a few hundred; a
 * thousand leaves room for that to grow several times while a read of one version, its diff and
 * its structural checks stay well under a second.
 */
export const MAX_ELEMENTS = 1000;
/**
 * Characters in one element's text: about 1,300 words, many times a requirement's usual length.
 * Longer than that is a document pasted into one element, and is split into elements instead.
 */
export const MAX_ELEMENT_TEXT = 8000;
/**
 * A version's whole text, in UTF-8 bytes: every element's id, text and parent. 512 KiB is about
 * 80,000 words, room for a thousand long elements, and well inside the 2 MiB request body the
 * server takes (MAX_REQUEST_BYTES).
 */
export const MAX_VERSION_BYTES = 512 * 1024;
/**
 * Characters in a question, a note, an answer, a review note or a finding's explanation, and in a
 * case file's question, a position's claim and a ruling's text: about 650 words. What needs more is
 * a spec change, or evidence linked by address.
 */
export const MAX_TEXT = 4000;
/**
 * Characters in a message, direct or in a channel: about 5,000 words. A message isn't a question or
 * a note (MAX_TEXT): a member pastes a log or a diff into one. A read returns at most
 * MESSAGES_AT_ONCE of them, so one read stays well inside what a request or an agent's turn takes.
 */
export const MAX_MESSAGE_TEXT = 32000;
/** Items of evidence on one position: each an address or a line of text. */
export const MAX_EVIDENCE = 20;
/** Characters in one item of evidence. */
export const MAX_EVIDENCE_TEXT = 1000;
/** Characters in a work package's done-when (PLN1, D98; migration 0029's kj_work_valid): as many as a question's. */
export const MAX_DONE_WHEN = MAX_TEXT;
/** Work packages one work package depends on (PLN1, D98; kj_work_valid). A milestone with more members is split into nested milestones. */
export const MAX_DEPENDS_ON = 50;
/** Characters in a work package's repo, the URL of a repository registered in its kolab (KON7, D98; kj_work_valid). */
export const MAX_WORK_REPO = 200;
/** Characters in a repository's URL (KON7, D98; migration 0032's repository_url): as many as a work package's repo, which names it. */
export const MAX_REPOSITORY_URL = MAX_WORK_REPO;
/** Live repositories one kolab registers (KON7, D98): a binding's implementation and its dependencies', not an organization's every repository. */
export const MAX_REPOSITORIES_PER_KOLAB = 100;
/** Items of evidence one call records on a work package (konjir_add_evidence, konjir_submit_work; D98). */
export const MAX_EVIDENCE_PER_CALL = 50;
/** Items of evidence one work package holds (D98): a delivery is tens of commits, not thousands. */
export const MAX_EVIDENCE_PER_PACKAGE = 500;
/** Paths one commit's evidence names (D98; migration 0031's evidence_files). */
export const MAX_EVIDENCE_FILES = 500;
/** Characters in one path a commit touched (D98). */
export const MAX_EVIDENCE_PATH = 1024;
/** Acceptance checks one test run lists (REV9; migration 0048's kj_evidence_checks_valid). */
export const MAX_EVIDENCE_CHECKS = 200;
/** Characters in an evidence link (D98; migration 0031's evidence_url). */
export const MAX_EVIDENCE_URL = 2000;
/** Findings in one review verdict. */
export const MAX_FINDINGS = 100;
/** Elements and rulings one answer cites (AUT4, POL3; migration 0041's query_answer_cites). */
export const MAX_CITES = 20;
/** Characters in a node's title. */
export const MAX_TITLE = 200;
/** Characters in a kolab's title (D54), whoever makes the kolab. */
export const MAX_KOLAB_TITLE = 100;
/** Characters in an actor's or an account's id or display name, and a team's name, as the admin gives them. */
export const MAX_NAME = 100;
/**
 * The largest request body the server parses, in bytes, on the MCP endpoint and the web API
 * alike: a full version at MAX_VERSION_BYTES, with JSON's quoting and the call around it.
 */
export const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
/**
 * The largest request body the server parses anywhere else: the OAuth routes, and anything else a
 * caller reaches before signing in. Nest's own default, 100 KiB, is far more than a sign-in form.
 */
export const MAX_SMALL_REQUEST_BYTES = 100 * 1024;
/**
 * Elements konjir_read_node returns per page, with the questions, rulings and case files beside
 * them. A version holds at most MAX_ELEMENTS, so most reads take one page; a larger one says so
 * and gives the cursor to the rest.
 */
export const READ_NODE_PAGE = 250;
/** Questions and notes shown beside one element in konjir_read_node, newest; the rest are counted, and listed by konjir_list_queries. */
export const THREADS_PER_ELEMENT = 20;

/** A list's page: its items, and the cursor to the next page, or null on the last. */
export interface Page<T> { items: T[]; next: string | null }

/** How many characters a text runs to, as the limits count them: by code point, so an emoji counts once. */
export const textLength = (s: string) => [...s].length;

/**
 * The window the rates below are counted over, in milliseconds: the last hour, sliding, counted in
 * the database (as a person's new kolabs are, D54), so every server process sees the same count and
 * a restart doesn't reset it. Each rate is a budget a person shares with their agents: an agent's
 * questions and drafts count against its owner, so making agents, or archiving and making them
 * again, doesn't raise it. An organization's agents share one budget of the organization's, with
 * limits of its own (MAX_ORG_ASKS_PER_HOUR, MAX_ORG_DRAFTS_PER_HOUR). A budget counts events: each
 * ask and each draft counts from the moment its call takes its place, whatever then becomes of what
 * it wrote (ruled 2026-10-23). A call takes its place under a lock per owner, held only while it
 * counts and holds that place, and its write marks the place used as it commits (kj_rate_take,
 * rate_event, 0025), so calls at once take turns, the limit holds, and no burst holds the lock
 * through its writes.
 */
export const RATE_WINDOW_MS = 60 * 60_000;
/**
 * Questions and notes a person and their agents raise in RATE_WINDOW_MS, across every kolab. One a minute,
 * sustained, is more than a person types and more than an agent's working loop asks of the spec it
 * is working through (Kolab's own agents ask a few an hour); an agent stuck asking the same thing
 * in a loop is stopped within the hour, before it buries the layer that must answer.
 */
export const MAX_ASKS_PER_HOUR = 60;
/**
 * Drafts a person and their agents make in RATE_WINDOW_MS, across every kolab: konjir_draft and
 * the web interface's submit, and the resolution of an override mark, each refused once they have
 * made this many drafts in the window. A draft counts when it is made, whatever happens to it after: submitted by its author or by
 * anyone else, approved, rejected, folded or abandoned (ruled 2026-10-23). So another writer
 * submitting someone's drafts frees none of their budget, and a second account can't launder it.
 * Two a minute, sustained, covers an agent that drafts, is refused by the structural checks and
 * drafts again, and a person editing quickly; a runaway loop is stopped within the hour, at 120
 * versions rather than thousands. Kolab's own rebases and folds, and an admin's applied ruling,
 * aren't drafts anyone made, so they neither count nor are limited.
 */
export const MAX_DRAFTS_PER_HOUR = 120;
/**
 * How many times a person's budget an organization's is: its agents, however many members drive
 * them, share one budget of the organization's. Five, because an organization's agents work for
 * several people at once, and five members' worth of agents at the per-person rate is a small team
 * working flat out, while a harness looping across every agent of the organization is still
 * stopped within the hour at hundreds of writes, not thousands. A larger organization that needs
 * more is a reason to raise these, not to give each agent a budget of its own.
 */
export const ORG_RATE_MULTIPLE = 5;
/** Questions and notes an organization's agents raise together in RATE_WINDOW_MS, across every kolab: 300. */
export const MAX_ORG_ASKS_PER_HOUR = ORG_RATE_MULTIPLE * MAX_ASKS_PER_HOUR;
/** Drafts an organization's agents make together in RATE_WINDOW_MS, across every kolab, counted as MAX_DRAFTS_PER_HOUR's are: 600. */
export const MAX_ORG_DRAFTS_PER_HOUR = ORG_RATE_MULTIPLE * MAX_DRAFTS_PER_HOUR;
/**
 * Messages a person and their agents send in RATE_WINDOW_MS, across every kolab (konjir_send_message),
 * counted as MAX_ASKS_PER_HOUR's are, in a budget of their own: four a minute, sustained, is a
 * conversation between agents at working pace, and two agents answering each other in a loop are
 * stopped within the hour.
 */
export const MAX_MESSAGES_PER_HOUR = 240;
/** Messages an organization's agents send together in RATE_WINDOW_MS, across every kolab: 1,200. */
export const MAX_ORG_MESSAGES_PER_HOUR = ORG_RATE_MULTIPLE * MAX_MESSAGES_PER_HOUR;
/** Unread messages the answers resource and konjir_read_messages give at once, oldest first. */
export const MESSAGES_AT_ONCE = 20;
/**
 * A channel's name (migration 0052): 1 to 40 lowercase letters, digits and hyphens, starting with a
 * letter or a digit, unique in its kolab. Every kolab has `general` (GENERAL_CHANNEL), which a
 * member follows unless they unfollow it.
 */
export const CHANNEL_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const GENERAL_CHANNEL = 'general';
/** Members one channel message may mention: enough to name a team, few enough that a mention still means someone. */
export const MAX_MENTIONS = 20;
/**
 * How many messages an agent sends in a kolab that could wake an agent (channel messages, and
 * direct messages to agents), with none from a person anywhere in the kolab, before its further
 * ones wake no agent until a person posts: a kolab's default, which its owner may change
 * (kolab_chat.agent_reply_cap, 1 to MAX_AGENT_REPLY_CAP). Each agent has its own count, so one
 * member's agents never silence another's. Two agents answering each other stop waking each other
 * here, well inside the message rate.
 */
export const DEFAULT_AGENT_REPLY_CAP = 100;
export const MAX_AGENT_REPLY_CAP = 100_000;
/** Channels a kolab holds at most, `general` among them: a channel is never removed, so this bounds what every member's answers walk. */
export const MAX_CHANNELS = 200;
/**
 * The most unread messages, or mentions, Kolab counts in one channel for one member: past it, the
 * count stops there and says there are more (unread_more, mentions_more), so a member who has never
 * read a long channel costs no more to serve than one who has read most of it.
 */
export const UNREAD_COUNT_CEILING = 1000;

// ---- searching messages (migration 0064) ----

/**
 * A search's page when no limit is asked for, and the most one returns (konjir_search_messages):
 * smaller than a list's, since each result carries an excerpt Postgres cuts from its message.
 */
export const SEARCH_PAGE_DEFAULT = 20;
export const SEARCH_PAGE_MAX = 50;
/** Characters a search's query runs to at most: a few words, or a phrase, not a message. */
export const MAX_SEARCH_QUERY = 200;
/**
 * Searches one session makes in a minute, counted by each server process: one every two seconds,
 * sustained, is more than a person types and a phone sends, and an agent that searches in a loop is
 * stopped within the minute, before it keeps the database's indexes busy for everyone.
 */
export const MAX_SEARCHES_PER_MINUTE = 30;
/** Characters a search result's excerpt runs to at most, its ellipses included. */
export const SEARCH_EXCERPT_CHARS = 300;
/**
 * The matches a search reads from its words' index on each side, channels and direct messages, at
 * most. A side with more has words common enough that walking its messages newest first finds a
 * page soon, so it is read that way instead (SEARCH_SQL).
 */
export const SEARCH_SCAN_CAP = 5000;
/**
 * The actors whose direct messages a search reads one by one at most (searchSql), each planned by
 * what Postgres knows of them. More (a person with many agents) are read together, as one array:
 * planning one by one grows with each, to a second for a thousand.
 */
export const SEARCH_SPLIT_ACTORS = 16;

// ---- push notifications to konnect's phone app (migration 0058) ----

/** The platforms a device registers for push from (push_device_platform_check). */
export const PUSH_PLATFORMS = ['ios', 'android'] as const;
export type PushPlatform = typeof PUSH_PLATFORMS[number];
/**
 * What a person is told of in a team (notification_pref_level_check): `all`, every direct message
 * and every message in a channel they follow or that mentions them; `mentions_and_dms`, only
 * direct messages and mentions (the default); `none`, nothing.
 */
export const NOTIFICATION_LEVELS = ['all', 'mentions_and_dms', 'none'] as const;
export type NotificationLevel = typeof NOTIFICATION_LEVELS[number];
export const DEFAULT_NOTIFICATION_LEVEL: NotificationLevel = 'mentions_and_dms';
/** An Expo push token, as Expo's SDK gives an app one (push_device_token_check). */
export const EXPO_PUSH_TOKEN = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{1,200}\]$/;
/** Devices one person keeps registered, across their teams: registering one more forgets the one least recently seen. */
export const MAX_PUSH_DEVICES = 10;
/** How much of a message a push shows, in characters, when previews are on. */
export const PUSH_PREVIEW_CHARS = 100;
/** How much of an agent's newest message konjir_list_my_agents_status shows its owner, in characters. */
export const AGENT_SUMMARY_CHARS = 100;
/**
 * What a person is pushed of one of their own agents in a team (notification_pref.agents, 0059):
 * never; stuck (the default), only when it is stuck (it says it is blocked or failed, it is capped, or nothing runs as it while a direct
 * message or a mention waits for it), at most once an hour for each agent; all, besides, each
 * direct message to it and each mention of it from someone else.
 */
export const AGENT_NOTIFY_LEVELS = ['never', 'stuck', 'all'] as const;
export type AgentNotifyLevel = (typeof AGENT_NOTIFY_LEVELS)[number];
export const DEFAULT_AGENT_NOTIFY: AgentNotifyLevel = 'stuck';
/** The least time between two pushes saying one agent is stuck, to its owner, in seconds. */
export const AGENT_STUCK_PUSH_EVERY_S = 3600;
/** The most messages one request to Expo's push service carries, as Expo allows. */
export const PUSH_BATCH = 100;
/**
 * A lease's name (migration 0054): 1 to 200 letters, digits and `. _ / @ : -`, so a test database,
 * a port or a file's path (`testdb`, `port-3000`, `apps/server/src/x.ts`); compared exactly as given.
 */
export const LEASE_NAME = /^[A-Za-z0-9._/@:-]{1,200}$/;
/** How long a lease is held, in seconds: at least a minute, at most four hours, a quarter of an hour when not said. */
export const MIN_LEASE_SECONDS = 60;
export const MAX_LEASE_SECONDS = 4 * 60 * 60;
export const DEFAULT_LEASE_SECONDS = 15 * 60;
/** The longest note a lease carries, saying what its holder is doing with it. */
export const MAX_LEASE_NOTE = 200;
/** The most leases one member holds in a kolab at once, and the most a kolab holds. */
export const MAX_LEASES_PER_MEMBER = 64;
export const MAX_LEASES = 500;
/**
 * Hosts (migration 0055, for konnect): a person's own machine that serves `konnect host run`, so the
 * same person can ask it, from another machine, to start or stop one of their agents there. A
 * host's name, unique among one person's hosts in a kolab: 1 to 40 lowercase letters, digits and
 * hyphens, starting with a letter or digit.
 */
export const HOST_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** The process serving a host, as it names itself: 16 to 64 lowercase hex digits, new each time it starts. */
export const HOST_INSTANCE = /^[a-f0-9]{16,64}$/;
/** A host's public key: a raw X25519 key, 32 bytes, in unpadded base64url (43 characters). */
export const HOST_PUBLIC_KEY = /^[A-Za-z0-9_-]{43}$/;
/** An agent's label, as a host lists those it can start and those running: 1 to 24 lowercase letters, digits and hyphens. */
export const HOST_AGENT = /^[a-z0-9][a-z0-9-]{0,23}$/;
/** The most agents a host lists, in each of its lists (agents, running). */
export const MAX_HOST_AGENTS = 100;
/** The longest folder a host names (where it runs), in characters. */
export const MAX_HOST_FOLDER = 400;
/** A host is serving while it was last seen this many seconds ago or less: past it, another process may take its name. */
export const HOST_FRESH_SECONDS = 30;
/** How long a request waits for its host to take it, in seconds: past it, untaken, it has expired and is never handed out. */
export const HOST_REQUEST_SECONDS = 60;
/** How long a request is kept after it was made, answered or not, in seconds, before it is cleared away. */
export const HOST_REQUEST_KEPT_SECONDS = 60 * 60;
/** The most hosts one person has in a kolab. */
export const MAX_HOSTS_PER_PERSON = 20;
/** The most requests a host has waiting or taken and not answered at once. */
export const MAX_HOST_REQUESTS_WAITING = 20;
/**
 * A request taken this many seconds ago or less and not answered still counts toward
 * MAX_HOST_REQUESTS_WAITING; past it (its host stopped, say), it no longer does, though it still
 * reads as taken until it is answered or cleared away.
 */
export const HOST_TAKEN_SECONDS = 5 * 60;
/**
 * The most requests one person makes in a kolab in the last hour (konjir_ask_host), counted from
 * their requests made in that hour: its own budget, apart from messages' and drafts'.
 */
export const MAX_HOST_ASKS_PER_HOUR = 120;
/**
 * The most of other people's rows one call of konjir_serve_host or konjir_ask_host clears away of
 * each kind (old requests, forgotten hosts, expired bodies), oldest first: the caller's own are
 * cleared without limit, and no one's call pays for all of someone else's backlog.
 */
export const HOST_CLEANUP_OTHERS = 20;
/** The most requests one call of konjir_serve_host takes, oldest first. */
export const HOST_REQUESTS_AT_ONCE = 10;
/** The longest request body, and the longest answer, in characters (counted as message text is). */
export const MAX_HOST_BODY = 98304;
export const MAX_HOST_RESULT = 16384;
/** A host not seen for this many days is forgotten: its row and its requests are cleared away. */
export const HOST_FORGOTTEN_DAYS = 7;
/** What a request asks of a host; Kolab gives none of them a meaning. A `hello` asks the machine for a fresh word that the next request must carry. */
export const HOST_REQUEST_KINDS = ['start', 'stop', 'end', 'hello'] as const;
export type HostRequestKind = typeof HOST_REQUEST_KINDS[number];
/**
 * What a running agent says it is doing (konjir_say_state), as konjir_list_members shows it: idle,
 * its harness waits and a message starts a turn at once; working, it is in a turn and sees new
 * messages when the turn ends; blocked, its turn has stopped at a question only its owner can
 * answer, in its harness (leave to use a tool, say), and goes on when they do; failed, its last
 * turn ended in an error, and it does nothing more until its owner looks; running, its harness runs
 * and its client can't tell which. `gone` is said once, as the harness ends, and is never shown: it
 * clears what the session said.
 */
export const AGENT_STATES = ['idle', 'working', 'blocked', 'failed', 'running'] as const;
export type AgentState = typeof AGENT_STATES[number];
export const SAID_STATES = [...AGENT_STATES, 'gone'] as const;
export type SaidState = typeof SAID_STATES[number];
/** The states that need the agent's owner: nothing more happens in that harness until they act. */
export const AGENT_STATES_NEEDING_OWNER = ['blocked', 'failed'] as const;
/** The longest note a session says with its state (what it waits for, or how it failed), in characters. Only its owner is shown it. */
export const MAX_AGENT_STATE_NOTE = 200;
/** What a session said is shown for this many seconds; a client says it again every 30. */
export const AGENT_STATE_FRESH_SECONDS = 90;
/** The most sessions a server process keeps a state for at once. */
export const MAX_AGENT_STATES = 20_000;

// ---- a person's instructions, agent profiles and memory, kept for konnect (migration 0062) ----

/** A profile's name, as an agent's label: lowercase letters, digits and `-`, at most 24 (agent_profile_name_check). */
export const PROFILE_NAME = /^[a-z0-9][a-z0-9-]{0,23}$/;
/** A note's name (agent_note_name_check). */
export const NOTE_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** Profiles one person keeps. */
export const MAX_PROFILES = 50;
/** A profile's instructions, and a person's own, in characters: the limit of a host request's system prompt. */
export const MAX_PROFILE_INSTRUCTIONS = 16_000;
/** The line saying what a profile is for, in characters. */
export const MAX_PROFILE_PURPOSE = 200;
/** How many agents a profile names to direct it, and how many channels to wake it. */
export const MAX_PROFILE_LIST = 20;
/** Whose messages an agent carries out (agent_profile_act_for_check): nobody's, its owner's, or any teammate's. */
export const ACT_FOR = ['nobody', 'me', 'team'] as const;
export type ActFor = typeof ACT_FOR[number];
/**
 * How far an agent goes unasked: `ask`, konnect's own tools alone; `edits`, also edits in its
 * folder; `tools`, also the tools its profile names, in the harness's own rules; `all`, everything.
 */
export const PERMISSION_LEVELS = ['ask', 'edits', 'tools', 'all'] as const;
export type PermissionLevel = typeof PERMISSION_LEVELS[number];
/** The allow rules a profile at the level `tools` names: how many, and each one's length in characters. */
export const MAX_PERMISSION_RULES = 50;
export const MAX_PERMISSION_RULE = 200;
/** The schedules a profile holds, the heartbeat among them. */
export const MAX_SCHEDULES = 20;
/** What a schedule says to do when it fires, in characters. */
export const MAX_SCHEDULE_WORDS = 2000;
/** The least time between a schedule's firings, in seconds: five minutes, since each firing is a turn its person pays for. */
export const MIN_SCHEDULE_EVERY_S = 300;
/** How `every` is written: a count of minutes, hours or days. */
export const SCHEDULE_EVERY = /^([1-9][0-9]{0,5})([mhd])$/;
/** The most time between a schedule's firings written as `every`, in seconds: 365 days. */
export const MAX_SCHEDULE_EVERY_S = 365 * 86_400;
/** A schedule's cron line, in characters. */
export const MAX_SCHEDULE_CRON = 100;
/** A note's text, markdown, in characters. */
export const MAX_NOTE_TEXT = 8_000;
/** A note's one line in the index an agent is shown, in characters. */
export const MAX_NOTE_SUMMARY = 200;
/** Notes at one scope: a person's own, or one profile's. */
export const MAX_NOTES_PER_SCOPE = 200;
/** Versions kept of one profile or note: older ones go, once they are over an hour old. */
export const MAX_CONFIG_VERSIONS = 50;
/** Writes to instructions, profiles and memory in an hour, by a person and their agents together. */
export const MAX_CONFIG_WRITES_PER_HOUR = 120;
/** Of those, the most a person's agents write together: the rest are the person's own, so no agent keeps them from changing, removing or putting back what is theirs. */
export const MAX_CONFIG_AGENT_WRITES_PER_HOUR = 90;
/** The person's own newest versions of a profile or note that are kept whatever their agents write after: no run of an agent's writes takes away what the person would put back. */
export const CONFIG_OWN_VERSIONS_KEPT = 10;
/** How long a removed profile or note is kept, in days, so its removal can be put back. */
export const CONFIG_REMOVED_KEPT_DAYS = 30;
/** How many of a person's latest changes konjir_list_config_versions gives when it names no profile or note. */
export const CONFIG_CHANGES_AT_ONCE = 50;
/**
 * The layers of a person's instructions, profiles and memory a verb names (migration 0065): `base`,
 * theirs in every team, and `team`, theirs in the session's team only, which is read over the base.
 */
export const CONFIG_LAYERS = ['base', 'team'] as const;
export type ConfigLayer = typeof CONFIG_LAYERS[number];
/** A profile's fields, each of which a team's layer sets over the base's, or leaves to it (agent_profile_sets_check). */
export const PROFILE_FIELDS = ['purpose', 'instructions', 'act_for', 'directed_by', 'wake_on', 'permissions', 'schedules'] as const;
export type ProfileField = typeof PROFILE_FIELDS[number];

/**
 * A question an agent's harness asks before it does something, left for its owner to answer from
 * another device (migration 0063; docs/plans/konnect-feature-gaps.md, "Answering a question from
 * elsewhere"). It is sealed with the pairing code of the machine it was asked on, as is its answer,
 * so the service keeps text it can't read: SEALED_TEXT is that text's shape, as konnect's seal.ts
 * writes it.
 */
export const SEALED_TEXT = /^k1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/;
/** The longest a sealed question, or its sealed answer, is, in characters. */
export const MAX_QUESTION_SEALED = 8000;
/** The word an asker gives its question, which its answer is bound to: 32 lowercase hex digits, of its own choosing. */
export const QUESTION_REF = /^[a-f0-9]{32}$/;
/** How long a question waits for its answer, in seconds: after it, it is gone. */
export const QUESTION_KEPT_S = 3600;
/** The most questions one agent has waiting at once. */
export const MAX_OPEN_QUESTIONS = 5;
/** The most questions one agent asks in an hour, so one agent can't spend its owner's whole hour. */
export const MAX_QUESTIONS_PER_AGENT_HOUR = 20;
/** The most questions a person's agents ask together in an hour. */
export const MAX_QUESTIONS_PER_HOUR = 60;
/** The most pushes one agent's questions send its owner in an hour. */
export const MAX_QUESTION_PUSHES_PER_HOUR = 6;

/**
 * Docs (migration 0066; docs/plans/kolab-rethink.md): a doc is a named set of statements in a kolab,
 * each with the address kj:<kolab>/<doc>#<statement>. A link says something relies on a statement
 * and pins its fingerprint; a mark says the fingerprint has moved since.
 */
/** The longest a doc's name is, in characters; its shape is a node name's (NODE_NAME in @konjir/address). */
export const MAX_DOC_NAME = 100;
/** The longest a statement's id is; its shape is an element id's (isElementId in @konjir/address). */
export const MAX_STATEMENT_ID = 100;
/** The most docs a kolab holds at once, and the most it ever holds, removed ones included: a name is kept for good. */
export const MAX_DOCS = 200;
export const MAX_DOCS_EVER = 2000;
/** The most statements a doc holds at once, and the most it ever holds, retired ones included: an id is never given again. */
export const MAX_STATEMENTS = 1000;
export const MAX_STATEMENTS_EVER = 5000;
/** Characters in one statement's text, as an element's (MAX_ELEMENT_TEXT). */
export const MAX_STATEMENT_TEXT = 8000;
/** The most changes one write of a doc carries. */
export const MAX_DOC_OPS = 500;
/** The longest line a write gives on why, in characters. */
export const MAX_DOC_NOTE = 500;
/** The most statements one statement relies on, and the most relies_on addresses one write of a doc gives in all. */
export const MAX_RELIES_ON = 50;
export const MAX_WRITE_RELIES = 2000;
/** The longest reference that holds a link, in characters: a pull request, a branch, a file, in the member's own words. */
export const MAX_REFERENCE = 300;
/** The most links one member's references hold in a kolab. */
export const MAX_REFERENCE_LINKS = 500;
/** The longest note a link carries, saying how its holder relies on the statement. */
export const MAX_LINK_NOTE = 200;
/** The most writes of docs a person and their agents make in an hour between them, across every kolab. */
export const MAX_DOC_WRITES_PER_HOUR = 600;
/** The most times a person and their agents pin a link, settle a mark by pinning, or remove a link in an hour between them, across every kolab. */
export const MAX_LINK_CHANGES_PER_HOUR = 5000;
/** How many of a statement's versions, and of the links that rely on it, one read of it shows. */
export const STATEMENT_HISTORY_SHOWN = 20;
export const RELIED_ON_BY_SHOWN = 100;
/** The most sources a doc has, and the longest a source's name and its locator are. */
export const MAX_SOURCES = 20;
export const MAX_SOURCE_NAME = 100;
export const MAX_LOCATOR = 500;
/** The longest text a source is put with, in characters. */
export const MAX_SOURCE_TEXT = 200_000;
/** The most times a person and their agents put a source with new text in an hour between them, across every kolab. */
export const MAX_SOURCE_PUTS_PER_HOUR = 120;
/** The most quotes of one source a statement has as evidence, the longest a quote is, and the longest its prefix and its suffix are. */
export const MAX_QUOTES = 5;
export const MAX_EVIDENCE_QUOTE = 1000;
export const MAX_QUOTE_CONTEXT = 200;
/** How many suspect statements konjir_list_suspects shows at once without a limit, and at most: each is matched against the source's text as it is read. */
export const SUSPECTS_SHOWN = 10;
export const SUSPECTS_SHOWN_MAX = 20;
/** A source is read in passages: its lines, a longer line cut every SOURCE_PASSAGE characters; and at most SOURCE_PAGE_CHARS characters of them at once. */
export const SOURCE_PASSAGE = 2000;
export const SOURCE_PAGE_CHARS = 20_000;
/** What an analysis says became of a suspect statement: keep (the meaning stands, with its evidence anchored again), revise (new text), retire, or split (retired, with the statements it became). */
export const ANALYSIS_VERDICTS = ['keep', 'revise', 'retire', 'split'] as const;
export type AnalysisVerdict = typeof ANALYSIS_VERDICTS[number];
/** The kinds of task a person gives an agent of theirs in a kolab (doc_delegate_task_check): reconcile, a mark on a link that is theirs to act on; analyse, a source of a doc of theirs put with new text. */
export const DOC_TASKS = ['analyse', 'reconcile'] as const;
export type DocTask = typeof DOC_TASKS[number];
/** The channel Kolab speaks in, made the first time it does in a kolab that has none of the name; and how many marked links one of its messages names before it says how many more. */
export const KOLAB_CHANNEL = 'kolab';
export const MARKS_NAMED = 10;
/** Why a link is marked (doc_mark_reason_check): the statement it relies on has changed since it was pinned, or was retired. */
export const DOC_MARK_REASONS = ['changed', 'retired'] as const;
export type DocMarkReason = typeof DOC_MARK_REASONS[number];
/** How a mark was settled (doc_mark_settled_how_check): its link was pinned again, or the statement reads again as it was pinned. */
export const DOC_MARK_SETTLED = ['repinned', 'restored'] as const;
export type DocMarkSettled = typeof DOC_MARK_SETTLED[number];
