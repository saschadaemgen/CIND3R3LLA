/**
 * How many members the group has (CCB-S6-032, D-297). The real routes over PGlite and a core
 * that says what it is told here. That the core's list and the app's agree on a real group, only
 * the running app can show.
 *
 *   npx tsx scripts/verify-group-size.ts
 */

import { buildStage, DEMO, FOREIGN } from './lib/full-view-stage.js';
import { signIn } from './lib/admin-form.js';
import { refreshCaptureRooms } from '../src/capture/room-service.js';
import { countAsTheAppDoes, setGroupSizeSource, shownSize } from '../src/capture/group-size.js';
import { createEmbedInstance, DEFAULT_EMBED_SETTINGS, getEmbedInstance } from '../src/db/embeds.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

interface M { memberId: string; memberStatus: string; memberRole: string; memberProfile?: { peerType?: string } }
const some = (n: number, memberStatus: string, memberRole = 'member', name = memberStatus): M[] =>
  Array.from({ length: n }, (_, i) => ({ memberId: `${name}-${memberRole}-${String(i)}`, memberStatus, memberRole }));
const HER = { memberStatus: 'connected', memberRole: 'admin' };

async function main(): Promise<void> {
  console.log('\n1. Who is in the number: the app\'s own rule');
  const list = [
    ...some(1, 'creator', 'owner'), ...some(9, 'connected'), ...some(4, 'intro-inv'), ...some(1, 'announced', 'moderator'),
    ...some(2, 'connected', 'moderator'), ...some(1, 'connected', 'admin'), ...some(2, 'invited'),
    ...some(5, 'left'), ...some(3, 'removed'), ...some(1, 'left', 'admin'), ...some(1, 'removed', 'moderator'),
  ];
  const all = countAsTheAppDoes(list, HER);
  check('who left or was removed is not counted; who is invited is; she is', all.members === 1 + 1 + 9 + 4 + 1 + 2 + 1 + 2, String(all.members));
  check('owners are administrators, and so is she if she holds the role', all.administrators === 3);
  check('moderators', all.moderators === 3);
  check('a role of somebody who left is nobody\'s', countAsTheAppDoes([...some(3, 'left', 'admin'), ...some(3, 'removed', 'moderator')], { memberStatus: 'connected', memberRole: 'member' }).administrators === 0);
  check('observers and authors are members and no more', countAsTheAppDoes([...some(2, 'connected', 'observer'), ...some(2, 'connected', 'author')], HER).members === 5);

  console.log('\n2. Small groups, and a role held by one');
  const size = (members: number, administrators: number, moderators: number) => ({ members, administrators, moderators });
  for (const n of [1, 2, 4]) check(`a group of ${String(n)}: nothing`, shownSize(size(n, n, 0), true) === null);
  check('a group of five: its number', JSON.stringify(shownSize(size(5, 1, 0), true)) === '{"members":5}');
  check('one administrator, one moderator: not shown, like none', JSON.stringify(shownSize(size(30, 1, 1), true)) === JSON.stringify(shownSize(size(30, 0, 0), true)));
  check('two of each are shown', JSON.stringify(shownSize(size(30, 2, 2), true)) === '{"members":30,"administrators":2,"moderators":2}');
  check('without the second switch only the number', JSON.stringify(shownSize(size(30, 2, 2), false)) === '{"members":30}');

  console.log('\n2b. The number of bots (CCB-S6-053)');
  const marked = (m: M): M => ({ ...m, memberProfile: { peerType: 'bot' } });
  const room = [...some(6, 'connected'), ...some(2, 'connected', 'member', 'machine').map(marked), ...some(1, 'left', 'member', 'gone-machine').map(marked), ...some(1, 'connected', 'member', 'ours')];
  const counted = countAsTheAppDoes(room, HER, new Set(['ours-member-0', 'machine-member-0']));
  check('she, the marked ones and her other selves, each once, and not the one who left', counted.bots === 1 + 2 + 1, String(counted.bots));
  check('they stay members, as in the app', counted.members === 1 + 6 + 2 + 1);
  check('shown from one on, only with its switch', shownSize({ members: 9, administrators: 0, moderators: 0, bots: 1 }, false, true)?.bots === 1 && shownSize({ members: 9, administrators: 0, moderators: 0, bots: 1 }, false)?.bots === undefined);
  check('and nothing at all for a small group', shownSize({ members: 4, administrators: 0, moderators: 0, bots: 3 }, true, true) === null);

  console.log('\n3. On the page');
  const stage = await buildStage();
  const { app, db } = stage;
  const people = new Map<number, M[]>([[DEMO, list], [FOREIGN, some(40, 'connected', 'member', 'elsewhere')], [77, some(20, 'connected', 'member', 'channel')]]);
  let self: { memberStatus: string; memberRole: string } = HER;
  let broken = false;
  let reads = 0;
  const core = {
    listGroups: async () =>
      [...people.keys()].map((groupId) => ({ groupId, useRelays: groupId === 77, localDisplayName: `g${String(groupId)}`, groupProfile: { displayName: `Group ${String(groupId)}` }, membership: groupId === DEMO ? self : HER })),
    listMembers: async (_u: number, g: number) => {
      reads += 1;
      if (broken) throw new Error('core says no');
      return people.get(g) ?? [];
    },
  };
  await refreshCaptureRooms({ bots: [{ botProfileId: 1, simplexUserId: 1, displayName: 'Bot' }], ...core }, () => true, []);
  const again = (): void => setGroupSizeSource(core);
  again();
  const base = { ...DEFAULT_EMBED_SETTINGS, seamless: true };
  const make = async (groupIds: number[], show = true, roles = true): Promise<string> =>
    (await createEmbedInstance(db, 'x', { ...base, groupIds, groupSize: { show, roles, bots: true } })).id;
  const get = async (path: string) => app.inject({ url: path });
  const facts = (body: string): string =>
    [...body.matchAll(/<span class="fact" data-k="\w+"( hidden)?><b>(\d*)<\/b> ([^<]+)<\/span>/g)].filter((m) => !m[1]).map((m) => `${m[2] ?? ''} ${m[3] ?? ''}`).join(', ');
  const line = async (id: string, q = '?view=frame'): Promise<string> => facts((await get(`/embed/${id}${q}`)).body);
  const api = async (id: string) => get(`/embed/${id}/members`);

  const off = stage.limited;
  check('switched off, as every instance is until now: no line, no script, a 404', !/class="size"|\/members/.test((await get(`/embed/${off}?view=frame`)).body) && (await api(off)).statusCode === 404);
  const both = await make([DEMO]);
  check('both on', (await line(both)) === '21 members, 3 administrators, 3 moderators', await line(both));
  check('  in the ordinary look too', (await line(both, '')) === '21 members, 3 administrators, 3 moderators');
  check('  in German', (await line(both, '?view=frame&lang=de')) === '21 Mitglieder, 3 Administratoren, 3 Moderatoren');
  check('  the same from the address the page asks', (await api(both)).body === '{"size":{"members":21,"administrators":3,"moderators":3,"bots":1}}', (await api(both)).body);
  const said = (await get(`/embed/${both}?view=frame&look=new`)).body;
  check('the conversation says the bot last, and in the singular', /data-k="moderators"><b>3<\/b> moderators<\/span><span class="fact" data-k="bots" data-one="bot" data-many="bots"><b>1<\/b> <span class="w">bot<\/span><\/span><\/p>/.test(said), /<p class="size"[\s\S]*?<\/p>/.exec(said)?.[0] ?? '');
  check('  in German too', /data-one="Bot" data-many="Bots"><b>1<\/b> <span class="w">Bot</.test((await get(`/embed/${both}?view=frame&look=new&lang=de`)).body));
  check('  the rows stay as they are', !/data-k="bots"/.test((await get(`/embed/${both}?view=frame`)).body));
  check('  above the stream and its controls', /class="size"[\s\S]*class="filterui"[\s\S]*id="stream-list"/.test((await get(`/embed/${both}?view=frame`)).body));
  const one = await make([DEMO], true, false);
  check('only the first', (await line(one)) === '21 members' && (await api(one)).body === '{"size":{"members":21,"bots":1}}', (await api(one)).body);
  const second = await make([DEMO], false, true);
  check('only the second, by hand: nothing', !/class="size"/.test((await get(`/embed/${second}?view=frame`)).body) && (await api(second)).statusCode === 404);
  check('the teaser never', !/class="size"/.test((await get(`/embed/${both}?view=teaser`)).body));
  const words = (await get(`/embed/${both}?view=frame`)).body + (await api(both)).body;
  check('no id of a member anywhere', !list.some((m) => words.includes(m.memberId)));
  const several = await make([DEMO, FOREIGN]);
  const every = await make([]);
  check('a stream of several groups, or of all, has no one size', (await line(several)) === '' && (await line(every)) === '' && (await api(several)).body === '{"size":null}' && (await api(every)).body === '{"size":null}');
  check('a channel has subscribers, not members', (await api(await make([77]))).body === '{"size":null}');
  check('an id no bot knows', (await api(await make([DEMO, 999]))).body === '{"size":null}');

  console.log('\n4. It follows the group');
  const before = reads;
  await line(both);
  await api(both);
  await api(one);
  check('asked again and again, the core is read once in ten seconds', reads === before, `${String(reads - before)} more`);
  people.set(DEMO, list.map((m, i) => (i === 3 ? { ...m, memberStatus: 'left' } : m)));
  again();
  check('one leaves: one fewer', (await line(one)) === '20 members');
  people.set(DEMO, some(1, 'connected', 'owner'));
  again();
  check('a group of two: nothing', (await line(both)) === '' && (await api(both)).body === '{"size":null}');
  people.set(DEMO, list);
  self = { memberStatus: 'removed', memberRole: 'admin' };
  again();
  check('she is no longer in it: nothing, and not the number it once had', (await api(both)).body === '{"size":null}');
  self = HER;
  broken = true;
  again();
  check('the core cannot say: "not known now", which is not "nothing"', (await api(both)).statusCode === 503 && (await get(`/embed/${both}?view=frame`)).statusCode === 200);
  broken = false;
  check('  and it is asked again at once', (await api(both)).statusCode === 200);
  setGroupSizeSource({ ...core, listGroups: () => new Promise(() => undefined) });
  const t = Date.now();
  const slow = await Promise.race([get(`/embed/${both}?view=frame`), new Promise<null>((r) => setTimeout(() => r(null), 6000))]);
  check('a core that does not answer holds no page up', slow?.statusCode === 200 && facts(slow.body) === '' && Date.now() - t < 3000, `${String(Date.now() - t)} ms`);
  again();

  console.log('\n5. The Admin Panel');
  const admin = await signIn(app, 'operator', 'verify-full-view-password');
  const inst = await createEmbedInstance(db, 'New', { ...base, groupIds: [DEMO] });
  const url = `/embeds/${inst.id}`;
  const at = `/publishing/streams/${inst.id}`;
  let form = await admin.get(at);
  check('both switches there and off, the second not to be had yet', /name="size_show"\s+class|name="size_show"(?![^>]*checked)/.test(form) && /name="size_roles"[^>]*data-needs="size_show"[^>]*disabled/.test(form));
  check('it says what would be shown now', form.includes('has 21 members now, with 3 administrators, 3 moderators and 1 bot.'));
  await admin.save(url, form, { size_roles: 'on' });
  check('the second alone stores nothing, and the bots stay on by default', JSON.stringify((await getEmbedInstance(db, inst.id))?.settings.groupSize) === '{"show":false,"roles":false,"bots":true}', JSON.stringify((await getEmbedInstance(db, inst.id))?.settings.groupSize));
  await admin.save(url, await admin.get(at), { size_show: 'on' });
  form = await admin.get(at);
  check('the first on: shown, and the second can be had', (await line(inst.id)) === '21 members' && !/name="size_roles"[^>]*disabled/.test(form));
  await admin.save(url, form, { size_roles: 'on' });
  check('both on', (await line(inst.id)) === '21 members, 3 administrators, 3 moderators');
  form = await admin.get(at);
  check('the third switch is there, on by default', /name="size_bots"[^>]*checked/.test(form), /<input[^>]*name="size_bots"[^>]*>/.exec(form)?.[0] ?? '');
  await admin.save(url, form, { size_bots: null });
  check('and can be switched off', (await getEmbedInstance(db, inst.id))?.settings.groupSize.bots === false);
  await admin.save(url, await admin.get(at), { size_show: null });
  check('the first off takes the second along', (await getEmbedInstance(db, inst.id))?.settings.groupSize.roles === false && (await api(inst.id)).statusCode === 404);
  check('a stream of every group is told what to choose', (await admin.get(`/publishing/streams/${every}`)).includes('This stream shows every group'));
  await db.query("UPDATE embed_instances SET settings = settings - 'groupSize' WHERE id = $1", [inst.id]);
  check('an instance saved before this existed shows nothing', (await getEmbedInstance(db, inst.id))?.settings.groupSize.show === false);

  await stage.close();
  console.log(failures === 0 ? '\nPASS' : `\n${String(failures)} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
