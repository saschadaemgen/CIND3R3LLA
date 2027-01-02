/**
 * Publishing, How publishing works (CCB-S6-035): the three keys, where each is turned, and
 * what each stands at right now.
 *
 * THIS PAGE DECIDES NOTHING. Publication is decided in the database, by the view
 * `message_publish_state` (migration 117 holds its current text), for every reader at once.
 * What stands here is that view said in plain words, with COUNTS read beside it. Every query
 * below counts; none of them is consulted by anything that publishes.
 *
 * So when the view changes, this page's sentences have to be read against it again. The
 * clauses it restates:
 *
 *   - a member's message: consent given, not withdrawn, APPROVED, and sent at or after the
 *     moment they asked; or one single post whose own request is approved;
 *   - never the consent talk itself (`member_category` consent / confirmation / pending);
 *   - never while the author is on older terms than those in force (`consent_now.paused_from`), and
 *     never what they wrote or changed in such a time (`consent_pauses`, migration 117);
 *   - never inside a gap a hide-and-restore left behind (`consent_gaps`);
 *   - never deleted, never taken down (`moderation_state = 'rejected'`), never under a
 *     screening or escalated hold;
 *   - her own reply: by the operator's switches, and only while the message it answers is
 *     public by its author's standing consent.
 */

import type { FastifyInstance } from 'fastify';
import {
  CATEGORY_LABELS,
  MEMBER_CATEGORIES,
  MEMBER_CATEGORY_LABELS,
  REPLY_CATEGORIES,
} from '../../archive/settings.js';
import { getRetentionSettings } from '../../archive/retention.js';
import { captureRoomState } from '../../capture/room-service.js';
import { countPendingRequests } from '../../db/publication.js';
import { currentTerms, termsCounts } from '../../db/terms.js';
import { listBotOnboardingProfiles } from '../../profiles/bot-onboarding.js';
import { html, page, type SafeHtml } from '../html.js';
import type { ViewContext } from '../server.js';
import { linkButton, pageHead, row, section, statusTile, statusTiles, textLink } from './ui.js';

function plural(n: number, one: string, many: string): string {
  return `${String(n)} ${n === 1 ? one : many}`;
}

function listed(names: readonly string[], limit = 6): string {
  if (names.length <= limit) return names.join(', ');
  return `${names.slice(0, limit).join(', ')} and ${String(names.length - limit)} more`;
}

export function registerPublishingHow(app: FastifyInstance, ctx: ViewContext): void {
  app.get('/publishing', async (req, reply) => {
    const { db } = ctx;
    const [consent, waiting, singles, totals, groups, retention, profiles] = await Promise.all([
      db.query<{ publishing: string; unapproved: string; withdrew: string }>(
        `SELECT count(*) FILTER (WHERE revoked_at IS NULL AND approved_at IS NOT NULL) AS publishing,
                count(*) FILTER (WHERE revoked_at IS NULL AND approved_at IS NULL)     AS unapproved,
                count(*) FILTER (WHERE revoked_at IS NOT NULL)                         AS withdrew
           FROM consent`,
      ),
      countPendingRequests(db),
      db.query<{ n: string }>(
        `SELECT count(*) AS n FROM publication_requests WHERE kind = 'single' AND state = 'approved'`,
      ),
      db.query<{ total: string; published: string; taken_down: string; quarantined: string }>(
        `SELECT (SELECT count(*) FROM messages)                                        AS total,
                (SELECT count(*) FROM published_messages)                              AS published,
                (SELECT count(*) FROM messages WHERE moderation_state = 'rejected')    AS taken_down,
                (SELECT count(*) FROM evidence_holds
                  WHERE state IN ('active', 'escalated')
                    AND (source = 'csam' OR state = 'escalated'))                      AS quarantined`,
      ),
      db.query<{ off: string }>(
        `SELECT count(*) AS off FROM group_publication_settings WHERE NOT needs_approval`,
      ),
      getRetentionSettings(db),
      listBotOnboardingProfiles(db),
    ]);

    const [terms, onTerms] = await Promise.all([currentTerms(db), termsCounts(db)]);
    const publishing = Number(consent.rows[0]?.publishing ?? 0);
    const unapproved = Number(consent.rows[0]?.unapproved ?? 0);
    const withdrew = Number(consent.rows[0]?.withdrew ?? 0);
    const singlePosts = Number(singles.rows[0]?.n ?? 0);
    const total = Number(totals.rows[0]?.total ?? 0);
    const published = Number(totals.rows[0]?.published ?? 0);
    const takenDown = Number(totals.rows[0]?.taken_down ?? 0);
    const quarantined = Number(totals.rows[0]?.quarantined ?? 0);
    const approvalOff = Number(groups.rows[0]?.off ?? 0);

    const { rooms, decisions } = captureRoomState();
    const known = decisions.filter((d) => rooms.some((r) => r.key === d.roomKey));
    const recorded = known.filter((d) => d.botProfileId !== null);
    const unrecorded = known.filter((d) => d.botProfileId === null);
    const undecided = known.filter((d) => d.conflict);
    const botName = (id: number | null): string =>
      id === null ? 'nobody' : (profiles.find((p) => p.id === id)?.displayName ?? `bot ${String(id)}`);

    const archive = ctx.archive.get();
    // The view never publishes the consent talk, whatever its two switches say, so they are
    // never listed as allowed. And a channel announcement is public by its channel's own
    // switch, not by the reply kind "bridge", which only places it in a stream.
    const NEVER_PUBLIC: readonly string[] = ['consent', 'confirmation'];
    const memberOn = MEMBER_CATEGORIES.filter((c) => archive.memberCategories[c] && !NEVER_PUBLIC.includes(c));
    const memberOff = MEMBER_CATEGORIES.filter((c) => !memberOn.includes(c));
    const replyOn = REPLY_CATEGORIES.filter((c) => archive.categories[c] && c !== 'consent' && c !== 'bridge');

    const tiles = statusTiles([
      statusTile('Messages recorded', String(total), 'Everything stored, public or not'),
      statusTile('Public right now', String(published), 'What a visitor of the website can read'),
      statusTile(
        'Members publishing',
        String(publishing),
        onTerms.paused > 0 ? `${String(onTerms.paused)} of them paused by new terms` : withdrew > 0 ? `${plural(withdrew, 'member', 'members')} withdrew` : 'Nobody withdrew',
      ),
      statusTile(
        'Waiting for you',
        String(waiting),
        waiting > 0 ? 'Not public until you decide' : 'No request is waiting',
      ),
    ]);

    const link = (href: string, label: string): SafeHtml => textLink(href, label);

    const key1 = section({
      title: 'Key 1: the group is recorded',
      id: 'key-group',
      purpose:
        'You turn this one, group by group. A group takes part when one of your bots is a member and records it. What nobody records is not stored, so nothing from it can ever be public.',
      scope: 'all',
      rows: [
        row({
          label: 'Rooms that are recorded',
          id: 'key-group-rooms',
          hint:
            known.length === 0
              ? 'No room is known yet. A room appears once a bot has joined a group.'
              : `${String(recorded.length)} of ${plural(known.length, 'room', 'rooms')}: ${
                  recorded.length > 0
                    ? listed(recorded.map((d) => `${d.displayName} (by ${botName(d.botProfileId)})`))
                    : 'none'
                }.${unrecorded.length > 0 ? ` Not recorded: ${listed(unrecorded.map((d) => d.displayName))}.` : ''}`,
          ...(undecided.length > 0
            ? {
                warn: `In ${plural(undecided.length, 'room', 'rooms')} more than one bot could record and nobody has chosen. One was chosen for now.`,
              }
            : {}),
          control: link('/publishing/archive/rooms', 'Rooms and bots'),
        }),
        row({
          label: 'Kinds of message that may be public',
          id: 'key-group-kinds',
          hint: html`Ordinary conversation always may. Of the things members say to her,
            ${memberOn.length > 0
              ? `these may: ${memberOn.map((c) => MEMBER_CATEGORY_LABELS[c].label.toLowerCase()).join(', ')}.`
              : 'none may.'}
            ${memberOff.length > 0
              ? `These may not: ${memberOff.map((c) => MEMBER_CATEGORY_LABELS[c].label.toLowerCase()).join(', ')}.`
              : ''}
            Of her own replies,
            ${!archive.publishBotMessages
              ? 'none may: publishing her replies is switched off.'
              : replyOn.length > 0
                ? `these may: ${replyOn.map((c) => CATEGORY_LABELS[c].label.toLowerCase()).join(', ')}.`
                : 'none may: no kind is switched on.'}`,
          control: link('/publishing/archive/recorded', 'What is published'),
        }),
      ],
    });

    const key2 = section({
      title: 'Key 2: the member asked',
      id: 'key-member',
      purpose:
        'Only the member turns this one, and only for their own words: by asking her in their own words (shortcut: /publish) and saying yes when she asks back. It counts from that moment on; nothing they said before becomes public. A member can also ask for one single post. The member can take it back at any time, at once, and needs nobody for that.',
      scope: 'all',
      rows: [
        row({
          label: 'Members who asked',
          id: 'key-member-count',
          hint: `${plural(publishing, 'member has', 'members have')} asked, been approved and not withdrawn. ${plural(withdrew, 'member', 'members')} withdrew.${unapproved > 0 ? ` ${plural(unapproved, 'member', 'members')} asked and ${unapproved === 1 ? 'has' : 'have'} no approval of yours (you took it back), so nothing of theirs is public.` : ''}`,
          control: link('/publishing/consent', 'Consent'),
        }),
        row({
          label: 'The terms they agreed to',
          id: 'key-member-terms',
          hint: `Version ${String(terms.version)} is in force. ${plural(onTerms.current, 'published member is', 'published members are')} on it, ${plural(onTerms.paused, 'is', 'are')} paused.${onTerms.paused > 0 ? ' Nothing new of theirs goes public until they agree to the new ones themselves.' : ''}`,
          control: link('/publishing/terms', 'New terms'),
        }),
        row({
          label: 'Single posts',
          id: 'key-member-single',
          hint: `A member can ask for one post alone, and it becomes public when you approve it. Single posts approved right now: ${String(singlePosts)}.`,
          control: link('/publishing/approvals#single-posts', 'Approvals'),
        }),
      ],
    });

    const key3 = section({
      title: 'Key 3: you approved',
      id: 'key-you',
      purpose:
        'You turn this one, and only on what a member asked for. You approve a member once; from then on their posts appear by themselves until they or you take it back. Nobody can publish for somebody else, not even you: the panel has no way to create a request.',
      scope: 'all',
      rows: [
        row({
          label: 'Requests waiting for you',
          id: 'key-you-waiting',
          hint:
            waiting > 0
              ? `${plural(waiting, 'request is', 'requests are')} waiting. Nothing of ${waiting === 1 ? 'it' : 'them'} is public until you decide.`
              : 'No request is waiting.',
          control: waiting > 0 ? linkButton('/publishing/approvals', 'Decide') : link('/publishing/approvals', 'Approvals'),
          ...(waiting > 0 ? { warn: 'A member is waiting for your answer.' } : {}),
        }),
        row({
          label: 'Groups where your approval is needed',
          id: 'key-you-groups',
          hint:
            approvalOff === 0
              ? 'In every group. A request waits until you decide.'
              : `Switched off for ${plural(approvalOff, 'group', 'groups')}: a request made there counts as approved the moment the member confirms it. In every other group a request waits for you.`,
          control: link('/publishing/approvals#groups', 'Approvals, groups'),
        }),
      ],
    });

    const never = section({
      title: 'What never becomes public',
      id: 'never',
      purpose:
        'Whatever the three keys stand at. This is decided in the database for every reader at once, so no page and no stream can show any of it.',
      scope: 'all',
      rows: [
        row({
          label: 'Anything a member said before they asked',
          id: 'never-before',
          wideText: true,
          hint: 'Asking counts forward only. The one exception is a single post the member points at and asks for.',
        }),
        row({
          label: 'Anything from somebody who did not ask',
          id: 'never-not-asked',
          hint: retention.enabled
            ? 'It stays private. And it is not kept: the content of messages from members who never touched consent at all is removed once it is older than the limit.'
            : 'It stays private. It is still kept, because automatic removal is switched off.',
          control: link('/publishing/retention', 'Retention'),
        }),
        row({
          label: 'The asking itself',
          id: 'never-talk',
          wideText: true,
          hint: 'The command, her questions and the member\'s answers while they agree to publish are never public, whatever is switched on.',
        }),
        row({
          label: 'What a member said while their posts were hidden',
          id: 'never-gap',
          wideText: true,
          hint: 'A member can hide their posts and show them again later. Showing them again brings back what was public before, and not what they said in between.',
        }),
        row({
          label: 'What a member wrote while new terms waited for their word',
          id: 'never-paused',
          wideText: true,
          hint: 'When you publish new terms, whoever agreed to older ones is paused until they agree to the new ones. What they wrote or changed in between stays private, also afterwards.',
        }),
        row({
          label: 'A message that was deleted, or that you took off the website',
          id: 'never-removed',
          hint: `A message its author deleted in the group cannot be made public again by anybody. Taken off the website by you right now: ${plural(takenDown, 'message', 'messages')}. That you can undo.`,
          control: link('/publishing/archive', 'Messages'),
        }),
        row({
          label: 'A file that cannot be cleaned, and anything in quarantine',
          id: 'never-files',
          hint: `A visitor only ever gets a copy cleaned of author, device, place and time. A file that cannot be cleaned is not published. ${
            quarantined > 0
              ? `${plural(quarantined, 'item is', 'items are')} in quarantine and served to nobody.`
              : 'Nothing is in quarantine.'
          }`,
          control: link('/publishing/media-safety', 'Media safety'),
        }),
        row({
          label: 'The name of a member who did not ask, in her replies',
          id: 'never-names',
          hint:
            archive.mentionGuard === 'withhold'
              ? 'A reply of hers that names such a member is not published at all.'
              : 'A reply of hers that names such a member is published with the name replaced.',
          control: link('/publishing/archive/recorded', 'What is published'),
        }),
      ],
    });

    const others = section({
      title: 'Not a member\'s words: her replies and channel posts',
      id: 'others',
      purpose: 'Two things on the website are yours and need no member\'s consent, because no member wrote them.',
      scope: 'all',
      rows: [
        row({
          label: 'Her own replies',
          id: 'others-replies',
          hint: 'You decide which kinds of her replies are public. An answer of hers is public only while the message it answers is public, and not when that message is a single post approved on its own.',
          control: link('/publishing/archive/recorded', 'What is published'),
        }),
        row({
          label: 'Posts from a channel',
          id: 'others-channels',
          hint: 'A channel post has no member. Whether a channel is public is one switch per channel.',
          control: link('/publishing/announcements', 'Announcements block'),
        }),
        row({
          label: 'Where it all shows',
          id: 'others-streams',
          hint: 'What is public appears in the streams on your website. Each stream shows the groups and channels chosen for it.',
          control: link('/publishing/streams', 'Streams and embeds'),
        }),
      ],
    });

    reply.type('text/html');
    return page({
      title: 'How publishing works',
      active: 'publishing:all',
      csrfToken: req.session?.csrfToken ?? '',
      body: html`${pageHead('publishing:all', {
        purpose:
          'Three keys: the group is recorded, the member asked, you approved. All three, or nothing a member says is public. Below: who turns each one, where, and what it stands at right now.',
      })}${tiles}${key1}${key2}${key3}${never}${others}`,
    });
  });
}
