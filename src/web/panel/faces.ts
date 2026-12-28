/**
 * The picture of a channel or a group, wherever the panel names one (CCB-S6-047).
 *
 * What is kept of them came with CCB-S6-043 (`db/source-pictures.ts`), where every public read asks
 * first whether it may be shown. The panel shows all of them to whoever is signed in, from an
 * address of its own that is behind the sign-in, and never through a public one. Without a picture
 * it is the first letter of the name.
 */

import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Queryable } from '../../db/pool.js';
import { groupSource } from '../../db/source-pictures.js';
import { html, type SafeHtml } from '../html.js';

const ADDRESS = '/media/source/';
/** The address says nothing about the source it is of. */
const idOf = (source: string): string => createHash('sha256').update(source).digest('hex').slice(0, 32);

/** What an option of a picker carries, for the script that shows it beside the choice. */
export interface FaceMark {
  src: string | null;
  letter: string;
}

export interface Faces {
  /** By a channel's key. */
  channel(key: string, name: string, small?: boolean): SafeHtml;
  /** By the numbers a group or a channel has with her bots. */
  group(ids: readonly number[], name: string, small?: boolean): SafeHtml;
  mark(ids: readonly number[], name: string): FaceMark;
}

/** The first character as a person reads it: a letter, a digit, or a whole emoji. */
export function letterOf(name: string): string {
  const read = [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(name.trim())].map((s) => s.segment);
  return (read.find((c) => /[\p{L}\p{N}]/u.test(c)) ?? read[0] ?? '?').toUpperCase();
}

export async function readFaces(db: Queryable): Promise<Faces> {
  const [pictures, channels] = await Promise.all([
    db.query<{ source: string; sha: string; at: Date | string }>(
      'SELECT source, source_sha AS sha, updated_at AS at FROM cinderella_source_pictures',
    ),
    db.query<{ id: string | number; key: string }>('SELECT source_group_id AS id, channel_key AS key FROM cinderella_bridge_channels'),
  ]);
  const has = new Map(pictures.rows.map((p) => [p.source, { sha: p.sha, at: new Date(p.at).getTime() }]));
  const keyOf = new Map(channels.rows.map((c) => [Number(c.id), c.key]));
  const address = (sources: readonly string[]): string | null => {
    const best = sources
      .flatMap((source) => {
        const p = has.get(source);
        return p ? [{ source, ...p }] : [];
      })
      .sort((a, b) => b.at - a.at)[0];
    return best ? `${ADDRESS}${idOf(best.source)}?v=${idOf(best.sha).slice(0, 8)}` : null;
  };
  const byNumber = (ids: readonly number[]): string | null =>
    address(ids.flatMap((id) => [...(keyOf.has(id) ? [keyOf.get(id) as string] : []), groupSource(id)]));
  const draw = (src: string | null, name: string, small = false): SafeHtml => {
    const cls = small ? 'face face-s' : 'face';
    const size = small ? '28' : '44';
    // The name stands beside it, so for somebody who does not see it the picture says nothing new.
    return src === null
      ? html`<span class="${cls}" aria-hidden="true">${letterOf(name)}</span>`
      : html`<img class="${cls}" src="${src}" alt="" width="${size}" height="${size}" loading="lazy" />`;
  };
  return {
    channel: (key, name, small) => draw(address([key]), name, small),
    group: (ids, name, small) => draw(byNumber(ids), name, small),
    mark: (ids, name) => ({ src: byNumber(ids), letter: letterOf(name) }),
  };
}

/** A small picture and the name it belongs to, inside a table or a line. */
export const withFace = (face: SafeHtml, name: string | SafeHtml): SafeHtml => html`<span class="wf">${face}<span>${name}</span></span>`;

export function registerFaces(app: FastifyInstance, db: Queryable): void {
  // Behind the sign-in like every address of the panel: only the public front is not.
  app.get<{ Params: { id: string } }>(`${ADDRESS}:id`, async (req, reply) => {
    const id = req.params.id;
    const { rows } = /^[0-9a-f]{32}$/.test(id)
      ? await db.query<{ picture: Uint8Array }>(
          `SELECT picture FROM cinderella_source_pictures WHERE left(encode(sha256(convert_to(source, 'UTF8')), 'hex'), 32) = $1`,
          [id],
        )
      : { rows: [] };
    const found = rows[0];
    if (!found) return reply.code(404).type('text/plain').send('Not found');
    return reply.type('image/jpeg').send(Buffer.from(found.picture));
  });
}
