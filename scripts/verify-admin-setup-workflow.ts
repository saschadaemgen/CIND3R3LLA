/**
 * Offline verification for the guided bot setup: the wizard that creates a bot, and the
 * page that connects one.
 *
 * No production database, network, or SimpleX runtime is used. This reads SOURCE: what the
 * wizard is built from and what it says. Whether it can be completed is
 * `verify:bot-creation-form`; what each step does is `verify:bot-onboarding`.
 *
 * ── CCB-S6-035: WHAT WAS RE-PINNED, AND WHY ──────────────────────────────────
 *
 * The page was rebuilt into the Admin Panel's structure, so every pin on the old markup moved.
 * The intent of each section is unchanged: neutral wording, a guided form in steps with a way
 * back and a way out, a line on every step saying what it is for, and a client that moves one
 * step at a time.
 *
 * Three pins are REVERSED rather than moved, because what they pinned was not true:
 *
 *   - "Remote commands permit supported administrative actions through chat" and "Persistent
 *     changes allow configuration updates to remain saved". Nothing reads either switch, nor
 *     five more answers of the same kind. A control with no working function behind it is not
 *     shown (CCB-S6-035, point 16), so all seven are off both forms and carried hidden, and
 *     this check requires that. verify-bot-onboarding proves a save leaves them as they were.
 *   - "Save and exit". There is one way to send the form and one way out of it.
 *   - The native dialog. A dialog only a script can open leaves no way to create a bot
 *     without one; the wizard is the page itself.
 */

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

let failures = 0;

function check(label: string, ok: boolean): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}`);
}

async function main(): Promise<void> {
  const root = process.cwd();
  const view = await readFile(join(root, 'src', 'web', 'views', 'ai-onboarding.ts'), 'utf8');
  const normalizedView = view.replace(/\s+/g, ' ').trim();
  const bots = await readFile(join(root, 'src', 'web', 'views', 'bots.ts'), 'utf8');
  const structure = await readFile(join(root, 'src', 'web', 'panel', 'structure.ts'), 'utf8');
  const css = await readFile(join(root, 'assets', 'pages', 'bot-setup.css'), 'utf8');
  const panelCss = await readFile(join(root, 'assets', 'panel.css'), 'utf8');
  const appCss = await readFile(join(root, 'assets', 'app.css'), 'utf8');
  const client = await readFile(join(root, 'assets', 'admin-setup-wizard.js'), 'utf8');

  console.log('\n1. Neutral setup terminology');
  check("the panel's structure calls the page Bot setup", /p\('engine', 'bot-setup', 'Bot setup',/.test(structure));
  check('the way in is called Add a bot', view.includes("label: 'Add a bot'"));
  check('and the button that sends the form says what it does', view.includes('>Add this bot</button>'));
  check('setup source has no product name', !view.includes('CIND3R3LLA') && !bots.includes('CIND3R3LLA'));
  check('setup source has no hardcoded bot name', !view.includes('Cinderella') && !bots.includes('Cinderella'));
  check('new bot name starts empty', view.includes("displayName: ''"));
  check('new internal key starts empty', view.includes("slug: ''"));
  check('product identity cards are removed', !view.includes('setup-identity-boundary'));
  check(
    'rejected product comparison copy is removed',
    !view.includes('does not rename') && !view.includes('product name'),
  );
  check(
    'the old names of the page are gone from what an operator reads',
    !view.includes('AI Bot Setup page') && !view.includes('Create AI Bot') && !view.includes('Selected AI Bot'),
  );

  console.log('\n2. Guided workflow');
  const steps = /const WIZARD_STEPS = \[([^\]]*)\] as const;/.exec(view)?.[1] ?? '';
  check(
    'the wizard has four named steps',
    steps.split(',').filter((part) => part.trim() !== '').length === 4 &&
      steps.includes("'Name'") &&
      steps.includes("'Check and create'"),
  );
  check(
    'each step is built by the one helper, which marks it for the client',
    (view.match(/= wizardStep\(/g) ?? []).length === 4 && view.includes('data-setup-step="${String(index)}"'),
  );
  check('the wizard provides Back', view.includes('data-setup-back'));
  check('the wizard provides Continue', view.includes('data-setup-next'));
  check(
    'the wizard provides Cancel, as a link that needs no script',
    /<a class="bt b2" href="\$\{cancelHref\}">Cancel<\/a>/.test(view),
  );
  check('there is one way to send the form, not two', !view.includes('Save and exit'));
  check(
    'the wizard is a form in the page, not a dialog a script has to open',
    // A tag, not the word: the source explains in a comment what the dialog used to be.
    !/<dialog[\s][^>]*>|<dialog>\s*\n/.test(view) && /<form method="post" action="\/ai\/onboarding" class="wz bleed" data-setup-form data-done="Added">/.test(view),
  );
  check(
    'the list of bots lives on System, Bots, with the button that chooses one',
    bots.includes("action=\"/console/select-bot\"") && bots.includes('name="botProfileId"') && bots.includes('data-bot-row'),
  );
  {
    const SEVEN = [
      'autoAcceptContacts',
      'allowFiles',
      'groupInvitationMode',
      'roleVerificationRequired',
      'policyActivationMode',
      'remoteCommandsEnabled',
      'persistentChangesEnabled',
    ];
    const carriedBody = /function carried\([^)]*\)[^{]*\{([\s\S]*?)\n\}/.exec(view)?.[1] ?? '';
    const offeredAsControl = (source: string, name: string): boolean =>
      new RegExp(`field\\.(?:toggle|select|text|area)\\(\\s*'${name}'`).test(source) ||
      new RegExp(`textControl\\(\\s*'${name}'`).test(source);
    check(
      'the seven answers nothing reads are offered by no control of the page',
      SEVEN.every((name) => !offeredAsControl(view, name)) && !view.includes('storedRows'),
      SEVEN.filter((name) => offeredAsControl(view, name)).join(', '),
    );
    check(
      '  CONTROL: the same detector finds the controls the page does offer',
      offeredAsControl(view, 'enabled') && offeredAsControl(view, 'expectedGroupRole') && offeredAsControl(view, 'displayName'),
    );
    check(
      'every one of them is carried hidden, with the value the record holds',
      carriedBody !== '' &&
        SEVEN.every((name) => new RegExp(`\\b${name}: (?:String\\()?input\\.${name}\\b`).test(carriedBody)),
      SEVEN.filter((name) => !new RegExp(`\\b${name}: (?:String\\()?input\\.${name}\\b`).test(carriedBody)).join(', '),
    );
    check(
      'and both forms that write the record send what is carried',
      (view.match(/carried\((?:input|profile)\)/g) ?? []).length === 2,
    );
  }

  console.log('\n3. Step explanations');
  check(
    'every step of the wizard carries one line saying what it is for',
    normalizedView.includes("'What it is called, what wakes it, and the key its record is filed under.'") &&
      normalizedView.includes("'Who it is. This is the one part only you can write.'") &&
      normalizedView.includes("'Whether the service runs it, and the role you mean to give it.'") &&
      normalizedView.includes("'A last look. Go back to change anything.'"),
  );
  check(
    'the name step describes the bot name and the internal key',
    view.includes('The name members see in SimpleX.') &&
      normalizedView.includes('The short name its record and the record of changes are filed under.'),
  );
  check(
    'the contact step separates connection and permission',
    normalizedView.includes(
      'Accepting makes that person a direct contact of the bot and nothing else: it does not put the bot in any group.',
    ),
  );
  check(
    'the group step separates role and what the bot may do',
    normalizedView.includes(
      'It does not change the role of anybody, and it switches no recording and no ability on.',
    ),
  );
  check(
    'the two chat switches are promised nowhere, and what happens in place of the seven is said as fact',
    !normalizedView.includes('Remote commands permit supported administrative actions through chat.') &&
      !normalizedView.includes('Persistent changes allow configuration updates to remain saved') &&
      !normalizedView.includes('Steer it from the chat') &&
      normalizedView.includes('A request waits here until you accept or reject it; this panel accepts none by itself.') &&
      normalizedView.includes('An invitation waits here until you press Join; this panel joins none by itself.'),
  );
  check(
    'the form says that creating stores the bot and sends nothing to SimpleX',
    normalizedView.includes('Creating stores the bot in this panel') &&
      normalizedView.includes('Nothing is sent to SimpleX yet'),
  );

  console.log('\n4. Presentation and navigation');
  check('the client opens no dialog', !client.includes('showModal'));
  check('the client changes one step at a time', client.includes('function showStep'));
  check(
    'the steps slide: the client moves the row of steps, it does not hide and show them',
    /data\.track\.style\.transform = `translateX\(/.test(client) && !/step\.hidden\s*=/.test(client),
  );
  check(
    'a step that is off screen cannot be operated',
    /step\.inert = stepIndex !== index;/.test(client),
  );
  check(
    'the slide is the one motion of the panel, 260 ms on its curve',
    /\.js \.wz-on \.wzt \{\s*transition: transform var\(--mv\) var\(--ez\);/.test(css) &&
      /--mv: 260ms;/.test(panelCss) &&
      /--ez: cubic-bezier\(0\.32, 0\.72, 0, 1\);/.test(panelCss),
  );
  check(
    'and there is none for anybody who asked for none',
    // Either way of saying it: no transition at all, or one too short to see.
    /@media \(prefers-reduced-motion: reduce\) \{[\s\S]{0,200}(?:transition: none|transition-duration: 0\.01ms) !important;/.test(
      panelCss,
    ),
  );
  check(
    'with no script the steps are not laid side by side and the script-only parts are not shown',
    /html:not\(\.js\) \.wz-js \{\s*display: none !important;/.test(css) &&
      /\.js \.wzt \{\s*display: flex;/.test(css) &&
      !/^\.wzt \{/m.test(css),
  );
  check('the page styles are part of the build', appCss.includes('./pages/bot-setup.css'));
  // Asserts the PUBLISHED FILE rather than a line in the copier (CCB-S5-024). The copier
  // globs `assets/*.js` now, and a check on its source would have gone red for a change
  // that made forgetting a script impossible.
  check(
    'asset copier publishes wizard client',
    existsSync(new URL('../public/assets/admin-setup-wizard.js', import.meta.url)),
  );
  check(
    'who may use her stays a page of its own',
    /'moderation',\s*'access',\s*'Who may use her',/.test(structure) && !view.includes('Who may use her</h'),
  );

  console.log('\n=== RESULTS ===');
  console.log(`StepSuccessful: ${failures === 0}`);
  console.log(`Failures: ${failures}`);
  console.log('SimplexSdkActionsExecuted: false');
  console.log('Committed: false');
  console.log('Pushed: false');
  console.log('ProductionChanged: false');

  if (failures > 0) process.exit(1);
}

main().catch((error: unknown) => {
  console.error('\n=== RESULTS ===');
  console.error('StepSuccessful: false');
  console.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
  console.error('Committed: false');
  console.error('Pushed: false');
  console.error('ProductionChanged: false');
  process.exit(1);
});
