/**
 * What a SimpleX chat command error actually says (CCB-S5-018).
 *
 * ── THE DEFECT THIS EXISTS FOR ───────────────────────────────────────────────
 *
 * The SDK throws the message "Chat command error (see chatError property)" and puts the
 * useful part on a property. Every catch site in this repository did
 * `err instanceof Error ? err.message : String(err)`, so what reached the operator's
 * dashboard was, verbatim:
 *
 *     Could not read the groups of bot "Rick Sanchez" ... : Chat command error (see
 *     chatError property)
 *
 * An instruction to look at a property, on a surface that cannot look at properties. The
 * operator reported it as an error with no error in it, and he was right: the message names
 * where the answer is and then does not go there.
 *
 * ── TWO CLASSES, AND THE MESSAGE TELLS THEM APART (corrected, CCB-S5-018) ────
 *
 * This header used to say the pointer message belongs to `ChatCommandError`. It does not,
 * and both halves of that sentence were wrong: `ChatCommandError` (the SDK's `api.ts`) puts
 * its detail on `.response` and has NO `.chatError` at all, and its messages are DESCRIPTIVE
 * strings written per call site ("error listing groups", "error getting connect plan").
 *
 * The pointer message comes from `ChatAPIError` (the SDK's `core.ts`), thrown by
 * `chatSendCmd` when the addon answers a top-level `{"error": <ChatError>}` envelope, with
 * that envelope on `.chatError`.
 *
 * The distinction is worth stating because it is free evidence: seeing the POINTER text
 * proves the core refused the command outright, rather than answering something the typed
 * wrapper did not expect. Reasoning is what propagates (D-171), and a reader who believes
 * the wrong class cannot read that signal.
 *
 * ── WHY IT DUCK-TYPES INSTEAD OF IMPORTING THE SDK ───────────────────────────
 *
 * `verify:runtime-host` asserts that the runtime's SDK-free files stay SDK-free, and this is
 * a describer, not a caller: it needs the SHAPE of the error, never the library. Importing
 * `simplex-chat` for an `instanceof` would put the SDK into a file whose whole value is being
 * drivable without a core.
 *
 * ── AND WHY `.response` IS INCLUDED ──────────────────────────────────────────
 *
 * `core.ts` already records that the SDK throws with `.chatError` UNDEFINED and the
 * successful answer on `.response` for at least one command (`apiChatItemReaction`, upstream
 * PR #7109). So an error carrying no `chatError` is not necessarily an error carrying no
 * information, and a describer that only read `chatError` would reproduce the same blank in a
 * different place.
 */

/**
 * The SimpleX server a failed command could not reach, by name, or null when that was not the
 * reason (CCB-S6-028). A person can act on a name; the address with its key they cannot read.
 * Read through `cause`, because a caller that adds words to an error wraps it.
 */
export function unreachableServer(err: unknown): string | null {
  const hostOf = (address: unknown): string | null =>
    typeof address === 'string' ? (/^(?:[a-z]+:\/\/)?(?:[^@/]+@)?([a-z0-9.-]+)/i.exec(address)?.[1] ?? null) : null;
  const DOWN = new Set(['NETWORK', 'TIMEOUT', 'HOST', 'UNEXPECTED']);
  const seen = new Set<unknown>();
  const look = (v: unknown): string | null => {
    if (typeof v !== 'object' || v === null || seen.has(v)) return null;
    seen.add(v);
    const o = v as Record<string, unknown>;
    const kind = (o['brokerErr'] as { type?: unknown } | undefined)?.type;
    if (o['type'] === 'BROKER' && typeof kind === 'string' && DOWN.has(kind)) return hostOf(o['brokerAddress']);
    // Through a second server it is the far one that did not answer.
    if (o['type'] === 'PROXY' && typeof o['relayServer'] === 'string') return hostOf(o['relayServer']);
    for (const inner of [...Object.values(o), v instanceof Error ? v.cause : undefined]) {
      const found = look(inner);
      if (found !== null) return found;
    }
    return null;
  };
  return look(err);
}

/** The same as one sentence for a page, or null. No address, no key, no JSON. */
export function plainServerError(err: unknown): string | null {
  const server = unreachableServer(err);
  return server === null
    ? null
    : `The SimpleX server ${server} could not be reached from this server, so nothing was joined. ` +
        'Try again in a few minutes. If it keeps failing, that server is down or this one is cut ' +
        'off from it. The full detail is in the server log.';
}

/** Both shapes the SDK throws (`ChatAPIError`, `ChatCommandError`). Duck-typed; see above. */
interface ChatCommandErrorish {
  message?: unknown;
  chatError?: unknown;
  response?: unknown;
}

/** The core's own name for what it did not find (`chatItemNotFound`), or null. */
export function storeErrorOf(err: unknown): string | null {
  const store = ((err as ChatCommandErrorish | null)?.chatError as { storeError?: { type?: unknown } } | undefined)?.storeError;
  return typeof store?.type === 'string' ? store.type : null;
}

/** JSON that cannot throw and cannot run away with the log line. */
function brief(value: unknown, max = 400): string | null {
  if (value === undefined || value === null) return null;
  try {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    if (typeof text !== 'string' || text === '' || text === '{}') return null;
    return text.length > max ? `${text.slice(0, max)}...` : text;
  } catch {
    return null;
  }
}

/**
 * One sentence naming what actually went wrong, for a log line and for the dashboard.
 *
 * Falls back to the plain message when there is nothing richer, so a non-SDK error reads
 * exactly as it did before and nothing is lost by routing every catch site through here.
 */
export function describeChatError(err: unknown): string {
  const base = err instanceof Error ? err.message : String(err);
  if (typeof err !== 'object' || err === null) return base;

  const e = err as ChatCommandErrorish;
  const detail = brief(e.chatError);
  const response = brief(e.response, 200);

  // The SDK's own message is a pointer rather than a description, so it is dropped once
  // there is something to point AT. Keeping both would put "see chatError property" in
  // front of the chatError, which is how the original line came to read as noise.
  const pointerOnly = base.includes('see chatError property');

  const parts: string[] = [];
  if (detail !== null) parts.push(detail);
  else if (!pointerOnly) parts.push(base);
  else parts.push('the SDK reported a chat command error and carried no detail with it');

  if (detail === null && response !== null) {
    // The `apiChatItemReaction` shape: no chatError, a successful response. Saying so is
    // the difference between "unknown failure" and "the command may in fact have worked".
    parts.push(`the command answered: ${response}`);
  }
  return parts.join('; ');
}
