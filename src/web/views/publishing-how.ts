/**
 * Publishing, How publishing works (CCB-S6-035): the three keys, and where each is turned.
 */

import type { FastifyInstance } from 'fastify';
import { html, page } from '../html.js';
import type { ViewContext } from '../server.js';
import { pageHead } from './ui.js';

export function registerPublishingHow(app: FastifyInstance, _ctx: ViewContext): void {
  app.get('/publishing', async (req, reply) => {
    reply.type('text/html');
    return page({
      title: 'How publishing works',
      active: 'publishing:all',
      csrfToken: req.session?.csrfToken ?? '',
      body: html`${pageHead('publishing:all')}`,
    });
  });
}
