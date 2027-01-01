/**
 * The Admin Panel's structure (CCB-S6-035): seven groups and Home, every page with its one
 * address, the one line that says what it is for, and every address it had before.
 *
 * This table is the only place a page is declared. The sidebar, the page head, the search
 * index and the redirects from old addresses are all read from it, so a page cannot be in
 * one of them and missing from another.
 *
 * Pure data and pure functions: nothing here imports the server.
 */

export type GroupId =
  | 'character'
  | 'conversation'
  | 'abilities'
  | 'publishing'
  | 'moderation'
  | 'engine'
  | 'system';

export interface PanelTab {
  /** Unique within the page. */
  id: string;
  label: string;
  href: string;
}

export interface PanelPage {
  /** `group:page`, or `home`. What a view passes as `active`. */
  id: string;
  group: GroupId | 'home';
  label: string;
  href: string;
  /** One line: what the page is for. */
  purpose: string;
  /** Views of one page, when it has more than one. The first is the page's own address. */
  tabs?: PanelTab[];
}

export interface PanelGroup {
  id: GroupId;
  label: string;
  /** The line under the group's name in the sidebar. */
  sub: string;
  /** SVG path data, 24 x 24, stroked. */
  icon: string;
  pages: PanelPage[];
}

export const HOME: PanelPage = {
  id: 'home',
  group: 'home',
  label: 'Home',
  href: '/home',
  purpose: 'What needs you, and how she is doing.',
};

export const HOME_ICON = 'M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z';

function p(
  group: GroupId,
  slug: string,
  label: string,
  purpose: string,
  tabs?: [string, string, string][],
): PanelPage {
  const href = slug === '' ? `/${group}` : `/${group}/${slug}`;
  return {
    id: `${group}:${slug === '' ? 'all' : slug}`,
    group,
    label,
    href,
    purpose,
    ...(tabs ? { tabs: tabs.map(([id, tabLabel, tabHref]) => ({ id, label: tabLabel, href: tabHref })) } : {}),
  };
}

export const GROUPS: PanelGroup[] = [
  {
    id: 'character',
    label: 'Character',
    sub: 'Who she is',
    icon: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5',
    pages: [
      p('character', 'personality', 'Personality', 'Her character, and how strongly it shows.'),
      p('character', 'moods', 'Moods', 'What colours her voice for an evening, who asked for it, and which moods there are.'),
      p('character', 'voice', 'Voice and texts', 'The sentences she says in fixed situations, per language.'),
      p(
        'character',
        'about',
        'About herself',
        'What she says about herself when a member asks: where she runs, and where to find her.',
      ),
      p('character', 'language', 'Language', 'Which language she answers in.'),
      p(
        'character',
        'limits',
        'Limits and help',
        'Where she jokes, where she is serious, where she says no, and who can really help.',
        [
          ['topics', 'Topics', '/character/limits'],
          ['contacts', 'Help contacts', '/character/limits/contacts'],
          ['try', 'Try it', '/character/limits/try'],
        ],
      ),
      p('character', 'book', 'The Book of Eli', 'The laws she runs under, and what happens when you change one.', [
        ['laws', 'Laws', '/character/book'],
        ['history', 'History', '/character/book/history'],
      ]),
      p('character', 'recital', 'The Recital', 'What a member hears when they ask for the Book.'),
      p(
        'character',
        'told',
        'What she is told',
        'The full text each kind of reply is given, in the order it is given.',
      ),
    ],
  },
  {
    id: 'conversation',
    label: 'Conversation',
    sub: 'When she answers',
    icon: 'M4 5h16v11H9l-5 4z',
    pages: [
      p('conversation', 'addressing', 'Addressing', 'When a message counts as spoken to her.'),
      p('conversation', 'replies', 'Replies and limits', 'How a reply looks, and how often she may answer.'),
      p('conversation', 'memory', 'Memory', 'How much of the recent chat she sees when she answers.'),
      p(
        'conversation',
        'nicknames',
        'Nicknames',
        'Short forms of her name she does not answer to, and what happens when a member uses one.',
      ),
      p('conversation', 'welcome', 'Welcome', 'The greeting a member gets once when they join.'),
      p('conversation', 'checks', 'Answer checks', 'What is caught in her answers before they are sent.'),
      p(
        'conversation',
        'ignored',
        'Ignored messages',
        'Messages that named her or were said to her and got no answer, with the reason.',
      ),
    ],
  },
  {
    id: 'abilities',
    label: 'Abilities',
    sub: 'What she can do',
    icon: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
    pages: [
      p('abilities', '', 'All abilities', 'Every ability with its switch, per bot.'),
      p('abilities', 'web-search', 'Web Search', 'Looks a question up on the web and names the sources.'),
      p('abilities', 'public-names', 'Public names', 'Artists, authors, companies and others the world knows, where a member has the same name.'),
      p(
        'abilities',
        'crypto-prices',
        'Crypto Prices',
        'Price and conversion questions, every symbol pinned to one asset.',
      ),
      p(
        'abilities',
        'music',
        'Music',
        "Tracks and playlists she can play, and playing back a member's upload.",
        [
          ['library', 'Library', '/abilities/music'],
          ['playlists', 'Playlists', '/abilities/music/playlists'],
          ['assignments', 'Who plays what', '/abilities/music/assignments'],
          ['storage', 'Storage', '/abilities/music/storage'],
        ],
      ),
      p(
        'abilities',
        'knowledge',
        'Knowledge',
        'Documents she may answer from, and what she would find in them.',
        [
          ['documents', 'Documents', '/abilities/knowledge'],
          ['finds', 'What she would find', '/abilities/knowledge/finds'],
        ],
      ),
      p('abilities', 'channel-bridge', 'Channel Bridge', 'Brings posts from a SimpleX channel into a group.', [
        ['channels', 'Channels', '/abilities/channel-bridge'],
        ['log', 'What was brought over', '/abilities/channel-bridge/log'],
        ['diagnostics', 'Diagnostics', '/abilities/channel-bridge/diagnostics'],
      ]),
    ],
  },
  {
    id: 'publishing',
    label: 'Publishing',
    sub: 'What leaves the group',
    icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18',
    pages: [
      p(
        'publishing',
        '',
        'How publishing works',
        'Three keys: the group is recorded, the member asked, you approved.',
      ),
      p('publishing', 'consent', 'Consent', 'Who agreed to be published, the legal pages, and the words that count as yes and no.'),
      p('publishing', 'terms', 'New terms', 'Which terms a member agrees to, who is on them, and how new ones come into force.'),
      p(
        'publishing',
        'approvals',
        'Approvals',
        'Nothing a member asks to publish is public until you approve it.',
      ),
      p(
        'publishing',
        'archive',
        'Archive',
        'What is recorded, which bot records which room, and the messages themselves.',
        [
          ['messages', 'Messages', '/publishing/archive'],
          ['rooms', 'Rooms and bots', '/publishing/archive/rooms'],
          ['recorded', 'What is published', '/publishing/archive/recorded'],
        ],
      ),
      p(
        'publishing',
        'streams',
        'Streams and embeds',
        'The public streams. Open one for its look, what it shows, what visitors can do, search engines, and the snippet for a website.',
      ),
      p(
        'publishing',
        'announcements',
        'Announcements block',
        'Whether a channel is public at all, and a block for a website that holds only channel posts. Which channels a stream shows is chosen on the stream.',
      ),
      p('publishing', 'retention', 'Retention', 'How long anything is kept, in one place.', [
        ['messages', 'Messages', '/publishing/retention'],
        ['bridge-media', 'Channel media', '/publishing/retention/channel-media'],
        ['backups', 'Backups', '/publishing/retention/backups'],
      ]),
      p(
        'publishing',
        'media-safety',
        'Media safety',
        'What happens to a file before it can be public: metadata removal, screening and quarantine. And whether the files she sends arrive.',
      ),
      p(
        'publishing',
        'reports',
        'Reports and holds',
        'Content flagged by the public, takedowns and evidence holds.',
        [
          ['reports', 'Reports', '/publishing/reports'],
          ['holds', 'Evidence holds', '/publishing/reports/holds'],
        ],
      ),
    ],
  },
  {
    id: 'moderation',
    label: 'Moderation',
    sub: 'Rules and access',
    icon: 'M12 3l7 3v5c0 4.6-3 8.3-7 10-4-1.7-7-5.4-7-10V6z',
    pages: [
      p('moderation', 'rules', 'Rules', 'How sharply she answers, and what happens at each step.'),
      p('moderation', 'active', 'Active', 'Members with a step in force right now.'),
      p('moderation', 'log', 'Log', 'Every step decided and every violation counted.'),
      p(
        'moderation',
        'access',
        'Who may use her',
        'Groups where she answers nobody, and members she does not answer. Everywhere else she answers as usual.',
      ),
    ],
  },
  {
    id: 'engine',
    label: 'Engine',
    sub: 'The AI behind her',
    icon: 'M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4',
    pages: [
      p('engine', 'models', 'Models', 'Which language model writes her answers.'),
      p(
        'engine',
        'runtime',
        'Runtime',
        'Language model or fixed rules, the time limit, the context size, and what happens when the model is slow.',
      ),
      p('engine', 'routing', 'Routing', 'Which model sorts a message into command, lookup or conversation, and which one writes the reply.'),
      p('engine', 'providers', 'Providers', 'The model server and any outside provider.'),
      p('engine', 'hardware', 'Hardware', 'What the model server reports about itself, and what was measured on it by hand.'),
      p('engine', 'telemetry', 'Telemetry', 'Why she answers slowly, or not at all: how long a reply takes, how long replies wait for each other, and what failed, per bot.'),
      p('engine', 'testing', 'Testing', 'Check that the model server answers and that the chosen models are installed, before members find out.'),
      p('engine', 'privacy', 'Privacy and safety', 'Where the language model runs, what it can never do, and what is kept about it.'),
      p('engine', 'audit', 'Audit', 'Every change made to the engine from this panel: what, when, and who.'),
      p('engine', 'bot-setup', 'Bot setup', 'Create a bot, step by step, and bring the one you are editing into a group: its contact address, its contact requests, its group invitations, its name and its picture.'),
    ],
  },
  {
    id: 'system',
    label: 'System',
    sub: 'Access, backups, bots',
    icon: 'M5 6h14M5 12h14M5 18h14M9 4v4M15 10v4M8 16v4',
    pages: [
      p('system', 'settings', 'Settings', 'Live settings apply at once, boot settings need a restart.'),
      p('system', 'security', 'Security', 'Passkeys, sessions, lockout and access by address.'),
      p('system', 'backups', 'Backups', 'What the last run recorded, and running one now.'),
      p('system', 'bots', 'Bots', 'Every bot of this deployment, and which one you are editing.'),
    ],
  },
];

export const ALL_PAGES: PanelPage[] = [HOME, ...GROUPS.flatMap((g) => g.pages)];

const BY_ID = new Map(ALL_PAGES.map((page) => [page.id, page]));

export function pageById(id: string): PanelPage | undefined {
  return BY_ID.get(id);
}

export function groupOf(page: PanelPage): PanelGroup | undefined {
  return GROUPS.find((g) => g.id === page.group);
}

/** Position of a page in the sidebar's reading order, for the direction a page slides in from. */
export function orderOf(id: string): number {
  return ALL_PAGES.findIndex((page) => page.id === id);
}

/**
 * Every address a page had before this structure, and where the same thing is now.
 *
 * GET only. A form of today's panel still posts to the address it always posted to; what
 * moved is where a page is READ. `:name` matches one path segment and is carried over.
 * The query string is always carried over. A `#fragment` in the target opens the section.
 *
 * Order matters only between a pattern and a longer literal: literals are matched first.
 */
export const LEGACY_ADDRESSES: [from: string, to: string][] = [
  ['/dashboard', '/home'],

  // Interaction
  ['/interaction', '/conversation/addressing'],
  ['/interaction/addressing', '/conversation/addressing'],
  ['/interaction/guards', '/conversation/addressing#guards'],
  ['/interaction/followup', '/conversation/replies#follow-up'],
  ['/interaction/replies', '/conversation/replies'],
  ['/interaction/memory', '/conversation/memory'],
  ['/interaction/nicknames', '/conversation/nicknames'],
  ['/interaction/welcome', '/conversation/welcome'],
  ['/welcome', '/conversation/welcome'],
  ['/interaction/diagnostics', '/conversation/checks'],
  ['/interaction/language', '/character/language'],
  ['/interaction/voice', '/character/voice'],
  ['/interaction/consent', '/publishing/consent#words'],
  ['/interaction/archiving', '/publishing/archive/recorded'],

  // Book of Eli
  ['/book', '/character/book'],
  ['/book/history', '/character/book/history'],
  ['/book/new', '/character/book/new'],
  ['/book/rule/:id', '/character/book/law/:id'],
  ['/book/recital', '/character/recital'],
  ['/book/assembled', '/character/told'],

  // AI Control
  ['/ai', '/engine/telemetry'],
  ['/ai/overview', '/engine/telemetry'],
  ['/ai/telemetry', '/engine/telemetry'],
  ['/ai/personality', '/character/personality'],
  ['/ai/knowledge', '/abilities/knowledge'],
  ['/ai/knowledge/diagnostics', '/abilities/knowledge/finds'],
  ['/ai/profiles', '/moderation/access'],
  ['/ai/onboarding', '/engine/bot-setup'],
  ['/ai/models', '/engine/models'],
  ['/ai/runtime', '/engine/runtime'],
  ['/ai/routing', '/engine/routing'],
  ['/ai/providers', '/engine/providers'],
  ['/ai/hardware', '/engine/hardware'],
  ['/ai/testing', '/engine/testing'],
  ['/ai/privacy', '/engine/privacy'],
  ['/ai/audit', '/engine/audit'],

  // Plugins
  ['/plugins', '/abilities'],
  ['/plugins/web-search', '/abilities/web-search'],
  ['/plugins/crypto-prices', '/abilities/crypto-prices'],
  ['/music', '/abilities/music'],
  ['/music/playlists', '/abilities/music/playlists'],
  ['/music/assignments', '/abilities/music/assignments'],
  ['/music/storage', '/abilities/music/storage'],
  ['/bridge', '/abilities/channel-bridge'],
  ['/bridge/mappings', '/abilities/channel-bridge'],
  ['/abilities/channel-bridge/mappings', '/abilities/channel-bridge'],
  ['/bridge/log', '/abilities/channel-bridge/log'],
  ['/bridge/diagnostics', '/abilities/channel-bridge/diagnostics'],
  ['/bridge/publishing', '/publishing/announcements'],
  ['/bridge/retention', '/publishing/retention/channel-media'],

  // Content
  ['/messages', '/publishing/archive'],
  ['/capture', '/publishing/archive/rooms'],
  ['/consent', '/publishing/consent'],
  ['/approvals', '/publishing/approvals'],
  ['/retention', '/publishing/retention'],
  ['/screening', '/publishing/media-safety'],
  ['/reports', '/publishing/reports'],
  ['/holds', '/publishing/reports/holds'],

  // System
  ['/embeds', '/publishing/streams'],
  ['/embeds/:id', '/publishing/streams/:id'],
  ['/settings', '/system/settings'],
  ['/security', '/system/security'],
  ['/backup', '/system/backups'],
];

/**
 * What a view named itself before this structure, and the page it is part of now. A view that
 * still passes its old name is placed rather than left without a current page in the sidebar.
 */
const LEGACY_ACTIVE: Record<string, string> = {
  dashboard: 'home',
  messages: 'publishing:archive',
  capture: 'publishing:archive',
  consent: 'publishing:consent',
  retention: 'publishing:retention',
  approvals: 'publishing:approvals',
  reports: 'publishing:reports',
  holds: 'publishing:reports',
  screening: 'publishing:media-safety',
  embeds: 'publishing:streams',
  settings: 'system:settings',
  security: 'system:security',
  backups: 'system:backups',
  plugins: 'abilities:all',
  'plugin:web-search': 'abilities:web-search',
  'plugin:crypto-prices': 'abilities:crypto-prices',
  'plugin:music': 'abilities:music',
  'plugin:channel-bridge': 'abilities:channel-bridge',
  'ai:knowledge': 'abilities:knowledge',
  'ai:personality': 'character:personality',
  'ai:profiles': 'moderation:access',
  'ai:onboarding': 'engine:bot-setup',
  'ai:overview': 'engine:telemetry',
};

/** The page a view's `active` names: a page id, or a name from before this structure. */
export function pageForActive(active: string | undefined): PanelPage | undefined {
  if (active === undefined) return undefined;
  const direct = BY_ID.get(active);
  if (direct) return direct;
  const mapped = LEGACY_ACTIVE[active];
  if (mapped) return BY_ID.get(mapped);
  const [head, tail] = active.split(':');
  if (head === 'ai' && tail) return BY_ID.get(`engine:${tail}`);
  if (head === 'moderation' && tail) return BY_ID.get(`moderation:${tail}`);
  if (head === 'book') return BY_ID.get('character:book');
  if (head === 'music') return BY_ID.get('abilities:music');
  if (head === 'channel-bridge') return BY_ID.get('abilities:channel-bridge');
  if (head === 'interaction') return BY_ID.get('conversation:addressing');
  return undefined;
}

interface CompiledLegacy {
  segments: string[];
  to: string;
}

const COMPILED: CompiledLegacy[] = LEGACY_ADDRESSES.map(([from, to]) => ({
  segments: from.split('/').filter((s) => s !== ''),
  to,
}));

/**
 * Where an old address leads now, or null when the path is not an old address.
 *
 * `path` is the path alone; the caller carries the query string over.
 */
export function legacyTarget(path: string): string | null {
  const segments = path.split('/').filter((s) => s !== '');
  let patternHit: string | null = null;
  for (const candidate of COMPILED) {
    if (candidate.segments.length !== segments.length) continue;
    const params: Record<string, string> = {};
    let literal = true;
    let ok = true;
    for (let i = 0; i < segments.length; i++) {
      const want = candidate.segments[i] ?? '';
      const have = segments[i] ?? '';
      if (want.startsWith(':')) {
        params[want.slice(1)] = have;
        literal = false;
      } else if (want !== have) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    const target = candidate.to.replace(/:([a-z]+)/g, (_m, name: string) =>
      encodeURIComponent(decodeURIComponentSafe(params[name] ?? '')),
    );
    if (literal) return target;
    patternHit ??= target;
  }
  return patternHit;
}

function decodeURIComponentSafe(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Put a carried-over query string in front of a target's fragment. */
export function withQuery(target: string, query: string): string {
  if (query === '') return target;
  const hash = target.indexOf('#');
  if (hash === -1) return `${target}?${query}`;
  return `${target.slice(0, hash)}?${query}${target.slice(hash)}`;
}
