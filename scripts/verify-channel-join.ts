/**
 * The channel join, and the one rule that makes it safe (CCB-S5-038, D-197).
 *
 * ── WHY THIS EXISTS ──────────────────────────────────────────────────────────
 *
 * `apiConnect` is the wrong command for a channel link and the core says so by name. The
 * right one is not in the SDK at 6.5.4 or 7.0.0, but it is in the core:
 *
 *     /_prepare group      -> APIPrepareGroup
 *     /_connect group #    -> APIConnectPreparedGroup
 *
 * ── THE LOAD-BEARING RULE ────────────────────────────────────────────────────
 *
 * `/_connect group #<n>` acts on whatever group `n` names. An `n` from the wrong place joins
 * the wrong real room and the console cannot undo it. So the id comes from the PREPARE
 * response and from nowhere else - never the connect plan, never `apiListGroups`.
 *
 * That is what is asserted here: `preparedGroupIdOf` reads an id when the core gives one and
 * returns NULL for everything else, so an unexpected answer becomes a refusal rather than a
 * number. Every negative has a positive control, because a reader that always returned null
 * would pass every "does not invent an id" assertion.
 *
 *   npx tsx scripts/verify-channel-join.ts
 */

import { readFile } from 'node:fs/promises';
import { preparedGroupIdOf, setSendVia } from '../src/bot/runtime/core.js';
import { connectBotToChannel, joinTiming, NotAChannelLinkError, setRuntimeAdminHandle } from '../src/bot/runtime/admin-actions.js';
import { forgetAttempt } from '../src/capture/channel-state.js';
import { plainServerError, unreachableServer } from '../src/bot/runtime/chat-error.js';
import { setLogLevel } from '../src/log.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${detail ? ` - ${detail}` : ''}`);
}

/**
 * What production answered on 2026-12-26, with the key and the address made up. The rest of this
 * file reads source; this section drives the join itself against a runtime that records.
 */
const NO_ANSWER = {
  type: 'errorAgent',
  agentError: {
    type: 'BROKER',
    brokerAddress: 'smp://AAAAexampleKeyAAAA=@smp5.example.net,exampleonionaddress.onion',
    brokerErr: { type: 'NETWORK', networkError: { type: 'timeoutError' } },
  },
};

async function secondServer(): Promise<void> {
  setLogLevel('error');
  joinTiming.lookMs = 1;
  joinTiming.answerMs = 30;
  console.log('\n6b. A join is started, watched, and said plainly when it fails (CCB-S6-028, CCB-S6-046)');
  const link = 'https://smp.example.net/c#example';
  const held = { connLinkToConnect: { connFullLink: 'f', connShortLink: 's' } };
  const group = (memberStatus: string, preparedGroup?: unknown): unknown => ({ groupId: 11, useRelays: true, groupProfile: { displayName: 'News' }, membership: { memberStatus }, ...(preparedGroup ? { preparedGroup } : {}) });
  const fresh = { type: 'groupLink', groupLinkPlan: { type: 'ok', groupSLinkInfo_: { direct: false, groupRelays: ['r'] }, groupSLinkData_: { groupProfile: { displayName: 'News' } } } };
  const answers = (g: unknown, type: 'known' | 'connectingProhibit'): unknown => ({ type: 'groupLink', groupLinkPlan: type === 'known' ? { type, groupInfo: g } : { type, groupInfo_: g } });
  const run = async (plan: unknown, fails: boolean): Promise<{ did: string[]; note: string | null; error: unknown; failed: unknown }> => {
    const did: string[] = [];
    let status = 'unknown';
    let failed: unknown = null;
    const bot = { config: { botProfileId: 1, displayName: 'Cinderella' }, simplexUserId: 1, runScheduled: (_l: string, fn: () => unknown) => Promise.resolve(fn()) };
    setRuntimeAdminHandle({
      bots: [bot],
      chat: { apiConnectPlan: () => (did.push('plan'), Promise.resolve([plan, { connFullLink: 'f', connShortLink: 's' }])) },
      runtime: {
        state: 'ready',
        listGroups: () => Promise.resolve([{ groupId: 12, membership: { memberStatus: status } }]),
        prepareGroupFromLink: () => (did.push('prepare 12'), Promise.resolve(12)),
        connectPreparedGroup: (_u: number, id: number) => {
          did.push(`connect ${String(id)}`);
          if (fails) return Promise.reject(new Error('The core rejected it', { cause: Object.assign(new Error('see chatError property'), { chatError: NO_ANSWER }) }));
          status = 'connected';
          return Promise.resolve();
        },
        deleteGroupRecord: (_u: number, id: number) => (did.push(`clear ${String(id)}`), Promise.resolve()),
        refreshOwnership: () => Promise.resolve(),
      },
    } as never);
    try {
      const r = await connectBotToChannel(1, link, { onFailed: (err) => ((failed = err), 'said') });
      await new Promise((done) => setTimeout(done, 20));
      return { did, note: r.note, error: null, failed };
    } catch (error) {
      return { did, note: null, error, failed };
    } finally {
      setRuntimeAdminHandle(null);
      forgetAttempt({ botProfileId: 1, groupId: 12 });
    }
  };
  let r = await run(fresh, true);
  check('the server does not answer: the record stays, because it holds the link for the next press', r.did.join() === 'plan,prepare 12,connect 12' && r.failed !== null, r.did.join());
  const said = plainServerError(r.failed) ?? '';
  check('  the page names the server and says that nothing was joined', said.includes('smp5.example.net') && said.includes('nothing was joined') && said.includes('Try again'), said);
  check('  and shows no JSON, no key and no onion address', !/[{}"]|smp:\/\/|onion|exampleKey/.test(said), said);
  // The real core says `known` for a channel's short link. CCB-S6-028 looked for the other word alone.
  for (const type of ['known', 'connectingProhibit'] as const) {
    r = await run(answers(group('unknown', held), type), false);
    check(`a record left by an earlier press (${type}): a new one is made, the old one goes, and the join starts over`, r.did.join() === 'plan,prepare 12,clear 11,connect 12' && r.note === null && r.error === null, r.did.join());
  }
  r = await run(fresh, false);
  check('CONTROL: a join that works clears nothing and reports no failure', r.did.join() === 'plan,prepare 12,connect 12' && r.failed === null, r.did.join());
  for (const [what, plan] of [
    ['a channel she is in', answers(group('connected', held), 'known')],
    ['a join the channel has already accepted', answers(group('accepted', held), 'connectingProhibit')],
    ['a record that was not made from a link', answers(group('unknown'), 'connectingProhibit')],
  ] as const) {
    r = await run(plan, false);
    check(`CONTROL: ${what} is never cleared by a pasted link`, r.did.join() === 'plan' && r.note !== null, r.did.join());
  }
  r = await run({ type: 'contactAddress', contactAddressPlan: { type: 'ok' } }, false);
  check('the link of a person is refused, and nobody is written to', r.did.join() === 'plan' && r.error instanceof NotAChannelLinkError);
  check('through a second server it is the far one that is named', unreachableServer({ chatError: { agentError: { type: 'PROXY', proxyServer: 'near.example', relayServer: 'smp://k@smp5.example.net', proxyErr: {} } } }) === 'smp5.example.net');
  check('CONTROL: another error is not called a server that did not answer', plainServerError({ chatError: { type: 'error', errorType: { type: 'invalidConnReq' } } }) === null);

  console.log('\n6c. She sends through a second server (D-293)');
  const core = (keeps: boolean): { sent: string[]; cfg: Record<string, unknown>; sendChatCmd(c: string): Promise<unknown> } => ({
    sent: [],
    cfg: { smpProxyMode: 'never', smpProxyFallback: 'yes', tcpTimeout: 7 },
    sendChatCmd(c: string) {
      this.sent.push(c);
      if (c.startsWith('/_network ') && keeps) this.cfg = JSON.parse(c.slice(10)) as Record<string, unknown>;
      return Promise.resolve(c === '/network' ? { type: 'networkConfig', networkConfig: this.cfg } : { type: 'cmdOk' });
    },
  });
  const a = core(true);
  check('one field is changed and every other stays as the core had it', (await setSendVia(a, 'always')) && JSON.stringify(a.cfg) === '{"smpProxyMode":"always","smpProxyFallback":"yes","tcpTimeout":7}', JSON.stringify(a.cfg));
  check('a core that is already set so is left alone', (await setSendVia(a, 'always')) && a.sent.filter((c) => c.startsWith('/_network')).length === 1);
  check('a core that accepts it and does not keep it is reported, and she starts all the same', !(await setSendVia(core(false), 'always')));
  setLogLevel('info');
}

async function main(): Promise<void> {
  console.log('The channel join reads its id and never invents one (CCB-S5-038, D-197)');

  console.log('\n1. The id is read from the core answer');
  check(
    'a newPreparedChat carrying a group yields its id',
    preparedGroupIdOf({ type: 'newPreparedChat', chat: { chatInfo: { groupInfo: { groupId: 42 } } } }) === 42,
  );
  check(
    '  however deep the core nests it',
    preparedGroupIdOf({ a: { b: { c: { groupInfo: { groupId: 7 } } } } }) === 7,
  );

  console.log('\n2. Anything else is a refusal, not a number');
  for (const [what, value] of [
    ['an error response', { type: 'chatCmdError', chatError: { type: 'error' } }],
    ['a plan response with no group', { type: 'connectionPlan', connectionPlan: { type: 'groupLink', groupLinkPlan: { type: 'ok' } } }],
    ['a group id that is not a number', { groupInfo: { groupId: '42' } }],
    ['null', null],
    ['a bare string', 'newPreparedChat'],
    ['an empty object', {}],
  ] as const) {
    check(`${what} yields no id`, preparedGroupIdOf(value) === null);
  }

  console.log('\n3. Positive controls, so a reader that always refused would fail here');
  check('a minimal valid shape still reads', preparedGroupIdOf({ groupInfo: { groupId: 1 } }) === 1);
  check('  and zero is a value, not an absence', preparedGroupIdOf({ groupInfo: { groupId: 0 } }) === 0);

  console.log('\n4. The wire strings are the core\u2019s, not invented');
  const core = await readFile('src/bot/runtime/core.ts', 'utf8');
  // \u2500\u2500 FOUR ARGUMENTS, MEASURED AGAINST THE REAL CORE (D-198) \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500
  //
  // This asserted the two-argument form `/_prepare group ${uid} ${link}`, which the core
  // rejected on every live attempt with `Failed reading: empty`. The check was GREEN for
  // that whole time, because it compared the source against itself: it pinned the string
  // the code emitted, and the code emitted the wrong string. That is the shape of a check
  // that can only ever confirm what was written, and it is why the assertion now names
  // the two arguments that were MISSING rather than the literal it happens to build.
  check(
    "prepare uses '/_prepare group ' with the full link AND the short link",
    core.includes('`/_prepare group ${String(simplexUserId)} ` +') &&
      core.includes('${connLink.connFullLink} ${shortLink} direct='),
  );
  // ── THE FLAG THAT DECIDES CHANNEL-OR-GROUP, AND ITS POSITION (D-200) ───────
  //
  // `direct` is OPTIONAL in the core's grammar and DEFAULTS TO TRUE. Omitted, the core
  // treats a channel link as an ordinary direct group: `use_relays = 0`, no relay rows, a
  // receive queue that never reaches a broker, and a membership stuck at `unknown` - while
  // BOTH commands return success. This check exists because the previous version of it
  // asserted the four-argument form and was green for the whole time the join was broken.
  check(
    '  direct= is sent, and is BETWEEN the link and the JSON (position is load-bearing)',
    /\$\{shortLink\} direct=\$\{direct \? 'on' : 'off'\} \$\{dataJson\}/.test(core),
  );
  check(
    '  MUTATION: the flag is not defaulted in core.ts, it is a required parameter',
    /direct: boolean,/.test(core) && !/direct = (true|false)/.test(core),
  );
  check(
    '  and the fourth argument is the plan\u2019s own group data as JSON',
    /const dataJson = JSON\.stringify\(shortLinkData\)/.test(core),
  );
  check(
    '  MUTATION: the pasted link is no longer passed to prepare at all',
    !core.includes('`/_prepare group ${String(simplexUserId)} ${link}`'),
  );
  check(
    '  a link with no short link is refused rather than sent (it cannot parse)',
    /connShortLink/.test(core) && /without a short link, so it cannot be prepared/.test(core),
  );
  check(
    '  and the command is never logged, because it carries the link and an avatar',
    !/command: redactLink\(command\)/.test(core) && /shape: '\/_prepare group </.test(core),
  );
  check("connect uses '/_connect group #'", core.includes('`/_connect group #${String(groupId)}`'));
  check(
    '  and both are inside a scheduled critical section (D-171)',
    /prepareGroup:\$\{String\(simplexUserId\)\}/.test(core) && /connectPrepared:\$\{String\(groupId\)\}/.test(core),
  );

  console.log('\n5. The caller does not nest the scheduler (CCB-S5-015)');
  const actions = await readFile('src/bot/runtime/admin-actions.ts', 'utf8');
  const joinBlock = actions.slice(actions.indexOf('A CHANNEL JOINS THROUGH THE PREPARED-GROUP PATH'), actions.indexOf('"Connect again" on a channel'));
  check(
    'neither step is wrapped in runScheduled, which would deadlock',
    !joinBlock.includes("runScheduled('channel:prepare'") &&
      !joinBlock.includes("runScheduled('channel:connect-prepared'"),
  );
  check(
    '  and the id passed to connect is the one prepare returned',
    joinBlock.includes('const groupId = await host.runtime.prepareGroupFromLink') &&
      /startConnecting\(ready, botProfileId, groupId, /.test(joinBlock) &&
      actions.includes('connectPreparedGroup(simplexUserId, groupId)'),
  );
  check(
    '  MUTATION: it is not taken from the plan or from listGroups',
    !joinBlock.includes('listGroups') && !joinBlock.includes('plan.groupLinkPlan.groupInfo'),
  );

  check(
    '  and every argument comes from the plan, not from the pasted text',
    joinBlock.includes('plan.prepared,') && joinBlock.includes('plan.open.groupSLinkData_'),
  );
  check(
    '  including direct, read from the link rather than assumed (D-200)',
    /groupSLinkInfo_\?\.direct/.test(joinBlock),
  );

  console.log('\n6. A group link is refused, and the refusal has no override (D-198)');
  const bridgeSource = await readFile('src/web/views/bridge.ts', 'utf8');
  // ── THE SCAN MEANS "IN THE CODE", SO COMMENTS COME OUT FIRST ───────────────
  //
  // Written without this, three of the checks below went red against a CORRECT page: the
  // comment that records why the button was removed necessarily quotes the button, and a
  // substring search cannot tell a removal from a mention of one. Per D-111 the verifier
  // was fixed and the source was left alone - the alternative was deleting the note that
  // explains the decision in order to satisfy a check about the decision.
  const bridge = bridgeSource.replace(/\/\*[\s\S]*?\*\//g, '');
  check(
    'the "Join that group anyway" button is gone from the page',
    !bridge.includes('Join that group anyway'),
  );
  check(
    '  and nothing can re-enable it: confirmGroupJoin exists nowhere in the tree',
    !bridge.includes('confirmGroupJoin') && !actions.includes('confirmGroupJoin'),
  );
  check(
    '  the refusal names the group so the operator can tell what he pasted',
    /That is a group link\$\{profile \? ` for "\$\{profile\.displayName\}"` : ''\}/.test(actions),
  );
  check(
    '  and says where a group IS joined, which a bare refusal does not',
    /joined\s*` \+\s*`by invitation, under Engine, Bot setup\./.test(actions),
  );
  check(
    '  the link is not carried back through the URL (log + history)',
    !bridge.includes('pending=') && !bridge.includes("req.query.pending"),
  );
  // POSITIVE CONTROL. Every assertion above is an ABSENCE, and all five pass against a
  // page that renders nothing at all. This one fails if the refusal stopped being shown.
  check(
    '  POSITIVE CONTROL: the refusal is still rendered to the operator',
    // Re-pinned to the page as it stands (CCB-S6-035): the refusal is the amber notice
    // "Nothing was joined", and the Channels page, which holds the join form, draws it.
    bridge.includes("q.groupLink ? notice('warn', 'Nothing was joined', q.groupLink)") &&
      /app\.get<\{ Querystring: BridgeQuery \}>\(CHANNELS,(?:(?!app\.get<)[\s\S])*?said\(req\.query\)/.test(bridge),
  );

  await secondServer();

  console.log('');
  console.log('7. A join that was not issued does not say "Saved." (D-202)');
  // The operator pressed Join on a channel the core already held as a BROKEN record and was
  // told "Saved." - the same word a real join produces - so he concluded nothing had
  // happened. Nothing had, and the dead record was why. Three states, three answers.
  // Since CCB-S6-046 a started join is not "Saved" either: the row says "Connecting" until she is in.
  const from = bridge.indexOf("'/bridge/connect', async");
  const connect = bridge.slice(from, bridge.indexOf('app.post', from));
  check('a press on Join never leads to "Saved"', connect.includes('afterJoin(') && !connect.includes('saved=1'));
  check(
    '  why nothing was started is a plain notice, a refusal amber, and "Saved" a third kind',
    bridge.includes('notice=${encodeURIComponent(result.note)}') &&
      bridge.includes("q.notice ? notice('plain', q.notice)") &&
      bridge.includes("q.error ? notice('warn', 'Not done', q.error)") &&
      bridge.includes("notice('ok', 'Saved')"),
  );

  console.log(
    `\n${failures === 0 ? 'ALL PASSED' : `${String(failures)} CHECK(S) FAILED`} - channel join.`,
  );
  console.log('Note: the SimpleX core is one of the four things only the host can show (D-178).');
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
