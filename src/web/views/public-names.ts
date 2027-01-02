/**
 * Abilities, Public names (CCB-S6-074, D-360): names the world knows, each with its meaning.
 *
 * THE ONLY PLACE THE LIST IS FILLED. Before a name goes on it the page says how many members carry it, and
 * it does not hold until each of them has been told.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  PublicNameError, nameKey, TIME_TO_OBJECT_MS, addPublicName, holds, holdsFrom, listPublicNames, operatorTold, readPublicName, removePublicName, savePublicName, type ListedName,
} from '../../db/public-names.js';
import { confirmProposal, declineProposal, proposalById, tookItBack, waitingProposals, type Proposal } from '../../db/name-proposals.js';
import { carriersIn, publicNameKeeper, publicNamesChanged } from '../../members/public-names.js';
import { carries } from '../../interaction/public-names.js';
import { failureText } from '../failure.js';
import { html, page, type SafeHtml } from '../html.js';
import { addButton, addPage, type Adder } from '../panel/add.js';
import { wasAsked } from '../panel/ask.js';
import type { ViewContext } from '../server.js';
import { actionForm, atWork, field, flash, fmtDate, linkButton, pageHead, row, section, symbolFor, table, tag } from './ui.js';

const PAGE = '/abilities/public-names';
const ID = 'abilities:public-names';
const HOURS = String(TIME_TO_OBJECT_MS / 3_600_000);

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const idIn = (value: unknown): number => {
  const n = Number.parseInt(text(value), 10);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};
const members = (n: number): string => (n === 1 ? 'One member' : `${String(n)} members`);
/** Longer than this nobody waits for a page. What is not done by then goes on by itself. */
const AT_MOST_MS = 8_000;
/** Who else has the name, and telling whoever proposed it: in the same click, wherever she is connected. */
async function lookNow(): Promise<void> {
  const looking = publicNameKeeper()?.run(true).catch(() => undefined);
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([looking, new Promise<void>((done) => { timer = setTimeout(done, AT_MOST_MS); })]);
  clearTimeout(timer);
}

/** In one line: whether it holds, and if not, what it waits for. */
function stateOf(e: ListedName, now: number): { tag: SafeHtml; line: string; waits: boolean } {
  const people = new Set(e.carriers.map((c) => c.memberId)).size;
  const open = e.carriers.filter((c) => c.toldAt === null);
  if (e.takenBackAt !== null) return { tag: tag('taken back', 'off'), line: `The member who released it took it back on ${fmtDate(e.takenBackAt)}. It is not in use.`, waits: false };
  if (holds(e, now)) return { tag: tag('in use', 'on'), line: people === 0 ? 'No member carries this name.' : `${members(people)} here ${people === 1 ? 'carries' : 'carry'} it and ${people === 1 ? 'knows' : 'know'} about it.`, waits: false };
  if (e.checkedAt === null) {
    return publicNameKeeper() === null
      ? { tag: tag('waiting', 'warn'), line: 'She is not connected right now. As soon as she is, she looks whether somebody else here has this name.', waits: false }
      : { tag: atWork('looking'), line: 'She is looking whether somebody else here has this name. That takes a few seconds.', waits: false };
  }
  if (open.length > 0) {
    const rooms = [...new Set(open.map((c) => c.groupName).filter((g) => g !== ''))].join(', ');
    return open.some((c) => c.failedAt !== null)
      ? { tag: tag('waiting', 'warn'), waits: true, line: `${members(open.length)} in ${rooms} could not be told privately. She tries again every few hours. If you tell them yourself, say so on the page of this name.` }
      : { tag: atWork('telling them'), waits: true, line: `${members(open.length)} in ${rooms} ${open.length === 1 ? 'is' : 'are'} being told privately.` };
  }
  const from = holdsFrom(e);
  return { tag: tag('waiting', 'warn'), waits: true, line: `${members(people)} ${people === 1 ? 'was' : 'were'} told. It is in use from ${fmtDate(from === null ? null : new Date(from).toISOString())}, so that there is time to object.` };
}

/** What a proposal is about, in one sentence: who asks for what. */
export const wants = (p: Pick<Proposal, 'name' | 'meaning'>): string => `${p.name} wants to be on the list of public names, as: ${p.meaning}.`;
/**
 * The two answers to a proposal, side by side and always there (CCB-S6-079). Approving was a form of the
 * save bar, which comes only after a change: whoever wanted to approve it as it stood saw "Decline" alone.
 */
export function decide(p: Pick<Proposal, 'id' | 'name'>, csrf: string, from: 'page' | 'home'): SafeHtml {
  const at = `${PAGE}/proposal/${String(p.id)}`;
  const fields = from === 'home' ? { from } : {};
  return html`<span class="two" data-decide="${String(p.id)}"><form method="post" action="${at}/confirm" id="approve-${String(p.id)}" class="admin-action-form">
      <input type="hidden" name="_csrf" value="${csrf}" />${from === 'home' ? html`<input type="hidden" name="from" value="home" />` : ''}
      <button type="submit" class="bt b1">${symbolFor('Approve')}Approve</button>
    </form>${actionForm({ action: `${at}/decline`, csrf, fields, label: 'Decline', confirm: { ask: `Decline "${p.name}"? Nothing changes for the member, and she tells them so privately.`, yes: 'Yes, decline it', done: 'Declined' } })}</span>`;
}

export function registerPublicNames(app: FastifyInstance, ctx: ViewContext): void {
  const { db } = ctx;
  const actor = (req: FastifyRequest): string => req.session?.username ?? 'unknown';
  type Query = { add?: string; entry?: string; proposal?: string; ok?: string; error?: string; saved?: string };

  const doing = async (reply: FastifyReply, o: { back: string; what: string; done: string; refusedTo?: string }, work: () => Promise<string | { at: string; done: string } | void>): Promise<unknown> => {
    const to = (at: string, name: string, words: string): string => {
      const [path = PAGE, hash] = at.split('#');
      return `${path}${path.includes('?') ? '&' : '?'}${name}=${encodeURIComponent(words)}${hash ? `#${hash}` : ''}`;
    };
    try {
      const at = await work();
      return reply.redirect(typeof at === 'object' ? to(at.at, 'ok', at.done) : to(typeof at === 'string' ? at : o.back, 'ok', o.done));
    } catch (error) {
      return reply.redirect(to(o.refusedTo ?? o.back, 'error', error instanceof PublicNameError ? error.message : failureText(o.what, error)));
    } finally {
      publicNamesChanged();
    }
  };

  /** Who carries this name right now: from the running bot, and without one from who wrote. */
  const whoCarries = async (name: string): Promise<{ people: number; rooms: string[]; ids: string[] }> => {
    const keeper = publicNameKeeper();
    if (keeper !== null) {
      const found = carriersIn(name, await keeper.rooms());
      return { people: new Set(found.map((c) => c.memberId)).size, rooms: [...new Set(found.map((c) => c.groupName))], ids: [...new Set(found.map((c) => c.memberId))] };
    }
    const { rows } = await db.query<{ id: string; name: string }>("SELECT DISTINCT sender_member_id AS id, sender_display_name AS name FROM messages WHERE NOT is_bot AND sender_display_name <> ''");
    const ids = [...new Set(rows.filter((r) => carries(r.name, name)).map((r) => r.id))];
    return { people: ids.length, rooms: [], ids };
  };

  /** What a member is called right now, or null when they are not in the group. */
  const calledNow = async (p: Proposal): Promise<string | null> => {
    const keeper = publicNameKeeper();
    if (keeper === null) throw new PublicNameError('She is not connected, so nobody can say whether that member is still here. Try again in a moment.');
    const room = (await keeper.rooms()).find((r) => r.botProfileId === p.botProfileId && r.groupId === p.groupId);
    return room?.members.find((m) => m.memberId === p.memberId)?.name ?? null;
  };

  const adderFor = (csrf: string): Adder => ({
    id: 'new-name', label: 'Add a public name', page: ID, at: PAGE, action: `${PAGE}/add`, csrf, save: 'Put it on the list',
    lead: 'The name of an artist, an author, a company or another public figure. Never the name of a private person.',
    rows: [
      row({ label: 'Name', id: 'n-name', hint: 'As the world writes it.', control: field.text('name', '', { maxlength: 60, required: true }) }),
      row({ label: 'Field', id: 'n-meaning', hint: 'What they are known for, in a word or two. It goes along with the name wherever the name goes.', control: field.text('meaning', '', { maxlength: 60, required: true, placeholder: 'musician' }) }),
      row({ label: 'About them', id: 'n-about', hint: 'One line she may use, if you like. What you write here she may say to anybody.', control: field.area('about', '', { rows: 2, maxlength: 300 }) }),
      row({ label: 'Tell the members who carry it', id: 'n-tell', hint: `Only needed when somebody in a group has this name. She writes to each of them privately what changes and how to object, and the name is in use ${HOURS} hours later.`, control: field.toggle('tell', false) }),
    ],
  });

  app.get<{ Querystring: Query }>(PAGE, async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    reply.type('text/html');
    const adder = adderFor(csrf);
    if (req.query.add !== undefined) return page({ title: adder.label, active: ID, csrfToken: csrf, body: addPage(adder, req.query.error) });
    const names = await listPublicNames(db);
    const now = Date.now();

    const waiting = await waitingProposals(db);
    const asked = waiting.find((p) => p.id === idIn(req.query.proposal));
    if (asked !== undefined) {
      const who = await whoCarries(asked.name).catch(() => null);
      const others = who === null ? 0 : who.ids.filter((id) => id !== asked.memberId).length;
      const already = names.find((e) => nameKey(e.name) === nameKey(asked.name) && e.takenBackAt === null);
      const form = `approve-${String(asked.id)}`;
      return page({
        title: asked.name, active: ID, csrfToken: csrf,
        body: html`${pageHead(ID, { title: asked.name, purpose: `Asked for by the member of that name in ${asked.groupName || 'a group'} on ${fmtDate(asked.proposedAt)}.`, back: { href: PAGE, label: 'back to the list' } })}${flash(req.query)}
          ${section({
            title: 'Your decision', id: 'decide', scope: 'all', purpose: wants(asked),
            rows: [
              row({ label: 'Approve or decline', id: 'p-decide', hint: 'Look whether they are who they say: anybody can take the name of somebody famous.', free: true, control: decide(asked, csrf, 'page') }),
              already !== undefined && row({ label: 'Already on the list', id: 'p-already', warn: `As "${already.meaning}". What you approve here takes its place.` }),
              row({ label: 'Who else has this name', id: 'p-others', wideText: true, hint: who === null ? 'That cannot be seen right now. Whoever does is told privately first.' : others === 0 ? 'Nobody else here, so it is in use at once.' : `${members(others)} besides them. ${others === 1 ? 'That one is' : 'They are'} told privately first, and it is in use ${HOURS} hours later.` }),
            ],
          })}
          ${section({
            title: 'If you want to change something', id: 'details', scope: 'all', purpose: 'Both can stay as they are.',
            rows: [
              row({ label: 'Field', id: 'p-meaning', hint: 'What they are known for.', control: field.text('meaning', asked.meaning, { maxlength: 60, required: true, form }) }),
              row({ label: 'About them', id: 'p-about', hint: 'One line she may say to anybody.', control: field.area('about', already?.about ?? '', { rows: 2, maxlength: 300, form }) }),
            ],
          })}`,
      });
    }

    const chosen = names.find((e) => e.id === idIn(req.query.entry));
    if (chosen !== undefined) {
      const state = stateOf(chosen, now);
      const at = `${PAGE}/${String(chosen.id)}`;
      return page({
        title: chosen.name, active: ID, csrfToken: csrf,
        body: html`${pageHead(ID, { title: chosen.name, purpose: `Field: ${chosen.meaning}. On the list since ${fmtDate(chosen.createdAt)}, put there by ${chosen.createdBy}.`, back: { href: PAGE, label: 'back to the list' } })}${flash(req.query)}
          ${chosen.takenBackAt !== null ? '' : section({
            title: 'Field', id: 'meaning', scope: 'all', purpose: 'The name itself cannot be changed. Another name is another entry.',
            form: { action: `${at}/save`, csrf, save: 'Save it', action_only: true },
            rows: [
              row({ label: 'Field', id: 'e-meaning', hint: 'Changed, the members who carry the name are told again and it waits again.', control: field.text('meaning', chosen.meaning, { maxlength: 60, required: true }) }),
              row({ label: 'About them', id: 'e-about', hint: 'One line she may use. What you write here she may say to anybody.', control: field.area('about', chosen.about, { rows: 2, maxlength: 300 }) }),
            ],
          })}
          ${section({
            title: chosen.takenBackAt !== null ? 'Taken back' : 'Members with this name', id: 'members', scope: 'all',
            purpose: 'They stay protected: who they are, what they write, mentions of them and replies to them go nowhere.',
            rows: [
              row({ label: 'Now', id: 'e-state', hint: state.line, control: state.tag }),
              state.waits &&
                row({
                  label: 'I told them myself', id: 'e-told', hint: 'For your own second profile, or where no private message arrives. The name is in use at once then.',
                  control: actionForm({ action: `${at}/told`, csrf, label: 'They know', confirm: { ask: `Does everybody who carries "${chosen.name}" here know what changes and how to object? The name is in use at once then, and it is written down that you said so.`, yes: 'Yes, they know', done: 'Written down' } }),
                }),
            ],
          })}
          ${section({
            title: 'Take it off', id: 'remove', scope: 'all', purpose: 'It can be put on again at any time. Whoever carries the name is then told again.',
            rows: [row({ label: 'This name', hint: 'From the next message on it is a member\'s name again, or a word like any other.', control: actionForm({ action: `${at}/remove`, csrf, label: 'Take it off', tone: 'danger', confirm: { ask: `Take "${chosen.name}" off the list? She looks it up no more where a member carries it.`, yes: 'Yes, take it off', done: 'Taken off' } }) })],
          })}`,
      });
    }

    return page({
      title: 'Public names', active: ID, csrfToken: csrf,
      body: html`${pageHead(ID, { add: addButton(adder) })}${flash(req.query)}
        ${waiting.length === 0 ? '' : section({
          title: 'Waiting for you', id: 'proposed', scope: 'all',
          purpose: 'Members propose their own name, and never that of somebody else. Nothing is open before you approve it.',
          rows: waiting.map((p) => row({ label: p.name, id: `q-${String(p.id)}`, hint: `${wants(p)} In ${p.groupName || 'a group'}, ${fmtDate(p.proposedAt)}.`, free: true, control: html`${decide(p, csrf, 'page')} ${linkButton(`${PAGE}?proposal=${String(p.id)}`, 'Open')}` })),
        })}
        ${section({
          title: 'The list', id: 'list', scope: 'all',
          purpose: 'Where one of these is plainly meant, she talks about it and looks it up, always together with its field. Where it could be the member, she asks.',
          body: names.length === 0
            ? html`<p class="cb mut">No name is on the list. Until one is, a name that a member carries is never looked up and never leaves this server.</p>`
            : table(['Name', 'Field', 'State', ''], names.map((e) => {
                const state = stateOf(e, now);
                return html`<tr id="p-${String(e.id)}" data-name="${String(e.id)}"><td class="nw"><strong>${e.name}</strong></td><td data-field>${e.meaning}</td><td>${state.tag}<div class="rh st">${state.line}</div></td><td>${linkButton(`${PAGE}?entry=${String(e.id)}`, 'Open')}</td></tr>`;
              }), 0),
        })}
        ${section({
          title: 'What this is for', id: 'for', scope: 'all', purpose: 'Read it before you add one. A wrong entry costs a member some of their protection.',
          rows: [
            row({ label: 'For', wideText: true, hint: 'The names of artists, authors, companies and other public figures. Somebody in a group has the same name, and without an entry she can say nothing about the public one, because names of members are not sent anywhere.' }),
            row({ label: 'Not for', wideText: true, hint: 'It is never the name of a private person in a group. About the member she still says nothing: not what they do, not where they live, and not whether they are the one who is meant.' }),
            row({ label: 'Its price', wideText: true, hint: 'The list always comes after the fact. Somebody meets the refusal first, and then you add the name.' }),
            row({ label: 'Whatever is on it', wideText: true, hint: 'She never says or looks up where somebody lives, works or is, their real name, their family, phone or address. That holds for the famous as well. Nobody can add a name from a chat: a member can propose their own, and take it back with one word. With fixed rules only, and in a secure installation, nothing is looked up.' }),
          ],
        })}`,
    });
  });

  app.post<{ Body: Record<string, unknown> }>(`${PAGE}/add`, async (req, reply) => {
    const b = req.body;
    return doing(reply, { back: PAGE, what: 'adding the name', done: 'On the list.', refusedTo: `${PAGE}?add=1` }, async () => {
      const given = readPublicName({ name: text(b['name']), meaning: text(b['meaning']), about: text(b['about']) });
      const { people, rooms, ids } = await whoCarries(given.name);
      if ((await tookItBack(db, ids)) > 0) {
        throw new PublicNameError('A member who carries this name had released it and took it back. It can come back only when they propose it again.');
      }
      if (people > 0 && b['tell'] === undefined) {
        throw new PublicNameError(
          `${people === 1 ? 'One member carries' : `${String(people)} members carry`} this name${rooms.length > 0 ? ` (${rooms.join(', ')})` : ''}. ` +
            'They have to know before it is in use. Switch on "Tell the members who carry it" and press again.',
        );
      }
      const id = await addPublicName(db, given, actor(req));
      publicNamesChanged();
      // Looked at once. Where the chat cannot be asked now, it is asked again as soon as it can.
      await lookNow();
      return `${PAGE}#p-${String(id)}`;
    });
  });
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(`${PAGE}/proposal/:id/confirm`, async (req, reply) => {
    const id = idIn(req.params.id);
    const home = req.body['from'] === 'home';
    return doing(reply, { back: PAGE, what: 'approving the name', done: 'Approved.', refusedTo: home ? '/home' : `${PAGE}?proposal=${String(id)}` }, async () => {
      const p = await proposalById(db, id);
      if (p === null || p.state !== 'waiting') throw new PublicNameError('That proposal is not open any more. The member may have taken it back.');
      // Without the two fields it is approved as it was proposed, and the line about them stays what it was.
      const had = (await listPublicNames(db)).find((e) => nameKey(e.name) === nameKey(p.name) && e.takenBackAt === null);
      const given = { meaning: req.body['meaning'] === undefined ? p.meaning : text(req.body['meaning']), about: req.body['about'] === undefined ? (had?.about ?? '') : text(req.body['about']) };
      const entry = await confirmProposal(db, id, given, await calledNow(p), actor(req));
      publicNamesChanged();
      await lookNow();
      const on = (await listPublicNames(db)).find((e) => e.id === entry);
      const next = on === undefined ? '' : holds(on, Date.now()) ? `She may talk about ${p.name} now.` : stateOf(on, Date.now()).line;
      return { at: home ? '/home' : `${PAGE}#p-${String(entry)}`, done: `Approved. ${next}`.trim() };
    });
  });
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(`${PAGE}/proposal/:id/decline`, async (req, reply) =>
    doing(reply, { back: req.body['from'] === 'home' ? '/home' : PAGE, what: 'declining it', done: 'Declined. She tells them so privately.' }, async () => {
      if (!wasAsked(req.body)) throw new PublicNameError('Nothing was declined: the question before it was not answered.');
      await declineProposal(db, idIn(req.params.id), actor(req));
      void publicNameKeeper()?.run(true).catch(() => undefined);
    }));
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(`${PAGE}/:id/save`, async (req, reply) =>
    doing(reply, { back: `${PAGE}?entry=${String(idIn(req.params.id))}`, what: 'saving it', done: 'Saved.' }, async () => {
      await savePublicName(db, idIn(req.params.id), { meaning: text(req.body['meaning']), about: text(req.body['about']) }, actor(req));
      publicNamesChanged();
      await lookNow();
    }));
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(`${PAGE}/:id/told`, async (req, reply) =>
    doing(reply, { back: `${PAGE}?entry=${String(idIn(req.params.id))}`, what: 'writing it down', done: 'Written down.' }, async () => {
      if (!wasAsked(req.body)) throw new PublicNameError('Nothing was written down: the question before it was not answered.');
      await operatorTold(db, idIn(req.params.id), actor(req));
    }));
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(`${PAGE}/:id/remove`, async (req, reply) =>
    doing(reply, { back: `${PAGE}#list`, what: 'taking it off', done: 'Taken off.' }, async () => {
      if (!wasAsked(req.body)) throw new PublicNameError('Nothing was taken off: the question before it was not answered.');
      await removePublicName(db, idIn(req.params.id), actor(req));
    }));
}
