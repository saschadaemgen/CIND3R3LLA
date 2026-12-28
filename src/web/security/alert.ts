/**
 * Optional security-event alerting hook (A4.5). Posts a compact JSON payload to
 * a configured HTTPS webhook. Off when no webhook URL is set. Best-effort: a failure
 * never breaks the auth path, and it is logged.
 *
 * It reaches the open internet only, see `security/outbound.ts` (CCB-S6-040).
 */

import type { SecuritySettings } from '../../security/settings.js';
import { postOutside, type OutboundDeps } from '../../security/outbound.js';
import { log } from '../../log.js';

export async function alertSecurityEvent(
  sec: SecuritySettings,
  event: string,
  details: Record<string, unknown>,
  deps?: OutboundDeps,
): Promise<void> {
  const url = sec.alerting.webhookUrl;
  if (!url) return;
  try {
    await postOutside(url, { source: 'cinderella-admin', event, at: new Date().toISOString(), details }, deps);
  } catch (err) {
    log.warn(`Security alert webhook failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}
