/**
 * Character, Moods (CCB-S6-070, D-339): which moods there are, which one holds now and who asked for it.
 *
 * What a mood may do is not set here, because it may do one thing: colour how she sounds. So the page
 * says that, and offers what an operator decides: the list, one mood fixed for a group, and whether what
 * happens in a group may put her in one by itself.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  MoodError,
  addMood,
  deleteMood,
  endMoodById,
  listMoods,
  moodsThatHold,
  endMoodsThatAreOver,
  moveMidnight,
  saveMood,
  setMood,
  setOwnMoods,
  type MoodInput,
} from '../../db/moods.js';
import { writeAudit } from '../../db/audit.js';
import { MOOD_EXAMPLE_MAX_CHARS, MOOD_NAME_MAX_CHARS, MOOD_VOICE_MAX_CHARS, MOOD_WORDS_MAX_CHARS, midnightAfter, type Mood, type SetBy } from '../../interaction/mood.js';
import { herTimeZone, isTimeZone, timeZoneChoices } from '../../interaction/her-day.js';
import { listBotOnboardingProfiles } from '../../profiles/bot-onboarding.js';
import { captureRoomState } from '../../capture/room-service.js';
import { failureText } from '../failure.js';
import { html, page, type SafeHtml } from '../html.js';
import { addButton, addPage, addScreen, type Adder } from '../panel/add.js';
import { wasAsked } from '../panel/ask.js';

import { readFaces } from '../panel/faces.js';
import { groupSelectOptions, groupsOf, refuseLeftGroup } from '../panel/groups.js';
import { resolveSelectedBot } from '../selected-bot.js';
import type { ViewContext } from '../server.js';
import { actionForm, field, flash, fmtDate, linkButton, notice, pageHead, row, section, table, tag, type Control } from './ui.js';

const PAGE = '/character/moods';
const ID = 'character:moods';

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const numberIn = (value: unknown): number => {
  const n = Number.parseInt(text(value), 10);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};
const input = (body: Record<string, unknown>): MoodInput => ({
  name: text(body['name']),
  words: text(body['words']),
  voice: text(body['voice']),
  example: text(body['example']),
  enabled: body['enabled'] !== undefined,
});

const WHO: Readonly<Record<SetBy, string>> = {
  panel: 'You, here in the panel',
  owner: 'The owner of the group',
  admin: 'An administrator',
  moderator: 'A moderator',
  member: 'A member',
  herself: 'Nobody: she got into it by herself',
};

/** What brings one of her own on, in words. */
const BROUGHT_ON: Readonly<Record<string, string>> = {
  snippy: 'When they have been teasing her for long',
  soft: 'When they have been praising her',
  thoughtful: 'Late at night, when hardly anybody writes',
};

function fields(m: Mood | null): SafeHtml[] {
  const at = (name: string): string => `mood-${name}`;
  return [
    row({
      label: 'Name',
      id: at('name'),
      hint: 'What it is called here and by her.',
      control: field.text('name', m?.name ?? '', { maxlength: MOOD_NAME_MAX_CHARS, required: true, placeholder: 'Pirate' }),
    }),
    ...(m?.kind === 'own'
      ? []
      : [
          row({
            label: 'What people call it',
            id: at('words'),
            hint: 'Words with commas between, in every language you want. "Be a ..." with one of them puts her in it.',
            control: { ...field.text('words', m?.words ?? '', { maxlength: MOOD_WORDS_MAX_CHARS, placeholder: 'pirate, captain, piratin' }), wide: true } satisfies Control,
          }),
        ]),
    row({
      label: 'How she sounds',
      id: at('voice'),
      hint: `Up to ${String(MOOD_VOICE_MAX_CHARS)} characters. Only the sound: what she may say does not change with it.`,
      control: field.area('voice', m?.voice ?? '', { rows: 4, maxlength: MOOD_VOICE_MAX_CHARS }),
    }),
    row({
      label: 'An example',
      id: at('example'),
      hint: 'One exchange that shows the sound. She learns from it and never sends it.',
      control: field.area('example', m?.example ?? '', { rows: 3, maxlength: MOOD_EXAMPLE_MAX_CHARS }),
    }),
  ];
}

export function registerMoods(app: FastifyInstance, ctx: ViewContext): void {
  const { db } = ctx;
  const actor = (req: FastifyRequest): string => req.session?.username ?? 'unknown';

  /** Does it, and leads back to the page with what came of it. */
  const doing = async (req: FastifyRequest, reply: FastifyReply, o: { back: string; what: string; done: string; refusedTo?: string }, work: () => Promise<string | void>): Promise<unknown> => {
    const ajax = text((req.body as Record<string, unknown> | undefined)?.['ajax']) === '1';
    const to = (at: string, name: string, words: string): string => {
      const [path = PAGE, hash] = at.split('#');
      return `${path}${path.includes('?') ? '&' : '?'}${name}=${encodeURIComponent(words)}${hash ? `#${hash}` : ''}`;
    };
    try {
      const at = await work();
      if (ajax) return reply.send({ ok: true });
      return reply.redirect(to(typeof at === 'string' ? at : o.back, 'ok', o.done));
    } catch (error) {
      const words = error instanceof MoodError ? error.message : failureText(o.what, error);
      if (ajax) return reply.send({ ok: false, error: words });
      return reply.redirect(to(o.refusedTo ?? o.back, 'error', words));
    }
  };

  app.get<{ Querystring: { bot?: string; mood?: string; add?: string; saved?: string; ok?: string; error?: string } }>(PAGE, async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const profiles = await listBotOnboardingProfiles(db);
    const selection = resolveSelectedBot(profiles, req.query.bot, req.session?.selectedBotProfileId ?? null);
    const botId = selection.selectedId;
    reply.type('text/html');

    const adder: Adder = {
      id: 'new',
      label: 'Add a mood',
      lead: 'A mood she can be asked for. It holds until midnight, and the list is the same for all bots.',
      page: ID,
      at: PAGE,
      action: `${PAGE}/add`,
      csrf,
      hidden: { enabled: 'on' },
      save: 'Add this mood',
      rows: fields(null),
    };
    if (req.query.add !== undefined) {
      return page({ title: adder.label, active: ID, csrfToken: csrf, body: addPage(adder, req.query.error) });
    }
    if (botId === null) {
      return page({
        title: 'Moods', active: ID, csrfToken: csrf,
        body: html`${pageHead(ID)}${notice('warn', 'There is no bot yet', 'A mood is something a bot is in. Create one first.', linkButton('/engine/bot-setup?new=1', 'Create a bot'))}`,
      });
    }

    const moods = await listMoods(db);
    const chosen = moods.find((m) => m.id === numberIn(req.query.mood));
    if (chosen !== undefined) {
      const own = chosen.kind === 'own';
      const at = `${PAGE}?mood=${String(chosen.id)}`;
      return page({
        title: chosen.name,
        active: ID,
        csrfToken: csrf,
        body: html`${pageHead(ID, { title: chosen.name, purpose: own ? `One of her own. ${BROUGHT_ON[chosen.slug] ?? ''}.` : 'A mood she can be asked for.', back: { href: PAGE, label: 'back to the moods' } })}${flash(req.query)}
          ${section({
            title: 'The mood',
            id: 'mood',
            purpose: 'A change holds from her next answer.',
            scope: 'all',
            form: { action: `${PAGE}/${String(chosen.id)}/save`, csrf, save: 'Save this mood', hidden: { at } },
            rows: [
              ...fields(chosen),
              row({ label: 'In use', id: 'mood-enabled', hint: own ? 'Off, she does not get into this one.' : 'Off, nobody can put her in this one, and where it holds now it stops.', control: field.toggle('enabled', chosen.enabled, { def: true }) }),
            ],
          })}
          ${own
            ? ''
            : section({
                title: 'Delete it',
                id: 'delete',
                scope: 'all',
                rows: [
                  row({
                    label: 'This mood',
                    hint: 'It is taken from the list for all bots, and where it holds now it ends.',
                    control: actionForm({
                      action: `${PAGE}/${String(chosen.id)}/delete`, csrf, label: 'Delete', tone: 'danger',
                      confirm: { ask: `Delete the mood "${chosen.name}"? It is gone for all bots, and where it holds now it ends.`, yes: 'Yes, delete it', done: 'Deleted' },
                    }),
                  }),
                ],
              })}`,
      });
    }

    const holds = await moodsThatHold(db, botId, new Date());
    const groups = await groupsOf(db, botId);
    const faces = await readFaces(db);
    const groupName = (id: number): string => [...groups.current, ...groups.left].find((g) => g.groupId === id)?.name ?? `Group ${String(id)}`;
    const ownOn = (await db.query<{ own_moods: boolean }>('SELECT own_moods FROM cinderella_bot_profiles WHERE id = $1', [botId])).rows[0]?.own_moods !== false;

    const now = section({
      title: 'What holds now',
      id: 'now',
      purpose: 'A mood ends at midnight by itself. Only one you fixed for a group stays until you end it.',
      scope: 'bot',
      botName: selection.selectedName,
      rows: holds.map(({ row: h, memberName, setterName }) => {
        const what = h.mood?.name ?? (h.wish !== null ? `In their words: "${h.wish}"` : 'As she always is');
        const who = `${WHO[h.setBy]}${setterName !== null ? ` (${setterName})` : ''}`;
        const whom = h.memberId === null ? 'for everybody there' : `only with ${memberName ?? 'one member'}`;
        return row({
          label: `${groupName(h.groupId)}: ${what}`,
          id: `now-${String(h.id)}`,
          face: faces.group([h.groupId], groupName(h.groupId)),
          hint: html`${who}, ${whom}, since ${fmtDate(h.setAt)}. ${h.endsAt === null ? 'Fixed.' : html`Until ${fmtDate(h.endsAt)}.`}`,
          control: actionForm({ action: `${PAGE}/end`, csrf, label: 'End it', fields: { id: h.id, bot: botId } }),
        });
      }),
      ...(holds.length === 0 ? { body: html`<div class="cb mut">She is in no mood anywhere. She is as you wrote her under <a href="/character/personality">Personality</a>.</div>` } : {}),
    });

    const fix = section({
      title: 'Fix one for a group',
      id: 'fix',
      purpose: 'It holds in that group whatever anybody asks for, until you end it above.',
      scope: 'bot',
      botName: selection.selectedName,
      form: { action: `${PAGE}/fix`, csrf, action_only: true, save: 'Fix it', hidden: { bot: botId } },
      rows:
        groups.current.length === 0
          ? [row({ label: 'Group', id: 'fix-group', hint: 'She is in no group at the moment, or she is not running.' })]
          : [
              row({ label: 'Group', id: 'fix-group', control: field.select('groupId', String(groups.current[0]?.groupId ?? ''), groupSelectOptions(groups, null, faces)) }),
              row({
                label: 'Mood',
                id: 'fix-mood',
                control: field.select('moodId', String(moods.find((m) => m.kind === 'asked')?.id ?? ''), moods.filter((m) => m.enabled).map((m) => [String(m.id), m.name] as const)),
              }),
            ],
    });

    const zone = ctx.interaction.get().timeZone;
    const clock = section({
      title: 'Her clock',
      id: 'clock',
      purpose: html`When her day and every mood end: at midnight in this time zone. Her next midnight is
        ${fmtDate(new Date(midnightAfter(Date.now(), herTimeZone({ timeZone: zone }))).toISOString())} on your clock.`,
      scope: 'all',
      form: { action: `${PAGE}/clock`, csrf, save: 'Save the time zone' },
      rows: [row({ label: 'Time zone', id: 'clock-zone', hint: 'It is also the time she is told and names when somebody asks. The clock of the server stays as it is.', control: field.select('timeZone', zone, timeZoneChoices(zone), { def: '' }) })],
    });

    const line = (m: Mood): SafeHtml => html`<tr id="mood-${String(m.id)}">
      <td><a href="${PAGE}?mood=${String(m.id)}"><strong>${m.name}</strong></a>${m.enabled ? '' : html` ${tag('off', 'off')}`}</td>
      <td class="sm">${m.voice}</td>
      <td class="sm">${m.kind === 'own' ? (BROUGHT_ON[m.slug] ?? '') : m.words === '' ? m.name : m.words}</td>
      <td><a class="tb" href="${PAGE}?mood=${String(m.id)}">Change</a></td>
    </tr>`;
    const list = (kind: Mood['kind']): SafeHtml[] => moods.filter((m) => m.kind === kind).map(line);

    const own = section({
      title: 'Moods of her own',
      id: 'own',
      purpose: 'What happens in a group can put her in one, slowly: long teasing, praise, a quiet night. It is never turned against anybody, and asked why, she says how it came about and names nobody.',
      scope: 'bot',
      botName: selection.selectedName,
      form: { action: `${PAGE}/own`, csrf, save: 'Save', hidden: { bot: botId } },
      rows: [row({ label: 'She may get into a mood by herself', id: 'own-on', hint: 'Off, the one she is in by herself ends at once.', control: field.toggle('ownMoods', ownOn, { def: true }) })],
      body: table(['Mood', 'How she sounds', 'What brings it on', ''], list('own'), 640),
    });

    return page({
      title: 'Moods',
      active: ID,
      csrfToken: csrf,
      botSwitcher: { ...selection, returnTo: PAGE },
      body: html`${pageHead(ID, { add: addButton(adder) })}${flash(req.query)}${now}
        ${section({
          title: 'What she can be asked for',
          id: 'list',
          purpose:
            'Said to her in plain words, in any language: "be a diva tonight", "sei mal lieb", "back to normal". The owner, administrators and moderators set it for the group, everybody else only for their own conversation with her. A style in their own words ("talk like a pirate") works too, up to 80 characters. A mood changes how she sounds and nothing else, and when somebody is not well it is gone for that answer.',
          scope: 'all',
          body: table(['Mood', 'How she sounds', 'What people call it', ''], list('asked'), 640),
        })}
        ${fix}${own}${clock}
        ${addScreen(adder)}`,
    });
  });

  app.post<{ Body: Record<string, unknown> }>(`${PAGE}/add`, async (req, reply) =>
    doing(req, reply, { back: `${PAGE}#list`, what: 'adding the mood', done: 'Added.', refusedTo: `${PAGE}?add=1` }, async () => {
      const id = await addMood(db, { ...input(req.body), enabled: true }, actor(req));
      return `${PAGE}#mood-${String(id)}`;
    }),
  );

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(`${PAGE}/:id/save`, async (req, reply) =>
    doing(req, reply, { back: `${PAGE}?mood=${String(numberIn(req.params.id))}`, what: 'saving the mood', done: 'Saved.' }, async () => {
      await saveMood(db, numberIn(req.params.id), input(req.body), actor(req));
    }),
  );

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(`${PAGE}/:id/delete`, async (req, reply) =>
    doing(req, reply, { back: `${PAGE}#list`, what: 'deleting the mood', done: 'Deleted.' }, async () => {
      if (!wasAsked(req.body)) throw new MoodError('Nothing was deleted: the question before it was not answered.');
      await deleteMood(db, numberIn(req.params.id), actor(req));
    }),
  );

  app.post<{ Body: Record<string, unknown> }>(`${PAGE}/end`, async (req, reply) =>
    doing(req, reply, { back: `${PAGE}#now`, what: 'ending the mood', done: 'Ended.' }, () => endMoodById(db, numberIn(req.body['bot']), numberIn(req.body['id']), actor(req))),
  );

  app.post<{ Body: Record<string, unknown> }>(`${PAGE}/fix`, async (req, reply) =>
    doing(req, reply, { back: `${PAGE}#now`, what: 'fixing the mood', done: 'Fixed.' }, async () => {
      const [bot, groupId, moodId] = [numberIn(req.body['bot']), numberIn(req.body['groupId']), numberIn(req.body['moodId'])];
      if (bot === 0 || groupId === 0) throw new MoodError('Choose a group first.');
      if (!(await listMoods(db)).some((m) => m.id === moodId && m.enabled)) throw new MoodError('That mood is not there any more, or it is switched off.');
      const gone = refuseLeftGroup(captureRoomState().rooms, bot, groupId);
      if (gone !== null) throw new MoodError(gone);
      await setMood(db, { botProfileId: bot, groupId, memberId: null, layer: 'fixed', moodId, wish: null, setBy: 'panel', setterMemberId: null, at: new Date(), endsAt: null });
      await writeAudit(db, actor(req), 'cinderella.mood.fix', `group:${String(groupId)}`, { moodId });
    }),
  );

  app.post<{ Body: Record<string, unknown> }>(`${PAGE}/clock`, async (req, reply) =>
    doing(req, reply, { back: `${PAGE}#clock`, what: 'saving the time zone', done: 'Saved.' }, async () => {
      const zone = text(req.body['timeZone']);
      if (zone !== '' && !isTimeZone(zone)) throw new MoodError('That time zone is not known. Nothing was changed.');
      const now = new Date();
      // What is over by the old clock is over, and is not brought back by the new one.
      await endMoodsThatAreOver(db, now);
      await ctx.interaction.save({ ...ctx.interaction.get(), timeZone: zone }, actor(req));
      await moveMidnight(db, new Date(midnightAfter(now.getTime(), herTimeZone({ timeZone: zone }))));
    }),
  );

  app.post<{ Body: Record<string, unknown> }>(`${PAGE}/own`, async (req, reply) =>
    doing(req, reply, { back: `${PAGE}#own`, what: 'saving it', done: 'Saved.' }, () => setOwnMoods(db, numberIn(req.body['bot']), req.body['ownMoods'] !== undefined, actor(req))),
  );
}
