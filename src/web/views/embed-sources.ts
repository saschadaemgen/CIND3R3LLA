/**
 * "Visitors choose groups and channels" on a stream's page (CCB-S6-043, D-309), and the lines at the
 * top of it that say what a chosen channel still needs.
 *
 * With the switch on, the names below can be read by anybody. So every name that could be public
 * stands here before it is, filled in with the real one, and a group that is not listed here yet is
 * not offered to visitors.
 */

import type { EmbedSettings } from '../../db/embeds.js';
import { SOURCE_NAME_MAX } from '../../db/embeds.js';
import type { Room } from '../../capture/rooms.js';
import { STATE_WORDS } from '../../capture/channel-state.js';
import { html, raw, type SafeHtml } from '../html.js';
import type { Faces } from '../panel/faces.js';
import type { GroupChoice } from './embed-groups.js';
import { channelHref, destinations, STEPS_FORM, type ChannelChoice } from './embed-channels.js';
import { field, linkButton, notice, row, section, symbolFor, tag } from './ui.js';

const savedFor = (s: EmbedSettings, ids: readonly number[]): EmbedSettings['sources']['groups'][number] | undefined =>
  s.sources.groups.find((g) => g.ids.some((id) => ids.includes(id)));

const groupField = (ids: readonly number[]): string => `src_g_${ids.join('-')}`;
const channelField = (publicId: string): string => `src_c_${publicId}`;

export function sourcesSection(
  s: EmbedSettings,
  groups: readonly GroupChoice[],
  channels: readonly ChannelChoice[],
  faces: Faces,
): SafeHtml {
  const every = s.groupIds.length === 0;
  const rows: SafeHtml[] = [];
  for (const g of groups) {
    const saved = savedFor(s, g.ids);
    const inIt = every || g.ticked;
    rows.push(
      row({
        label: g.name,
        id: `source-group-${g.ids.join('-')}`,
        face: faces.group(g.ids, g.name),
        hint: `A group${inIt ? '' : ', not in this stream, so its name is shown nowhere'}. Empty: its real name.`,
        ...(s.sources.choose && inIt && !saved ? { warn: 'Not offered to visitors yet, because its name was not saved here. Save the page to offer it.' } : {}),
        control: field.text(groupField(g.ids), saved?.name ?? g.name, { maxlength: SOURCE_NAME_MAX, label: `Name visitors read for ${g.name}` }),
      }),
    );
  }
  for (const c of channels) {
    if (c.publicId === null) continue;
    rows.push(
      row({
        label: c.name,
        id: `source-channel-${c.publicId}`,
        face: faces.channel(c.key, c.name),
        hint: c.anonymised
          ? 'A channel that is shown without its name, so it is not offered and this name is shown nowhere.'
          : `A channel${every || c.ticked ? '' : ', not in this stream, so its name is shown nowhere'}. With the switch on, its posts carry this name too. Empty: its real name.`,
        control: field.text(channelField(c.publicId), s.sources.channels[c.publicId] ?? c.name, { maxlength: SOURCE_NAME_MAX, label: `Name visitors read for ${c.name}` }),
      }),
    );
  }
  return section({
    title: 'Visitors choose groups and channels',
    id: 'sources',
    scope: 'This stream',
    purpose:
      'A row above the stream with a tag for every group and every channel that has posts in it. A visitor presses one or several and sees only those.',
    rows: [
      row({
        label: 'Visitors may choose groups and channels',
        hint: 'With this on, the names below, and the pictures the groups and channels have in SimpleX, can be seen by anybody. Where the stream has several groups, a post also says which one it is from. The row appears from two on.',
        control: field.toggle('src_choose', s.sources.choose, { def: false }),
      }),
      ...rows,
    ],
  });
}

/** What the form says about it, joined with what is stored for names the page did not show. */
export function sourcesFromForm(
  body: Record<string, unknown>,
  stored: EmbedSettings['sources'],
  groups: readonly GroupChoice[],
  channels: readonly Pick<ChannelChoice, 'publicId' | 'name'>[],
): unknown {
  const said = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
  const kept = [...stored.groups];
  const names = { ...stored.channels };
  for (const g of groups) {
    const v = body[groupField(g.ids)];
    if (typeof v !== 'string') continue;
    const at = kept.findIndex((x) => x.ids.some((id) => g.ids.includes(id)));
    const next = { id: at >= 0 ? kept[at]?.id : undefined, ids: g.ids, name: said(v) || g.name };
    if (at >= 0) kept.splice(at, 1, next as (typeof kept)[number]);
    else kept.push(next as (typeof kept)[number]);
  }
  for (const c of channels) {
    if (c.publicId === null) continue;
    const v = body[channelField(c.publicId)];
    if (typeof v !== 'string') continue;
    // Only a name of its own is kept: the real one follows the channel when it is renamed.
    if (said(v) === '' || said(v) === c.name) delete names[c.publicId];
    else names[c.publicId] = said(v);
  }
  return { choose: body['src_choose'] === 'on', groups: kept, channels: names };
}

/* ── at the top of the page ───────────────────────────────────────────────── */

/** Pressed at the top, a step comes back to the top. The group to carry into goes with it. */
const topButton = (step: string, label: string): SafeHtml =>
  html`<button type="submit" form="${STEPS_FORM}" name="step" value="${step}@top" class="bt b2">${symbolFor(label)}${label}</button>`;

export function channelsAtTop(
  s: EmbedSettings,
  channels: readonly ChannelChoice[],
  rooms: readonly Room[],
  postsOf: ReadonlyMap<string, number>,
): SafeHtml {
  // One that was removed on purpose and brought nothing waits for nobody: its line below says so.
  const chosen = channels.filter(
    (c) => (c.ticked || c.asGroup.length > 0) && (c.holders.length > 0 || (postsOf.get(c.publicId ?? c.value) ?? 0) > 0),
  );
  return html`${chosen.map((c) => {
    const id = c.publicId ?? c.value;
    const posts = postsOf.get(id) ?? 0;
    const missing: string[] = [];
    const steps: SafeHtml[] = [];
    if (c.asGroup.length > 0) {
      missing.push('it was ticked as a group');
      steps.push(topButton(`move:${c.value}`, 'Move it to the channels'));
    } else if (c.holders.length === 0) {
      return notice(
        'plain',
        `${c.name}: ${String(posts)} ${posts === 1 ? 'post' : 'posts'} in this stream`,
        'The channel was removed, so nothing new arrives. What it brought stays until it is switched off below.',
      );
    } else if (c.joined === 'connecting') {
      return notice('plain', `${c.name}: ${STATE_WORDS.connecting.toLowerCase()}`, 'Channel Bridge says when it is done.');
    } else if (c.joined === 'gone' || c.joined === 'unfinished') {
      missing.push(STATE_WORDS[c.joined].replace(/^N/, 'n'));
      steps.push(linkButton(channelHref(c), 'Connect it again'));
    }
    else {
      if (!c.bridgeOn) missing.push('the Channel Bridge is switched off for its bot');
      if (c.carried.length === 0) {
        const into = destinations(c, rooms);
        const to = into.find((d) => s.groupIds.includes(d.id)) ?? into[0];
        missing.push('it goes into no group');
        const older = c.older === 1 ? '1 older post' : `${String(c.older)} older posts`;
        const on = (what: string, at: string, label: string): void => {
          // Posts from before never go out unasked: their number stands on the button, and a second one leaves them out.
          steps.push(topButton(`${what}:${id}${at}`, c.older > 0 ? `${label}, with ${older}` : label));
          if (c.older > 0) steps.push(topButton(`${what}-next:${id}${at}`, `${label}, from the next post on`));
        };
        if (c.paused[0]) on('resume', '', `Switch ${rooms.find((r) => r.records.some((x) => x.groupId === c.paused[0]?.destGroupId))?.displayName ?? 'its group'} on`);
        else if (to) on('carry', `@${to.value}`, `Switch ${to.name} on`);
      }
    }
    if (!c.published && c.asGroup.length === 0 && (c.joined === 'in' || c.joined === 'unknown' || c.posts > 0)) {
      missing.push('it is not public');
      steps.push(topButton(`publish:${id}`, `Make ${c.name} public`));
    }
    const count = `${String(posts)} ${posts === 1 ? 'post' : 'posts'}`;
    const link = html`<a class="tb" href="#channels">All about it</a>`;
    return missing.length > 0
      ? notice(
          'warn',
          posts > 0 ? `${c.name}: ${count} in this stream, and nothing new arrives` : `${c.name} is not in the stream yet`,
          `What is missing: ${missing.join(', and ')}.`,
          html`<span class="st-steps">${steps.length > 0 ? steps : link}</span>`,
        )
      : notice(
          'plain',
          `${c.name}: ${count} in this stream`,
          posts > 0
            ? 'Visitors see them now, among the other posts.'
            : 'Everything is set. The first one appears as soon as she has announced a post of it in the group.',
          posts > 0 ? tag('In the stream', 'on') : tag('Ready', 'plain'),
        );
  })}${raw('')}`;
}
