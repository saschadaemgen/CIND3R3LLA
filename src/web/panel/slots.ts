/**
 * A section that is shown on a page whose view lives in another file (CCB-S6-035).
 *
 * The new structure puts things together that the code keeps apart: the runtime page of the
 * engine also holds the settings the conversation code owns. The file that owns the setting
 * and its handler keeps both, and offers its section here; the page that shows it asks for
 * what was offered. Neither imports the other.
 *
 * A slot is named by the page id of the structure it is shown on. Slots belong to the view
 * context they were registered with, so two consoles in one process (the checks build
 * several) never show each other's sections.
 */

import type { FastifyRequest } from 'fastify';
import type { SafeHtml } from '../html.js';

export type SlotRenderer = (req: FastifyRequest) => Promise<SafeHtml> | SafeHtml;

interface Slot {
  key: string;
  order: number;
  render: SlotRenderer;
}

const slots = new WeakMap<object, Map<string, Slot[]>>();

/**
 * Offers a section to a page. Lower `order` comes first; `key` names the section, so
 * offering it again replaces it.
 */
export function provideSlot(ctx: object, pageId: string, key: string, order: number, render: SlotRenderer): void {
  const pages = slots.get(ctx) ?? new Map<string, Slot[]>();
  slots.set(ctx, pages);
  const list = (pages.get(pageId) ?? []).filter((slot) => slot.key !== key);
  list.push({ key, order, render });
  list.sort((a, b) => a.order - b.order);
  pages.set(pageId, list);
}

/** Everything offered to a page, in order. Empty when nothing was. */
export async function renderSlots(ctx: object, pageId: string, req: FastifyRequest): Promise<SafeHtml[]> {
  const out: SafeHtml[] = [];
  for (const slot of slots.get(ctx)?.get(pageId) ?? []) {
    out.push(await slot.render(req));
  }
  return out;
}
