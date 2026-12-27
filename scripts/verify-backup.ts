/**
 * The nightly backup, and the one tar warning it may live with (D-301).
 *
 * The backup of 2026-12-27 was thrown away because a picture arrived while the media archive was
 * being written: tar then ends with status 1 and "file changed as we read it". This runs the REAL
 * `deploy/backup.sh`, with the real tar, gzip and encryption, in a folder of its own, and adds a
 * file while tar is reading.
 *
 * Accepted is that one case. So every other way of ending is driven as well and has to fail:
 * a file that was there and changed, one that vanished, a second line beside the accepted one,
 * a status without a word, status 2, and an archive that cannot be read back.
 *
 * Only the parts a workstation does not have are stood in for: `pg_dump`, `getent`, `chgrp`.
 * What it cannot see is the host: root, the unit, the real database.
 *
 *   npx tsx scripts/verify-backup.ts
 */

import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tempDir } from './lib/temp.js';
import { readBackupStatus } from '../src/backup/status.js';
import { backupProblem } from '../src/web/panel/attention.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const REAL = readFileSync(resolve('deploy/backup.sh'), 'utf8').replace(/\r\n/g, '\n');
const HELPER = resolve('scripts/backup-crypt.mjs').replace(/\\/g, '/');
const HERE = ['bash', 'tar', 'gzip'].every((p) => spawnSync(p, ['--version'], { stdio: 'ignore' }).status === 0);

interface Ran {
  dir: string;
  code: number;
  said: string;
  status: Record<string, unknown>;
  /** Finished media archives, and anything half-done that was left. */
  media: string[];
  left: string[];
}
interface Stand {
  /** Called while tar is in the middle of the big file. */
  during?: (media: string) => void;
  /** A `tar` that stands before the real one; `$REAL_TAR` is the real one. */
  tar?: string;
  script?: string;
}

async function run(o: Stand = {}): Promise<Ran> {
  const dir = tempDir('cinderella-backup-');
  const media = join(dir, 'media');
  for (const d of ['bin', 'media/2026/12', 'media/derived/2026/12', 'quarantine', 'state', 'run']) mkdirSync(join(dir, d), { recursive: true });
  // Random, so that gzip has work to do and there is a middle to do something in.
  writeFileSync(join(media, '2026/12/big.enc'), randomBytes(48 * 1024 * 1024));
  writeFileSync(join(media, 'derived/2026/12/small.jpg'), 'a small one');
  writeFileSync(join(dir, 'quarantine/q.bin'), 'held');
  // An empty file is an empty SQLite database.
  writeFileSync(join(dir, 'state/c_chat.db'), '');
  writeFileSync(join(dir, 'pass'), 'a passphrase for this check\n');
  writeFileSync(join(dir, 'env'), 'DATABASE_URL=postgres://nobody@127.0.0.1/none\nMEDIA_ROOT=media\nQUARANTINE_ROOT=quarantine\nSIMPLEX_DB_PREFIX=state/c\n');
  const bin = (name: string, body: string): void => writeFileSync(join(dir, 'bin', name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  bin('pg_dump', 'for a in "$@"; do case "$a" in --file=*) echo dump >"${a#--file=}";; esac; done');
  bin('getent', 'exit 0');
  bin('chgrp', 'exit 0');
  if (o.tar) bin('tar', o.tar);
  writeFileSync(join(dir, 'backup.sh'), o.script ?? REAL);
  // What was there was there before: birth times are whole seconds.
  await sleep(1200);
  const child = spawn('bash', ['-c', 'export REAL_TAR="$(command -v tar)"; PATH="$PWD/bin:$PATH" exec bash backup.sh out'], {
    cwd: dir,
    env: {
      ...process.env,
      CINDERELLA_ENV: 'env',
      BACKUP_PASSPHRASE_FILE: 'pass',
      BACKUP_CRYPT_HELPER: HELPER,
      BACKUP_STATUS_PATH: 'run/status.json',
      BACKUP_PROGRESS_PATH: 'run/progress.json',
      BACKUP_REQUEST_PATH: 'run/request',
      BACKUP_STATUS_OWNER: 'nobody',
    },
  });
  let said = '';
  child.stdout.on('data', (d) => (said += String(d)));
  child.stderr.on('data', (d) => (said += String(d)));
  let over = false;
  const ended = new Promise<number>((r) =>
    child.on('close', (c) => {
      over = true;
      r(c ?? 1);
    }),
  );
  if (o.during) {
    const out = join(dir, 'out');
    let done = false;
    while (!over && !done) {
      const part = existsSync(out) ? readdirSync(out).find((n) => /^\.cinderella-media-.*\.gz\.part$/.test(n)) : undefined;
      const size = part ? (statSync(join(out, part), { throwIfNoEntry: false })?.size ?? 0) : 0;
      if (size > 2 * 1024 * 1024) {
        o.during(media);
        done = true;
      } else await sleep(5);
    }
    if (!done) throw new Error(`The middle of the archive was missed.\n${said}`);
  }
  const code = await ended;
  const out = readdirSync(join(dir, 'out'));
  return {
    dir,
    code,
    said,
    status: JSON.parse(readFileSync(join(dir, 'run/status.json'), 'utf8')) as Record<string, unknown>,
    media: out.filter((n) => n.startsWith('cinderella-media-')),
    left: out.filter((n) => n.startsWith('.')),
  };
}

/** Unpacks a finished archive the way BACKUP.md says, and reads what is in it. */
function unpack(r: Ran): Map<string, string> {
  const back = join(r.dir, 'back');
  mkdirSync(back);
  const enc = join('out', r.media[0] ?? 'none');
  if (spawnSync(process.execPath, [HELPER, 'decrypt', enc, 'media.tar.gz', 'pass'], { cwd: r.dir }).status !== 0) throw new Error('decrypt');
  if (spawnSync('tar', ['-xzf', 'media.tar.gz', '-C', 'back'], { cwd: r.dir }).status !== 0) throw new Error('untar');
  const files = new Map<string, string>();
  for (const f of readdirSync(back, { recursive: true, withFileTypes: true })) {
    if (f.isFile()) files.set(join(f.parentPath, f.name).slice(back.length + 1).replace(/\\/g, '/'), sha(readFileSync(join(f.parentPath, f.name))));
  }
  return files;
}

function failed(name: string, r: Ran, words: RegExp): void {
  check(`${name}: the run fails`, r.code !== 0 && r.status['result'] === 'failed' && r.status['stage'] === 'media', `${String(r.code)} ${String(r.status['result'])} ${String(r.status['stage'])}`);
  check('  no media archive is kept, and nothing half-done is left', r.media.length === 0 && r.left.length === 0, [...r.media, ...r.left].join(' '));
  check('  and it says why', words.test(r.said), r.said.slice(-300));
}

async function main(): Promise<void> {
  if (!HERE) {
    console.error('bash, tar and gzip are needed. This check was NOT run.');
    process.exit(2);
  }

  console.log('\n1. A quiet run');
  {
    const r = await run();
    check('it ends well', r.code === 0 && r.status['result'] === 'ok' && r.status['stage'] === 'complete', r.said.slice(-300));
    check('and the record says that nothing arrived', r.status['arrivedDuringRun'] === false && !JSON.stringify(r.status['warnings']).includes('arrived'));
  }

  console.log('\n2. A file arrives while the archive is being written');
  {
    const arrive = (media: string): void => writeFileSync(join(media, '2026/12/arrived.jpg'), 'new');
    const r = await run({ during: arrive });
    check('CONTROL: the real tar did complain', /2026\/12: file changed as we read it/.test(r.said), r.said);
    check('the backup is complete', r.code === 0 && r.status['result'] === 'ok' && r.status['stage'] === 'complete', r.said.slice(-300));
    check('the record says that a file arrived meanwhile', r.status['arrivedDuringRun'] === true && /arrived while the media archive/.test(JSON.stringify(r.status['warnings'])), JSON.stringify(r.status));
    const got = unpack(r);
    check('unpacked, everything that was there is in it, byte for byte', got.get('2026/12/big.enc') === sha(readFileSync(join(r.dir, 'media/2026/12/big.enc'))) && got.get('derived/2026/12/small.jpg') === sha(Buffer.from('a small one')), [...got.keys()].join(' '));
    check('nothing half-done is left', r.left.length === 0, r.left.join(' '));
    const read = await readBackupStatus(join(r.dir, 'run/status.json'));
    check('the panel reads the record, shows the line, and Home calls nothing wrong', read.status?.warnings.some((w) => /arrived/.test(w)) === true && backupProblem(read, Date.now()) === null);

    const before = await run({ during: arrive, script: REAL.replace('[ "$may" = arrivals ]', 'false') });
    check('MUTATION: without the exception the same arrival throws the run away', before.code !== 0 && before.status['result'] === 'failed');
  }

  console.log('\n3. The way her own files arrive: written as .tmp, then renamed');
  {
    const r = await run({
      during: (media) => {
        writeFileSync(join(media, '2026/12/late.enc.tmp'), 'half');
        renameSync(join(media, '2026/12/late.enc.tmp'), join(media, '2026/12/late.enc'));
        writeFileSync(join(media, 'derived/2026/12/still.jpg.tmp'), 'half');
      },
    });
    check('the backup is complete', r.code === 0 && r.status['result'] === 'ok', r.said.slice(-300));
    check('and holds no half-written file', ![...unpack(r).keys()].some((k) => k.endsWith('.tmp')));
  }

  console.log('\n4. Everything else still fails');
  const media = (body: string): string => `case "$*" in *-czf*media*) ${body};; *) exec "$REAL_TAR" "$@";; esac`;
  const line = (text: string): string => `echo "tar: ${text}" >&2`;
  const CHANGED = line('./2026/12: file changed as we read it');
  const broken = [
    await run({ during: (media) => appendFileSync(join(media, '2026/12/big.enc'), randomBytes(4096)) }),
    await run({ tar: media(`"$REAL_TAR" "$@"; ${line('./2026/12/x: File removed before we read it')}; exit 1`) }),
    await run({ tar: media(`"$REAL_TAR" "$@"; ${CHANGED}; ${line('./2026/12/x: Cannot open: Permission denied')}; exit 1`) }),
    await run({ tar: media(`"$REAL_TAR" "$@"; ${CHANGED}; exit 2`) }),
    await run({ tar: media('"$REAL_TAR" "$@"; exit 1') }),
    await run({ tar: media(`"$REAL_TAR" "$@"; ${line('./2026/13: file changed as we read it')}; exit 1`) }),
  ];
  failed('a file that was there changes under the reading', broken[0] as Ran, /tar failed with status 1/);
  failed('a file vanishes', broken[1] as Ran, /tar failed with status 1/);
  failed('the accepted line and another beside it', broken[2] as Ran, /tar failed with status 1/);
  failed('the accepted line, but a status above 1', broken[3] as Ran, /tar failed with status 2/);
  failed('status 1 without a word', broken[4] as Ran, /tar failed with status 1/);
  failed('the accepted line about something that is not there', broken[5] as Ran, /tar failed with status 1/);
  {
    const quarantine = `case "$*" in *-czf*quarantine*) "$REAL_TAR" "$@"; ${line('.: file changed as we read it')}; exit 1;; *) exec "$REAL_TAR" "$@";; esac`;
    const r = await run({ tar: quarantine });
    check('the same line in the quarantine archive: held evidence is not to change, the run fails', r.code !== 0 && r.status['stage'] === 'quarantine', String(r.status['stage']));
  }

  console.log('\n5. An archive that cannot be read back');
  const cut = 'for a in "$@"; do case "$a" in *.gz.part) p="$a";; esac; done; head -c 1000000 "$p" >"$p.x"; mv "$p.x" "$p"';
  const unread = [
    await run({ tar: media(`"$REAL_TAR" "$@"; ${cut}; exit 0`) }),
    await run({ tar: media(`"$REAL_TAR" "$@"; ${cut}; ${CHANGED}; exit 1`) }),
  ];
  failed('tar says all is well and the file is cut', unread[0] as Ran, /cannot be read back/);
  failed('a file arrives and the archive is cut', unread[1] as Ran, /cannot be read back/);

  console.log(failures === 0 ? '\nBackup: PASSED\n' : `\nBackup: ${String(failures)} FAILED\n`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
