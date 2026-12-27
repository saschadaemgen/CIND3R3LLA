/**
 * System, Bots (CCB-S6-035): every bot of this deployment, and which one is being edited.
 */

import type { FastifyInstance } from 'fastify';
import { html, page } from '../html.js';
import type { ViewContext } from '../server.js';
import { pageHead } from './ui.js';

export function registerBots(app: FastifyInstance, _ctx: ViewContext): void {
  app.get('/system/bots', async (req, reply) => {
    reply.type('text/html');
    return page({
      title: 'Bots',
      active: 'system:bots',
      csrfToken: req.session?.csrfToken ?? '',
      body: html`${pageHead('system:bots')}`,
    });
  });
}
