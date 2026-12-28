/**
 * The admin media route (CCB-S3-013 §4).
 *
 * `GET /media/msg/:id` — one message's media, addressed by id, behind the ordinary
 * admin auth guard.
 *
 * This exists to replace an `@fastify/static` mount over the whole media tree.
 * That mount served any file under `MEDIA_ROOT` by path with no per-message check,
 * which was harmless while nothing in the archive was meant to be unreachable, and
 * became a hole the moment quarantine did: an escalated or hash-matched item could
 * not be deleted, but its bytes were still readable to any authenticated admin
 * session. "Accessible to nobody in normal operation" cannot be delivered by a
 * database state while a filesystem path still hands out the bytes.
 *
 * TWO INDEPENDENT GUARDS, because either one alone would be a single point of
 * failure for a rule this serious:
 *
 *  1. **The bytes are not here.** `quarantineMedia` moves a quarantined message's
 *     files out of `MEDIA_ROOT` into `QUARANTINE_ROOT`, which nothing serves. This
 *     route resolves under `MEDIA_ROOT` only, so a quarantined file is simply
 *     absent.
 *  2. **The route refuses anyway.** It checks the live hold state first and 403s,
 *     so a move that failed, was interrupted, or was never run does not silently
 *     become a served file.
 *
 * Unlike the public media route, this serves the ORIGINAL rather than the stripped
 * derivative: the operator moderating content needs to see what was actually sent,
 * metadata included. That is why it is admin-only and why it is worth addressing
 * by id rather than by path.
 */

import { stat } from 'node:fs/promises';

import type { FastifyInstance } from 'fastify';

import { writeAudit } from '../../db/audit.js';
import { liveHold } from '../../db/holds.js';
import { mediaPlaintextSize, readMediaRange } from '../../media/at-rest.js';
import { log } from '../../log.js';
import { servableMediaPath } from '../../media/quarantine.js';
import type { ViewContext } from '../server.js';

/** What may open inside the panel. Everything else is a download. */
const SHOWN_IN_PLACE = new Set([
  'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/bmp', 'image/heic', 'image/avif', 'image/tiff',
  'video/mp4', 'video/webm', 'video/quicktime', 'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/opus', 'audio/wav',
]);
const KEPT_AS: Readonly<Record<string, string>> = {
  'image/svg+xml': '.svg', 'application/pdf': '.pdf', 'text/plain': '.txt', 'application/zip': '.zip',
  'application/json': '.json', 'video/x-matroska': '.mkv', 'video/x-msvideo': '.avi',
};

export function registerAdminMedia(app: FastifyInstance, ctx: ViewContext): void {
  app.get<{ Params: { id: string } }>('/media/msg/:id', async (req, reply) => {
    const id = Number.parseInt(req.params.id, 10);
    // Bounded like the public media route: an out-of-range id would otherwise
    // raise inside the query rather than answering cleanly.
    if (!Number.isInteger(id) || id < 1 || id > Number.MAX_SAFE_INTEGER) {
      return reply.code(400).type('text/plain').send('Bad id');
    }

    const { rows } = await ctx.db.query<{ media_path: string | null; media_mime: string | null }>(
      'SELECT media_path, media_mime FROM messages WHERE id = $1',
      [id],
    );
    const row = rows[0];
    if (!row?.media_path) return reply.code(404).type('text/plain').send('Not found');

    // Guard 2. Checked BEFORE touching the filesystem, so the refusal does not
    // depend on the move having succeeded.
    const hold = await liveHold(ctx.db, id);
    if (hold && (hold.source === 'csam' || hold.state === 'escalated')) {
      log.warn(
        `Admin media: refused message ${id}; it is quarantined by hold ${hold.id} (${hold.source}/${hold.state}).`,
      );
      return reply
        .code(403)
        .type('text/plain')
        .send(
          'This item is quarantined and is not accessible. Release or resolve the hold on the ' +
            'Evidence holds page (Publishing, Reports and holds) if it should be readable again.',
        );
    }

    // Guard 1. Resolves under MEDIA_ROOT only and containment-checks the stored
    // path, which is built from a member-supplied filename.
    const abs = await servableMediaPath(ctx.cfg.mediaRoot, row.media_path);
    if (!abs) return reply.code(404).type('text/plain').send('Not found');

    const info = await stat(abs);
    if (!info.isFile()) return reply.code(404).type('text/plain').send('Not found');

    // Shown in place only when a browser can do nothing with it but show it. An SVG, a page or
    // anything unknown is a document of a stranger's, and would open as one of this panel's: it
    // is handed over as a file to keep, and even then as one that may run and load nothing.
    const mime = (row.media_mime ?? '').toLowerCase();
    const inline = SHOWN_IN_PLACE.has(mime);
    reply.header('content-type', inline ? mime : 'application/octet-stream');
    reply.header('content-disposition', inline ? 'inline' : `attachment; filename="message-${String(id)}${KEPT_AS[mime] ?? '.bin'}"`);
    reply.header('content-security-policy', "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox");
    // The PLAINTEXT length: an encrypted original is longer on disk than the image
    // it holds (CCB-S3-012).
    reply.header('content-length', String(await mediaPlaintextSize(abs)));
    // The admin surface is never cached anywhere (the console-wide `no-store` set
    // applies here too), and a quarantine decision must take effect at once.
    reply.header('cache-control', 'no-store');
    // Decrypted for the operator, and audited BECAUSE it is decrypted: viewing an
    // original is the one routine way plaintext leaves the custody boundary.
    await writeAudit(ctx.db, req.session?.username ?? 'unknown', 'media.view', `message:${id}`, {
      mime: row.media_mime,
    });
    return reply.send(await readMediaRange(abs));
  });
}
