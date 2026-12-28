/**
 * Moderation: the rules, who is held right now, and the record (CCB-S4-032, D-136; pages
 * rebuilt in sections under CCB-S6-035).
 *
 * ── WHAT THESE PAGES PROMISE AND WHAT THEY DO NOT ────────────────────────────
 *
 * Enforcement SHIPS OBSERVING. Every page says so in its own words rather than in one
 * banner the operator learns to scroll past, because the difference between "she muted
 * four people last night" and "she would have" is the whole product. While enforcing
 * cannot be switched on, no switch for it is drawn: the row says why, and what is owed
 * first. A control that offered `enforce` and then quietly did nothing would be exactly
 * the dead toggle this project refuses to ship.
 *
 * The Active page is empty by construction while every row is observed, and it says
 * that rather than looking broken.
 *
 * ── WHAT A LADDER IS ON THE PAGE ─────────────────────────────────────────────
 *
 * A section with one row per step: from how many violations, what happens, and for how
 * long. Each ladder is ONE form, because `ladderFrom` rebuilds a whole ladder from what its
 * form sent: a ladder split over two forms would blank the half that was not sent.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  ARMING_UNLOCKED,
  DEFAULT_MODERATION_RULES,
  ENFORCEMENT_ACTIONS,
  ENFORCEMENT_ACTION_NAMES,
  LADDER_RUNGS,
  type EnforcementAction,
  type ModerationRules,
} from '../../moderation/rules.js';
import {
  botModerationRules,
  listViolations,
  updateModerationRules,
  type ViolationRow,
  ARM_CONFIRMATION,
  findSanction,
  listActiveSanctionsDetailed,
  listSanctionsDetailed,
  markSanctionUndone,
  updateModerationMode,
  type ActiveSanctionRow,
} from '../../moderation/store.js';
import { invalidateModerationRules } from '../../moderation/service.js';
// The panel can act, and it acts through exactly the same port and the same restore
// function the expiry job uses. Two reversal paths that did not share code would be two
// chances to put a member back as the wrong thing.
import { restoreSanction } from '../../moderation/apply.js';
import { enforcementAvailable, liveEnforcementPort } from '../../bot/enforcement.js';
import { writeAudit } from '../../db/audit.js';
import { listBotOnboardingProfiles, type SdkGroupRole } from '../../profiles/bot-onboarding.js';
import { html, page, raw, type SafeHtml } from '../html.js';
import type { ViewContext } from '../server.js';
import {
  actionForm,
  field,
  fmtDate,
  linkButton,
  notice,
  pageHead,
  row,
  section,
  table,
  tag,
  textLink,
  type Control,
} from './ui.js';
import { resolveSelectedBot, type SelectedBot } from '../selected-bot.js';
import { failureText } from '../failure.js';

const ROLES: SdkGroupRole[] = [
  'owner',
  'admin',
  'moderator',
  'member',
  'author',
  'observer',
  'relay',
];

/** The SimpleX group roles, as a person reads them. The stored word stays in the data. */
const ROLE_NAMES: Record<SdkGroupRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  moderator: 'Moderator',
  member: 'Member',
  author: 'Author',
  observer: 'Observer',
  relay: 'Relay',
};

function roleName(role: SdkGroupRole | null | undefined): string {
  return role ? (ROLE_NAMES[role] ?? role) : 'unknown';
}

/** A sentence written over several lines of source, as the one line it is on the page. */
function one(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function bodyString(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  return typeof value === 'string' ? value : '';
}

/**
 * The words beside each choice of "what happens".
 *
 * The person-readable names come from the one place they live (CCB-S5-064): the choice,
 * the step's label, the Log and the Active page all read ENFORCEMENT_ACTION_NAMES, so
 * they cannot drift from each other or from what the site quotes.
 */
const ACTION_DETAIL: Record<EnforcementAction, string> = {
  none: ' (skipped)',
  warn: '',
  mute: ' (role to Observer)',
  block: '',
  remove: ' (from the group)',
};

/**
 * The one sentence per action is written once, in the moderation module, and is not this
 * file's to change. It calls this place "this console"; the place is the Admin Panel now, so
 * the word is put right where it is shown.
 */
function forPanel(text: string): string {
  return text.replace(/\bthis console\b/g, 'this panel');
}

/** The stored action string, worn as its person-readable name; the raw word stays in the data. */
function actionName(action: string): string {
  return (ENFORCEMENT_ACTION_NAMES as Record<string, { name: string }>)[action]?.name ?? action;
}

/**
 * The index of the step whose count is derived from the number of warnings, or -1.
 *
 * Mirrors `deriveFromWarningCount`: the first live step after the live `warn` step. Kept
 * here rather than exported from the rules module because it is a rendering question,
 * and getting it wrong renders a field editable that the normaliser would overwrite,
 * which the check on this page catches.
 */
function derivedRungIndex(rules: ModerationRules): number {
  if (rules.warningCount <= 0) return -1;
  const live = rules.enforcement
    .map((rung, index) => (rung.action === 'none' ? -1 : index))
    .filter((index) => index >= 0);
  const warnAt = live.find((index) => rules.enforcement[index]!.action === 'warn');
  if (warnAt === undefined) return -1;
  return live.find((index) => index > warnAt) ?? -1;
}

/* ── The parts a step is made of ───────────────────────────────────────── */

/** One number of a step, with the words that say what it counts. A label, so it has a name. */
function numberPart(
  name: string,
  value: number,
  min: number,
  max: number,
  before: string,
  after: string,
): SafeHtml {
  return html`<label class="mst-f"
    ><span class="un">${before}</span>${field.number(name, value, { min, max, step: 1 }).html}<span class="un"
      >${after}</span
    ></label
  >`;
}

/**
 * Several controls that are one setting: a step, or the set of exempt roles.
 *
 * The controls carry no `data-default`, on purpose: the note "Changed. Default: ..." is
 * about the step as a whole, and the panel's script switches that note by ONE control's
 * default, so with two it would hide the note when either was put back. Stated from what is
 * saved, it is true until the next save.
 *
 * Laid out under the label, the full width of the row, so a step reads as one line:
 * "from 5 violations, then Mute, a mute lasts 600 seconds".
 */
function composite(parts: SafeHtml, changed: boolean, defaultText: string): Control {
  return { html: html`<span class="mst">${parts}</span>`, changed, defaultText, wide: true };
}

/* ── Rules: the mode ───────────────────────────────────────────────────── */

/**
 * The mode, and the switch that turns recordings into consequences.
 *
 * ── WHY ARMING COSTS A TYPED WORD AND DISARMING COSTS NOTHING ────────────────
 *
 * The confirmation is a TYPED WORD, not a tick and not a dialog, for the reason
 * `updateModerationRules` already gives about the ordering guarantee: a box is something
 * an operator ticks once and then ticks forever. Typing cannot happen by a stray click or
 * by a browser restoring a form.
 *
 * Going back to observing has no confirmation at all. Friction belongs on the direction
 * that increases harm, and an operator who wants enforcement to stop must be able to make
 * it stop now. Same asymmetry as the consent path, where taking it back is always cheaper
 * than giving it.
 *
 * ── THE SCOPE OF ARMING, WHICH NEEDED A JUDGEMENT (CCB-S5-017, D-170) ────────
 *
 * There are TWO things here and they have different scopes. `moderation_mode` is a column
 * on `cinderella_bot_profiles`, so which mode a bot is in is PER BOT and correctly so: once
 * arming is possible at all, one bot may enforce in a strict group while another only
 * observes. `ARMING_UNLOCKED` is a code constant, so whether arming is possible AT ALL is a
 * property of the BUILD, not of a bot and not even of a deployment's settings. The top bar
 * cannot vary it and no operator can set it.
 *
 * So the mode stays per bot and the section says the gate is deployment-wide, which is the
 * D-155 shape: a control that cannot be per bot says so, with the reason, instead of being
 * offered and then refusing.
 */
function modeSection(rules: ModerationRules, csrf: string, botId: number, botName: string | null): SafeHtml {
  const armed = rules.mode === 'enforce';

  const current = row({
    label: 'Current mode',
    id: 'mode-now',
    wideText: true,
    hint: armed
      ? html`Enforcing. When a step is reached, it happens: a mute changes the member's role to
          observer, a block hides their messages from everyone, a removal takes them out of the group.
          Every step is written to the <a href="/moderation/log">Log</a> marked enforced, and every
          mute stands on <a href="/moderation/active">Active</a> until it is lifted.`
      : html`Observing. Every step that would be taken is worked out and written to the
          <a href="/moderation/log">Log</a> marked observed, and nothing is done to anybody: no role is
          changed, nobody is blocked, nobody is removed. A warning is still said in the chat, because
          it changes nothing for the member. This is how the counts get tuned against real traffic
          without silencing half a group by accident.`,
    control: html`<span class="tag ${armed ? 'tag-on' : 'tag-off'}" data-mode="${rules.mode}"
      >${armed ? 'Enforcing' : 'Observing'}</span
    >`,
  });

  let change: SafeHtml;
  if (armed) {
    change = row({
      label: 'Stop enforcing',
      id: 'mode-stop',
      hint: html`Holds from the next message on. Steps already applied stay applied: this stops new
        ones, it does not lift old ones. Lift those on <a href="/moderation/active">Active</a>.`,
      control: actionForm({
        action: '/moderation/mode',
        csrf,
        label: 'Stop enforcing',
        fields: { bot: botId, mode: 'observe' },
      }),
    });
  } else if (!ARMING_UNLOCKED) {
    change = row({
      label: 'Switch to enforcing',
      id: 'mode-arm',
      wideText: true,
      hint: one(`Enforcement is built but not yet unlocked. Everything a step that can be taken back
        needs is in place and checked: she remembers the role a muted member held, a timed mute ends
        through the durable queue, an ending that gets lost shows on Active as overdue, and any mute
        can be lifted by hand. The failures are checked too: a role change that fails writes no
        line claiming it worked, and a member whose role is unknown is never muted at all. What is
        missing is proof against a real group with a real second member: an actual mute applied and
        lifted, a moderator restored as a moderator and not as a plain member, and an ending that
        fires on time.`),
      blocked: html`Cannot be switched on from this page. Until that proof exists the switch is closed
        in the program itself: a developer sets <code>ARMING_UNLOCKED</code> in
        <code>src/moderation/rules.ts</code> after those checks.`,
    });
  } else {
    change = row({
      label: 'Switch to enforcing',
      id: 'mode-arm',
      free: true,
      hint: html`A mute can be taken back: she remembers the role the member held and puts it back
        when the time is up, or when you lift it by hand. A block and a removal cannot be taken back
        from here and have to be undone in your own SimpleX app.`,
      warn: one(`Read this first. While enforcing, members can be muted, blocked and removed by rule,
        automatically, without anybody being asked first. The steps below decide who and when.
        Nobody looks at it in between.`),
      control: html`<form method="post" action="/moderation/mode" class="mod-arm">
        <input type="hidden" name="_csrf" value="${csrf}" />
        <input type="hidden" name="bot" value="${String(botId)}" />
        <input type="hidden" name="mode" value="enforce" />
        <label class="mst-f"
          ><span class="un">Type ${ARM_CONFIRMATION} to confirm</span
          ><span class="fw fw-num"
            ><input class="fd" name="confirm" autocomplete="off" placeholder="${ARM_CONFIRMATION}" required /></span
        ></label>
        <button type="submit" class="bt b1">Arm enforcement</button>
      </form>`,
    });
  }

  return section({
    title: 'Mode',
    id: 'mode',
    scope: 'bot',
    botName,
    purpose: one(`Whether a step is only written down, or carried out on the member. The mode and both
      ladders below belong to the bot selected in the top bar; another bot keeps its own. Whether
      enforcing can be switched on at all is not per bot: it is fixed in the program for the whole
      deployment, so switching bots does not change it.`),
    rows: [
      current,
      change,
      row({
        label: 'The count decides, and nothing else does',
        id: 'mode-count',
        wideText: true,
        hint: one(`A violation is counted in the database, the numbers on this page are yours, and the
          step follows from comparing the two. No model output is read to choose a step, armed or
          not. She may say something about a step in her own voice; she never picks one.`),
      }),
    ],
  });
}

/* ── Rules: how sharply she answers ────────────────────────────────────── */

function toneSection(rules: ModerationRules, csrf: string, botId: number, botName: string | null): SafeHtml {
  const d = DEFAULT_MODERATION_RULES;

  const steps = rules.verbal.map((rung, index) => {
    const shipped = d.verbal[index];
    return row({
      label: `Tone step ${String(index + 1)}`,
      id: `tone-step-${String(index + 1)}`,
      wideText: true,
      // What the step DOES, derived from what is saved, so the words cannot lie. These steps
      // sharpen her tone and do nothing else, which is why they carry no names of
      // consequences: calling them Warning or Mute would be false four times over.
      hint:
        rung.sharpnessBonus > 0
          ? `From ${String(rung.threshold)} violations on, this step sharpens her tone by +${String(rung.sharpnessBonus)}.`
          : // NOT "does nothing": the highest step reached WINS, so a step with 0 at a higher
            // count overrides the sharper steps below it and puts her back on the base voice
            // (CCB-S5-064's review caught the first wording claiming otherwise).
            `From ${String(rung.threshold)} violations on, this step puts her tone back to the base, even where a lower step sharpened it.`,
      control: composite(
        html`${numberPart(`verbal.${String(index)}.threshold`, rung.threshold, 1, 100000, 'from', 'violations')}
        ${numberPart(`verbal.${String(index)}.sharpnessBonus`, rung.sharpnessBonus, 0, 9, 'sharper by', 'of 9')}`,
        shipped !== undefined &&
          (rung.threshold !== shipped.threshold || rung.sharpnessBonus !== shipped.sharpnessBonus),
        shipped ? `from ${String(shipped.threshold)} violations, sharper by ${String(shipped.sharpnessBonus)}` : '',
      ),
    });
  });

  return section({
    title: 'How sharply she answers',
    id: 'tone',
    scope: 'bot',
    botName,
    form: { action: '/moderation/rules', csrf, hidden: { bot: botId, section: 'verbal' } },
    purpose: html`A violation today is one thing: a member calling her by a nickname instead of her
      name. It is counted per member and per group. Each repeat inside the time span makes her answer
      sharper than the sharpness set on <a href="/character/personality">Personality</a>, and she
      relaxes by herself as the violations grow old. The highest step reached decides. This is tone and
      nothing else: it changes nothing for the member, so it holds in both modes.`,
    rows: [
      ...steps,
      row({
        label: 'Exempt roles are spared the sharper tone too',
        hint: one(`On: the roles switched on under "She never acts against" in the next section also keep
          her ordinary tone. Off: a cheeky admin can still get a sharp answer, because a sharper
          sentence takes nothing from anybody.`),
        control: field.toggle('verbalExemptsStaff', rules.verbalExemptsStaff, { def: d.verbalExemptsStaff }),
      }),
    ],
    advanced: [
      row({
        label: 'How long a violation counts toward her tone',
        hint: one(`The time span, in seconds: 600 is ten minutes, 3600 an hour. A violation older than this
          no longer sharpens her. There is no separate setting for relaxing: growing older than this
          is the relaxing.`),
        control: field.number('verbalWindowSeconds', rules.verbalWindowSeconds, {
          min: 10,
          max: 604800,
          step: 1,
          unit: 'seconds',
          def: d.verbalWindowSeconds,
        }),
      }),
    ],
  });
}

/* ── Rules: what happens to the member ─────────────────────────────────── */

/**
 * What one step does, from what is SAVED for it and from the mode: the line under its name.
 *
 * Every step has one, so no step is a bare row of fields. It says what happens in THIS mode,
 * because "the member is muted" over a deployment that only observes is the sentence this
 * whole page is written against.
 */
function stepLine(
  rung: ModerationRules['enforcement'][number],
  rules: ModerationRules,
  armed: boolean,
): string {
  const from = `From ${String(rung.threshold)} violations on`;
  switch (rung.action) {
    case 'none':
      return 'Skipped. A higher step still holds.';
    case 'warn':
      return rules.warningCount === 0
        ? 'Skipped, because "Warnings before the next step" is 0: she says no warning.'
        : `${from}, she says the warning in the chat with the count, on every violation until the next step is reached. Said in both modes, because it changes nothing for the member.`;
    case 'mute': {
      const span =
        rung.durationSeconds === 0 ? 'until you lift it' : `for ${String(rung.durationSeconds)} seconds`;
      return armed
        ? `${from}, the member's role is changed to observer ${span}, then put back.`
        : `${from}, a mute ${span} is written to the Log. Nothing is done to the member while observing.`;
    }
    case 'block':
      return armed
        ? `${from}, the member's messages are hidden from everyone. They stay in the group, and it cannot be taken back from this panel.`
        : `${from}, a block is written to the Log. Nothing is done to the member while observing.`;
    case 'remove':
      return armed
        ? `${from}, the member is removed from the group. It cannot be taken back from this panel.`
        : `${from}, a removal is written to the Log. Nothing is done to the member while observing.`;
  }
}

function memberSection(rules: ModerationRules, csrf: string, botId: number, botName: string | null): SafeHtml {
  const d = DEFAULT_MODERATION_RULES;
  const armed = rules.mode === 'enforce';
  // Which step's count the number of warnings owns. Shown and not editable rather than
  // hidden: an operator needs to see the number they are steering, they just must not be
  // able to type a second, contradicting one.
  const derivedRung = derivedRungIndex(rules);

  const steps = rules.enforcement.map((rung, index) => {
    const shipped = d.enforcement[index];
    const derived = derivedRung === index;
    // The step's NAME follows its SAVED choice, never its position (CCB-S5-064): a step is a
    // slot whose choice is the select beside it, so a fixed name per position would go false
    // on the next save. The number stays, because the number is what the records keep.
    //
    // And the name states what WOULD HAPPEN, which for a warning step with the number of
    // warnings at 0 is nothing: the operator chose no warnings and the decision code skips
    // it. "Warning" at full strength there would be the label that lies.
    const name =
      rung.action === 'warn' && rules.warningCount === 0
        ? 'Warning, not said while warnings are 0'
        : ENFORCEMENT_ACTION_NAMES[rung.action].name;

    const count = derived
      ? html`<label class="mst-f"
          ><span class="un">from</span
          ><span class="fw fw-num"
            ><input class="fd" type="number" value="${String(rung.threshold)}" readonly disabled data-derived /></span
          ><span class="un">violations</span></label
        >`
      : numberPart(`enforcement.${String(index)}.threshold`, rung.threshold, 1, 100000, 'from', 'violations');

    return row({
      label: `Step ${String(index + 1)}: ${name}`,
      id: `member-step-${String(index + 1)}`,
      wideText: true,
      hint: stepLine(rung, rules, armed),
      // Why the count of this step cannot be typed, said as the reason it is: beside the
      // field that is closed, and marked as one.
      ...(derived
        ? {
            blocked:
              'Its count is not typed here: it is the count of the warning step plus "Warnings before the next step", so the two cannot disagree. Change either of those to move it.',
          }
        : {}),
      control: composite(
        html`${count}
          <label class="mst-f mst-sel"
            ><span class="un">then</span>${field.select(
              `enforcement.${String(index)}.action`,
              rung.action,
              ENFORCEMENT_ACTIONS.map((a) => [a, `${ENFORCEMENT_ACTION_NAMES[a].name}${ACTION_DETAIL[a]}`] as const),
            ).html}</label
          >
          ${numberPart(
            `enforcement.${String(index)}.durationSeconds`,
            rung.durationSeconds,
            0,
            31536000,
            'a mute lasts',
            'seconds',
          )}`,
        shipped !== undefined &&
          ((!derived && rung.threshold !== shipped.threshold) ||
            rung.action !== shipped.action ||
            rung.durationSeconds !== shipped.durationSeconds),
        shipped
          ? `from ${String(shipped.threshold)} violations, ${ENFORCEMENT_ACTION_NAMES[shipped.action].name}, a mute lasts ${String(shipped.durationSeconds)} seconds`
          : '',
      ),
    });
  });

  const exemptNow = ROLES.filter((role) => rules.exemptRoles.includes(role));
  const exemptShipped = ROLES.filter((role) => d.exemptRoles.includes(role));

  return section({
    title: armed ? 'What happens to the member' : 'What would happen to the member',
    id: 'member',
    scope: 'bot',
    botName,
    form: { action: '/moderation/rules', csrf, hidden: { bot: botId, section: 'enforcement' } },
    purpose: armed
      ? one(`The mode is enforcing: a step that is reached is carried out and written to the Log. Set a
          step to "Does nothing" to keep the ladder short; a skipped step does not stop a higher one.`)
      : one(`The mode is observing: every step below is worked out and written to the Log, and nothing
          more. Only the warning is said in the chat. Set a step to "Does nothing" to keep the ladder
          short; a skipped step does not stop a higher one.`),
    rows: [
      row({
        label: 'Warnings before the next step',
        hint: one(`She warns on every violation while the warning step applies, so this number is exactly
          how many warnings a member hears before the next step is reached. 0 means no warnings at all.`),
        control: field.number('warningCount', rules.warningCount, {
          min: 0,
          max: 100,
          step: 1,
          unit: 'warnings',
          def: d.warningCount,
        }),
      }),
      ...steps,
      row({
        label: 'She never acts against',
        id: 'exempt-roles',
        wideText: true,
        hint: one(`Members holding one of these roles in the group are never warned, muted, blocked or
          removed. She cannot act against an owner in any case, because SimpleX does not let a bot
          outrank one; keeping Owner on means she never tries and fails.`),
        control: composite(
          html`${ROLES.map(
            (role) =>
              html`<label class="mck"
                ><input type="checkbox" name="exempt:${role}" ${rules.exemptRoles.includes(role) ? raw('checked') : ''} /><span
                  >${ROLE_NAMES[role]}</span
                ></label
              >`,
          )}`,
          exemptNow.join(',') !== exemptShipped.join(','),
          exemptShipped.map((role) => ROLE_NAMES[role]).join(', '),
        ),
      }),
      row({
        label: 'Say a step in the chat when it is applied',
        hint: one(`On: when a mute, a block or a removal has been carried out, she says so in the group.
          That only happens while enforcing; while observing nothing is applied, so nothing is said.
          The warning is not part of this: it is said in both modes.`),
        control: field.toggle('announce', rules.announce, { def: d.announce }),
      }),
      row({
        label: 'The words she uses',
        id: 'member-words',
        hint: 'The warning with its count, and the sentence for an applied step, are hers to word. Both stand with her other fixed sentences.',
        control: textLink('/character/voice', 'Voice and texts'),
      }),
    ],
    advanced: [
      row({
        label: 'How long a violation counts toward a step',
        hint: one(`The time span, in seconds: 600 is ten minutes, 3600 an hour. Counted apart from the
          span for her tone, so her tone can relax sooner than the count for a step does.`),
        control: field.number('enforcementWindowSeconds', rules.enforcementWindowSeconds, {
          min: 10,
          max: 604800,
          step: 1,
          unit: 'seconds',
          def: d.enforcementWindowSeconds,
        }),
      }),
    ],
    body: html`<div class="cb">
      <p class="mod-lh">What each action does</p>
      <dl class="kv">
        ${ENFORCEMENT_ACTIONS.filter((a) => a !== 'none').map(
          (action) =>
            html`<div>
              <dt>${ENFORCEMENT_ACTION_NAMES[action].name}</dt>
              <dd>${forPanel(ENFORCEMENT_ACTION_NAMES[action].whatItDoes)}</dd>
            </div>`,
        )}
      </dl>
      <p class="mut">
        The first step that does something must be a Warning: a ladder that goes further without ever
        warning is refused when it is saved, and again when enforcing is switched on. The one exception
        is deliberate: with "Warnings before the next step" at 0 you chose no warnings at all, the
        warning step is skipped, and neither check refuses. "A mute lasts" counts only on a step that
        mutes; there, 600 is ten minutes, and 0 means until you lift it.
      </p>
    </div>`,
  });
}

function rulesBody(rules: ModerationRules, csrf: string, bot: { id: number; displayName: string }): SafeHtml {
  return html`${modeSection(rules, csrf, bot.id, bot.displayName)}${toneSection(rules, csrf, bot.id, bot.displayName)}${memberSection(
    rules,
    csrf,
    bot.id,
    bot.displayName,
  )}
  ${
    // The distinction is made plainly, because the two are easy to confuse and do completely
    // different things.
    notice(
      'plain',
      'This is not the limit on the Nicknames page',
      html`That limit stops her answering after so many nicknames in a row: she goes quiet, and
        nothing happens to the member. The ladders on this page are about the member: one changes how
        she sounds, the other decides what is done about them. A member can reach that limit and climb
        these ladders in the same minute, and the two do not know about each other.`,
      linkButton('/conversation/nicknames', 'Nicknames'),
    )
  }`;
}

function noBot(): SafeHtml {
  return notice(
    'warn',
    'There is no bot yet',
    'Moderation belongs to a bot: its rules, the members it holds and its record. Create a bot first.',
    linkButton('/engine/bot-setup?new=1', 'Create a bot'),
  );
}

/* ── Active ────────────────────────────────────────────────────────────── */

/**
 * Who is actually held by something, and how to let them out.
 *
 * ── WHY OVERDUE IS A LINE ON THIS PAGE AND NOT A LOG LINE ────────────────────
 *
 * A mute is a promise with a deadline. The expiry job is what keeps it, and the job can be
 * lost: a crash between the row committing and the job being accepted, a dead-lettered
 * retry, a queue that was never started. In every one of those cases the member stays an
 * observer forever and nothing anywhere says so, because the step still looks exactly
 * like a mute that has not ended yet.
 *
 * So overdue is computed on read (`expires_at` passed, `expired_at` still null) and shown
 * in amber at the top of the page the operator already looks at. CCB-S4-032's query excluded
 * these rows by filtering on `expires_at > now`, which was right while nothing could
 * end and is exactly wrong now.
 */
function activeBody(active: ActiveSanctionRow[], csrf: string, botName: string | null): SafeHtml {
  const overdue = active.filter((entry) => entry.overdue).length;

  const list =
    active.length === 0
      ? html`<div class="cb">
          <p>
            <strong>Nobody.</strong> Either nothing has been applied, or everything that was applied has
            since been lifted. A mute leaves this page when the role has actually been put back, not
            when its time runs out, so an empty page here means nobody is being held by anything.
          </p>
        </div>`
      : html`${table(
            ['Since', 'Member', 'Group', 'Step', 'Role before', 'Ends', ''],
            active.map(
              (entry) => html`<tr ${entry.overdue ? raw('data-overdue') : ''}>
                <td class="mod-nw mut">${fmtDate(entry.decidedAt)}</td>
                <td>${entry.memberDisplayName}</td>
                <td class="mut">${String(entry.groupId)}</td>
                <td>${tag(actionName(entry.action), 'on')}</td>
                <td class="mut">${roleName(entry.previousRole)}</td>
                <td class="mod-nw">
                  ${entry.expiresAt
                    ? entry.overdue
                      ? tag(`overdue since ${fmtDate(entry.expiresAt)}`, 'warn')
                      : html`<span class="mut">${fmtDate(entry.expiresAt)}</span>`
                    : html`<span class="mut">when you lift it</span>`}
                </td>
                <td>
                  ${entry.action === 'mute'
                    ? actionForm({
                        action: '/moderation/undo',
                        csrf,
                        label: 'Lift now',
                        fields: { id: entry.id },
                        small: true,
                        confirm: {
                          ask: `Lift the mute on ${entry.memberDisplayName} now? Their role goes back to ${roleName(entry.previousRole)}.`,
                          yes: 'Yes, lift it',
                          done: 'Lifted',
                          gone: 'tr',
                        },
                      })
                    : html`<span class="mut sm">cannot be taken back here</span>`}
                </td>
              </tr>`,
            ),
            760,
          )}
          <div class="cb">
            <p class="mut">
              "Group" is the number ${botName ?? 'this bot'} knows the group by. "Role before" is the role
              the member held before the mute, and it is what they are put back to. A block or a removal
              is not ended by time and cannot be taken back from this page: undo those in your own
              SimpleX app.
            </p>
          </div>`;

  return html`${overdue > 0
    ? notice(
        'warn',
        `${String(overdue)} step(s) are past their end and have not been lifted`,
        'The automatic lifting did not run for these, so the members are still held. Lift them below.',
      )
    : ''}
  ${section({
    // The bot is NAMED (CCB-S5-017). This list once read across every bot with no column
    // saying whose, so an operator could not tell which bot held whom. It is one bot's, and
    // the band says which rather than leaving it to be inferred.
    title: 'Held right now',
    id: 'held',
    scope: 'bot',
    botName,
    purpose: html`Members under a step ${botName ?? 'this bot'} applied that has not been lifted, by
      time or by hand. Another bot's are on its own page: choose it in the top bar. What is decided
      while <a href="/moderation/rules#mode">observing</a> never appears here, because nothing was
      applied.`,
    body: list,
  })}`;
}

/* ── Log ───────────────────────────────────────────────────────────────── */

/**
 * The Log, where "what actually happened to whom" has to be readable at a glance.
 *
 * THREE OUTCOMES, NOT TWO (CCB-S4-035). Observation had only one axis worth showing,
 * because nothing ever happened. Armed, a decided step lands in one of three states and
 * an operator who cannot tell them apart cannot tell a working ladder from a broken one:
 *
 *   observed  - the mode was observing, nothing was attempted.
 *   enforced  - it was attempted and it worked.
 *   failed    - it was attempted and it did not, and the member is unaffected.
 *
 * The third is the one that must not hide. A ladder quietly failing every mute looks
 * identical to a ladder that is working, unless the failure is on the page in amber with
 * the reason next to it. Refusals (an unknown role, an owner, a missing member id) are
 * failures too and carry their reason in the same column, so they read as policy rather
 * than as fault.
 *
 * TWO QUESTIONS, TWO COLUMNS: what happened to the member, and whether she said it.
 */
function logBody(
  sanctions: ActiveSanctionRow[],
  violations: ViolationRow[],
  botName: string | null,
): SafeHtml {
  const who = botName ?? 'this bot';

  const steps = section({
    title: 'Steps decided',
    id: 'steps',
    scope: 'bot',
    botName,
    aside: textLink('/moderation/rules', 'Change the rules'),
    purpose: one(`Showing what ${who} decided, newest first, the last 100. Each bot keeps its own record:
      choose another bot in the top bar to see its. "Outcome" is what happened to the member: observed
      means nothing was attempted, enforced means it was applied, failed means it was attempted and did
      not apply, so the member is unaffected. "Said in the chat" is whether she said it.`),
    body:
      sanctions.length === 0
        ? html`<div class="cb">
            <p class="mut">
              No step has been reached yet. When one is, it appears here with the rule and the count
              that produced it.
            </p>
          </div>`
        : table(
            ['When', 'Member', 'Role', 'Step', 'Why', 'Outcome', 'Said in the chat'],
            sanctions.map(
              (entry) => html`<tr>
                <td class="mod-nw mut">${fmtDate(entry.decidedAt)}</td>
                <td>${entry.memberDisplayName}</td>
                <td class="mut">${roleName(entry.memberRole)}</td>
                <td>${tag(actionName(entry.action), entry.mode === 'observed' ? 'plain' : 'on')}</td>
                <td>
                  ${entry.reason}
                  ${entry.enforcementError
                    ? html`<div class="mod-err sm">${entry.enforcementError}</div>`
                    : null}
                  ${entry.expiredAt
                    ? html`<div class="mut sm">lifted by time ${fmtDate(entry.expiredAt)}</div>`
                    : null}
                  ${entry.undoneAt
                    ? html`<div class="mut sm">
                        lifted by ${entry.undoneBy ?? 'an operator'} ${fmtDate(entry.undoneAt)}
                      </div>`
                    : null}
                </td>
                <td>
                  ${entry.mode === 'observed'
                    ? tag('observed, nothing done', 'off')
                    : entry.enforcedAt
                      ? tag('enforced', 'on')
                      : tag('failed, member unaffected', 'warn')}
                </td>
                <td>${entry.spokenAt ? tag('said') : tag('not said', 'off')}</td>
              </tr>`,
            ),
            900,
          ),
  });

  const counted = section({
    title: 'Violations counted',
    id: 'violations',
    scope: 'bot',
    botName,
    purpose: one(`Each line is one violation by one member in one group, as ${who} counted it, newest
      first, the last 100. "Group" is the number ${who} knows the group by. "Member id" is the id SimpleX
      gives the member in that group: it is what "Who may use her" asks for when a member is to be
      blocked by hand.`),
    aside: textLink('/moderation/access', 'Who may use her'),
    body:
      violations.length === 0
        ? html`<div class="cb"><p class="mut">Nothing has been counted yet.</p></div>`
        : table(
            ['When', 'Member', 'Member id', 'Role', 'Group', 'Rule'],
            violations.map(
              (entry) => html`<tr>
                <td class="mod-nw mut">${fmtDate(entry.at)}</td>
                <td>${entry.memberDisplayName}</td>
                <td><code class="mod-id">${entry.memberId}</code></td>
                <td class="mut">${roleName(entry.memberRole)}</td>
                <td class="mut">${String(entry.groupId)}</td>
                <td>${entry.type}</td>
              </tr>`,
            ),
            760,
          ),
  });

  return html`${steps}${counted}`;
}

/* ── What a save says ──────────────────────────────────────────────────── */

function savedLine(query: { saved?: string; error?: string }, kind: 'rules' | 'active'): SafeHtml {
  if (query.error) return notice('warn', kind === 'rules' ? 'Not saved' : 'Not lifted', query.error);
  if (query.saved === undefined || query.saved === '') return html``;
  if (query.saved === 'armed') {
    return notice('ok', 'Enforcing', 'From the next message on, a step that is reached is carried out.');
  }
  if (query.saved === 'disarmed') {
    return notice(
      'ok',
      'Observing again',
      'From the next message on, steps are only written down. What was already applied stays applied until it is lifted.',
    );
  }
  if (kind === 'active') {
    // What the lifting reported, in its own words: who is what again, or that there was
    // nothing left to lift.
    return notice('ok', query.saved === '1' ? 'Done' : query.saved);
  }
  return notice('ok', 'Saved', 'The next message she hears is counted against the new numbers.');
}

/**
 * Turn the flat form body into a ladder document.
 *
 * The whole normalised object is rebuilt from the CURRENT rules and then overlaid with
 * what this form sent, so a page that edits one ladder cannot blank the other. Same
 * discipline as the per-section saves of the conversation settings.
 */
function ladderFrom(
  body: Record<string, unknown>,
  section: string,
  current: ModerationRules,
): unknown {
  const next: Record<string, unknown> = { ...current };

  if (section === 'verbal') {
    next['verbalWindowSeconds'] = bodyString(body, 'verbalWindowSeconds');
    next['verbal'] = Array.from({ length: LADDER_RUNGS }, (_unused, index) => ({
      threshold: bodyString(body, `verbal.${index}.threshold`),
      sharpnessBonus: bodyString(body, `verbal.${index}.sharpnessBonus`),
    }));
    next['verbalExemptsStaff'] = 'verbalExemptsStaff' in body;
  } else if (section === 'enforcement') {
    next['enforcementWindowSeconds'] = bodyString(body, 'enforcementWindowSeconds');
    next['warningCount'] = bodyString(body, 'warningCount');
    next['enforcement'] = Array.from({ length: LADDER_RUNGS }, (_unused, index) => ({
      // The derived step renders disabled, so its field is absent from the post. Falling
      // back to the CURRENT count rather than to a default keeps the normaliser's
      // derivation the only thing that ever sets it.
      threshold:
        bodyString(body, `enforcement.${index}.threshold`) ||
        String(current.enforcement[index]?.threshold ?? ''),
      action: bodyString(body, `enforcement.${index}.action`),
      durationSeconds: bodyString(body, `enforcement.${index}.durationSeconds`),
    }));
    next['exemptRoles'] = ROLES.filter((role) => `exempt:${role}` in body);
    next['announce'] = 'announce' in body;
  } else {
    throw new Error('Unknown moderation section.');
  }

  return next;
}

type PageQuery = { saved?: string; error?: string; bot?: string };

export function registerModeration(app: FastifyInstance, ctx: ViewContext): void {
  // ── UNDER THE BOT IN THE TOP BAR, THROUGH THE SHARED RESOLVER (CCB-S5-017) ──
  //
  // These pages once took no bot at all. The Rules page read `profiles[0]`, which is the
  // PRIMARY because `listBotOnboardingProfiles` orders it first, so it always showed and
  // always saved the primary's ladders whatever the operator had selected. The Log and
  // Active pages read across every bot with no column saying whose.
  //
  // The same resolver every other settings page uses, rather than a fifth answer to one
  // question: the URL when it names a bot, otherwise the session's standing choice,
  // otherwise the first bot.
  const selectionFor = async (req: FastifyRequest<{ Querystring: PageQuery }>): Promise<SelectedBot> =>
    resolveSelectedBot(
      await listBotOnboardingProfiles(ctx.db),
      typeof req.query.bot === 'string' ? req.query.bot : undefined,
      req.session?.selectedBotProfileId ?? null,
    );

  /**
   * Where a POST sends the operator back to. The page shows the bot of the session unless
   * the address names one, so a save made for another bot (from a link that named it) says
   * so in the address, or the page that comes back would show a different bot's ladders
   * under the word "Saved".
   */
  const back = async (
    req: FastifyRequest,
    reply: FastifyReply,
    path: string,
    params: Record<string, string>,
    botId: number | null,
    hash = '',
  ): Promise<FastifyReply> => {
    // Written with encodeURIComponent, as these redirects always were: a space is %20.
    const query = new Map(Object.entries(params));
    if (botId !== null && Number.isSafeInteger(botId) && botId > 0) {
      try {
        const usual = resolveSelectedBot(
          await listBotOnboardingProfiles(ctx.db),
          undefined,
          req.session?.selectedBotProfileId ?? null,
        );
        if (usual.selectedId !== botId && usual.bots.some((b) => b.id === botId)) query.set('bot', String(botId));
      } catch {
        // The page falls back to the usual bot; the save itself is already settled.
      }
    }
    const written = [...query].map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
    return reply.redirect(`${path}?${written}${hash}`);
  };

  // Three pages, three addresses of their own. `/moderation/access` is the fourth page of
  // the group and lives in `ai-profiles.ts`; nothing here is a pattern that could take it.
  app.get<{ Querystring: PageQuery }>('/moderation/rules', async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const selection = await selectionFor(req);
    const bot = selection.bots.find((b) => b.id === selection.selectedId);
    // The SELECTED bot, never the first of the list (CCB-S5-017).
    const rules = bot ? ((await botModerationRules(ctx.db, bot.id)) ?? DEFAULT_MODERATION_RULES) : null;

    reply.type('text/html');
    return page({
      title: 'Moderation Rules',
      active: 'moderation:rules',
      csrfToken: csrf,
      botSwitcher: { ...selection, returnTo: '/moderation/rules' },
      body: html`${pageHead('moderation:rules')}${savedLine(req.query, 'rules')}${bot && rules
        ? rulesBody(rules, csrf, bot)
        : noBot()}`,
    });
  });

  app.get<{ Querystring: PageQuery }>('/moderation/active', async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const selection = await selectionFor(req);
    const botId = selection.selectedId;

    reply.type('text/html');
    return page({
      title: 'Moderation Active',
      active: 'moderation:active',
      csrfToken: csrf,
      botSwitcher: { ...selection, returnTo: '/moderation/active' },
      body: html`${pageHead('moderation:active')}${savedLine(req.query, 'active')}${botId === null
        ? noBot()
        : activeBody(await listActiveSanctionsDetailed(ctx.db, new Date(), botId), csrf, selection.selectedName)}`,
    });
  });

  app.get<{ Querystring: PageQuery }>('/moderation/log', async (req, reply) => {
    const csrf = req.session?.csrfToken ?? '';
    const selection = await selectionFor(req);
    const botId = selection.selectedId;

    reply.type('text/html');
    return page({
      title: 'Moderation Log',
      active: 'moderation:log',
      csrfToken: csrf,
      botSwitcher: { ...selection, returnTo: '/moderation/log' },
      body: html`${pageHead('moderation:log')}${botId === null
        ? noBot()
        : logBody(
            await listSanctionsDetailed(ctx.db, new Date(), botId, 100),
            await listViolations(ctx.db, botId, 100),
            selection.selectedName,
          )}`,
    });
  });

  app.post<{ Body: Record<string, unknown> }>('/moderation/rules', async (req, reply) => {
    const botId = Number.parseInt(bodyString(req.body, 'bot'), 10);
    const section = bodyString(req.body, 'section');
    const hash = section === 'verbal' ? '#tone' : section === 'enforcement' ? '#member' : '';

    try {
      if (!Number.isSafeInteger(botId) || botId <= 0) throw new Error('No bot profile selected.');
      const current = (await botModerationRules(ctx.db, botId)) ?? DEFAULT_MODERATION_RULES;

      await updateModerationRules(
        ctx.db,
        botId,
        ladderFrom(req.body, section, current),
        req.session?.username ?? 'unknown',
      );
      // The engine caches the ladders, so a save has to say so or the operator would
      // tune a count and watch the old one keep firing.
      invalidateModerationRules();
      return await back(req, reply, '/moderation/rules', { saved: '1' }, botId, hash);
    } catch (error) {
      return back(req, reply, '/moderation/rules', { error: failureText('changing the moderation', error) }, botId, hash);
    }
  });

  /**
   * Arm or disarm (CCB-S4-035, D-139).
   *
   * ITS OWN ROUTE, separate from the ladder save, so the switch that turns recordings into
   * consequences can never ride along with a changed count. The confirmation word, the
   * re-check of the ordering guarantee and the audit row all live in `updateModerationMode`,
   * where a second caller would get them too.
   */
  app.post<{ Body: Record<string, unknown> }>('/moderation/mode', async (req, reply) => {
    const botId = Number.parseInt(bodyString(req.body, 'bot'), 10);
    const requested = bodyString(req.body, 'mode');

    try {
      if (!Number.isSafeInteger(botId) || botId <= 0) throw new Error('No bot profile selected.');
      if (requested !== 'observe' && requested !== 'enforce') {
        throw new Error('Unknown moderation mode.');
      }

      await updateModerationMode(
        ctx.db,
        botId,
        requested,
        bodyString(req.body, 'confirm'),
        req.session?.username ?? 'unknown',
      );
      // The engine caches the rules, and the mode is one of them. Without this an operator
      // would arm enforcement and watch the next three messages still be observed.
      invalidateModerationRules();
      return await back(
        req,
        reply,
        '/moderation/rules',
        { saved: requested === 'enforce' ? 'armed' : 'disarmed' },
        botId,
        '#mode',
      );
    } catch (error) {
      return back(req, reply, '/moderation/rules', { error: failureText('changing the moderation', error) }, botId, '#mode');
    }
  });

  /**
   * Lift a step by hand.
   *
   * Goes through the same `restoreSanction` the expiry job uses, so the role that comes
   * back is the same role by the same path. A step already lifted returns an honest
   * note rather than an error, which is the briefing's explicit requirement: lifting after
   * the time ran out is nothing to do, not a failure.
   */
  app.post<{ Body: Record<string, unknown> }>('/moderation/undo', async (req, reply) => {
    const id = bodyString(req.body, 'id');
    let botId: number | null = null;

    try {
      if (!id) throw new Error('No step was chosen to lift.');
      const found = await findSanction(ctx.db, id, new Date());
      if (!found) throw new Error('That step no longer exists.');
      botId = found.botProfileId ?? null;

      const port = enforcementAvailable() ? liveEnforcementPort : null;
      if (!port) {
        // Refused rather than half-done. Marking it lifted with no core to restore
        // through would take the member off the Active page while leaving them muted,
        // which is the lie this whole page is written against.
        throw new Error(
          'The bot is not running, so the role cannot be restored. The step is left ' +
            'in place rather than marked lifted while the member is still held. Start the bot, then lift it again.',
        );
      }

      const outcome = await restoreSanction(ctx.db, port, found);
      if (outcome.status === 'already' || outcome.status === 'nothing-to-do') {
        return await back(req, reply, '/moderation/active', { saved: outcome.note }, botId);
      }

      const marked = await markSanctionUndone(ctx.db, id, req.session?.username ?? 'unknown');
      await writeAudit(
        ctx.db,
        req.session?.username ?? 'unknown',
        'cinderella.moderation.undo',
        `sanction:${id}`,
        { action: found.action, restoredRole: outcome.role, marked },
      );
      return await back(
        req,
        reply,
        '/moderation/active',
        { saved: `lifted, ${found.memberDisplayName} is ${outcome.role} again` },
        botId,
      );
    } catch (error) {
      return back(req, reply, '/moderation/active', { error: failureText('changing the moderation', error) }, botId);
    }
  });
}
