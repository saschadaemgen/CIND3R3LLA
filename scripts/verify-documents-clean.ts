/**
 * A voice message and a document are published as cleaned copies, or not at all (D-298).
 *
 * One real file per format is made with an author, a device, a place and a time written into
 * it in every spot known here. Beside them: one that cannot be cleaned, one with a script,
 * one with a macro, locked and damaged ones. Then the real capture path, the real public
 * route and the real migration are driven over them.
 *
 * The counter-test is inside: what "clean" means is one function, and it is applied to the
 * ORIGINAL too, where every case must go red. A check that cannot fail proves nothing.
 *
 * It cannot see what a page shows or a voice says, nor a spot nobody has thought of.
 *
 *   npx tsx scripts/verify-documents-clean.ts
 */

import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { deflateSync } from 'node:zlib';
import ffmpegPath from 'ffmpeg-static';
import * as mupdf from 'mupdf';
import sharp from 'sharp';
import { buildStage, DEMO, ADA } from './lib/full-view-stage.js';
import { updateMedia, upsertMessage } from '../src/db/messages.js';
import { stripAndRecord, checkPublishedMedia } from '../src/media/pipeline.js';
import { clearMediaFailures, recentMediaFailures } from '../src/media/failures.js';
import { audioTraces } from '../src/media/audio-clean.js';
import { looksTheSame, pagesOf, pdfTraces } from '../src/media/pdf-scrub.js';
import { loadMigrationFiles } from '../src/db/migrate.js';

let failures = 0;
function check(label: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${label}${!ok && detail ? `: ${detail}` : ''}`);
}

const run = promisify(execFile);
const binary = ffmpegPath as unknown as string;
const ff = async (args: string[]): Promise<string> =>
  (await run(binary, ['-y', '-nostdin', '-v', 'error', ...args], { maxBuffer: 32 * 1024 * 1024, windowsHide: true })).stdout;

const WHO = 'AUTHOR-Jane-Roe';
const DEVICE = 'DEVICE-Pixel-9';
const PLACE = 'PLACE48.137N11.575E';
const WHEN = '2026-08-01';
const SECRETS = [WHO, DEVICE, PLACE, WHEN, '20260801'];
/** A member's own file name: it names them and the day, and must reach nobody. */
const NAME = 'Jane-Roe_lease_2026-08-01';

/** Which planted words are anywhere in these bytes, packed streams included. */
function secretsIn(bytes: Buffer): string[] {
  const hay = [bytes];
  if (bytes.toString('latin1', 0, 5) === '%PDF-') {
    const doc = new mupdf.PDFDocument(bytes);
    for (let n = 1; n < doc.countObjects(); n++) {
      const o = doc.newIndirect(n);
      if (o.isStream()) {
        hay.push(Buffer.from(o.readRawStream().asUint8Array()));
        try {
          hay.push(Buffer.from(o.readStream().asUint8Array()));
        } catch {
          /* a picture MuPDF will not unpack: its raw bytes are searched */
        }
      }
    }
  }
  return SECRETS.filter((s) => hay.some((h) => h.includes(Buffer.from(s)) || h.includes(Buffer.from(s, 'utf16le')) || h.includes(Buffer.from(s, 'utf16le').swap16())));
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'cinderella-dclean-'));
  const at = (n: string): string => join(dir, n);

  /* ── The fixtures ─────────────────────────────────────────────────────── */

  const meta = ['-metadata', `artist=${WHO}`, '-metadata', `location=${PLACE}`, '-metadata', `comment=${DEVICE}`, '-metadata', `date=${WHEN}`, '-metadata', `title=${WHO}`, '-metadata', `creation_time=${WHEN}T10:00:00Z`];
  const sound = ['-f', 'lavfi', '-i', 'sine=sample_rate=48000:duration=2'];
  writeFileSync(at('cover.jpg'), await sharp({ create: { width: 64, height: 64, channels: 3, background: '#2a6' } }).jpeg().withExif({ IFD0: { Artist: WHO } }).toBuffer());
  await ff([...sound, '-i', at('cover.jpg'), '-map', '0:a', '-map', '1:v', '-c:v', 'copy', '-disposition:v', 'attached_pic', ...meta, '-c:a', 'libmp3lame', '-q:a', '4', at('a.mp3')]);
  await ff([...sound, ...meta, '-c:a', 'aac', '-movflags', 'use_metadata_tags', at('a.m4a')]);
  await ff([...sound, ...meta, '-c:a', 'libopus', at('a.ogg')]);
  await ff([...sound, ...meta, '-c:a', 'libvorbis', at('v.ogg')]);
  await ff([...sound, ...meta, '-c:a', 'pcm_s16le', '-write_bext', '1', at('a.wav')]);

  const jpeg = await sharp({ create: { width: 60, height: 40, channels: 3, background: '#c33' } })
    .jpeg()
    .withExif({ IFD0: { Artist: WHO, Make: DEVICE, Copyright: PLACE, DateTime: WHEN } })
    .toBuffer();

  interface PdfOptions {
    script?: boolean;
    launch?: boolean;
    attached?: boolean;
    hiddenLayer?: boolean;
    password?: boolean;
    tagged?: boolean;
  }
  const pdf = (o: PdfOptions = {}): Buffer => {
    const doc = new mupdf.PDFDocument();
    const font = doc.addSimpleFont(new mupdf.Font('Helvetica'));
    const plain = doc.addImage(new mupdf.Image(jpeg));
    // The same picture, packed a second time over, as some programs write it.
    const packed = doc.addRawStream(deflateSync(jpeg), {
      Type: doc.newName('XObject'),
      Subtype: doc.newName('Image'),
      Width: 60,
      Height: 40,
      BitsPerComponent: 8,
      ColorSpace: doc.newName('DeviceRGB'),
      Filter: [doc.newName('FlateDecode'), doc.newName('DCTDecode')],
    });
    const res = doc.addObject({ Font: { F1: font }, XObject: { I1: plain, I2: packed } });
    for (const line of ['Lease written by Jane Roe', 'Second page of it']) {
      doc.insertPage(-1, doc.addPage([0, 0, 320, 320], 0, res, `% ${DEVICE}\nBT /F1 18 Tf 20 280 Td (${line}) Tj ET q 90 0 0 60 20 90 cm /I1 Do Q q 90 0 0 60 150 90 cm /I2 Do Q`));
    }
    const page = doc.loadPage(0);
    const mark = page.createAnnotation('Highlight');
    mark.setQuadPoints([[20, 22, 150, 22, 20, 44, 150, 44]]);
    mark.setContents(PLACE);
    mark.setAuthor(WHO);
    mark.update();
    const note = page.createAnnotation('FreeText');
    note.setRect([20, 240, 260, 270]);
    note.setContents('a note on the page');
    note.setAuthor(WHO);
    note.update();
    page.createLink([20, 50, 120, 70], 'https://example.org/');
    doc.setMetaData('info:Author', WHO);
    doc.setMetaData('info:Producer', DEVICE);
    doc.setMetaData('info:CreationDate', 'D:20260801100000');
    const root = doc.getTrailer().get('Root');
    root.put('Metadata', doc.addStream(`<x:xmpmeta>${PLACE} ${WHEN}</x:xmpmeta>`, { Type: doc.newName('Metadata'), Subtype: doc.newName('XML') }));
    doc.findPage(0).put('PieceInfo', { App: { Private: doc.newString(WHO) } });
    if (o.tagged) {
      const element = doc.addObject({ Type: doc.newName('StructElem'), S: doc.newName('P'), T: doc.newString(WHO), A: { O: doc.newName('Layout') } });
      root.put('StructTreeRoot', { Type: doc.newName('StructTreeRoot'), K: element });
      root.put('MarkInfo', { Marked: true });
    }
    if (o.script) root.put('OpenAction', { S: doc.newName('JavaScript'), JS: doc.newString('app.alert(1)') });
    if (o.launch) doc.findPage(1).put('Annots', [doc.addObject({ Type: doc.newName('Annot'), Subtype: doc.newName('Link'), Rect: [0, 0, 10, 10], A: { S: doc.newName('Launch'), F: doc.newString('cmd.exe') } })]);
    if (o.attached) doc.insertEmbeddedFile('x.txt', doc.addEmbeddedFile('x.txt', 'text/plain', Buffer.from(WHO), new Date(0), new Date(0)));
    if (o.hiddenLayer) {
      const layer = doc.addObject({ Type: doc.newName('OCG'), Name: doc.newString('draft') });
      root.put('OCProperties', { OCGs: [layer], D: { OFF: [layer] } });
    }
    return Buffer.from(doc.saveToBuffer(o.password ? 'encrypt=aes-256,user-password=secret,owner-password=secret2' : '').asUint8Array());
  };

  // An earlier version: saved, changed, and saved again on top, as editors do.
  const first = new mupdf.PDFDocument(pdf({ tagged: true }));
  const earlier = first.addStream(`draft by ${WHO} at ${PLACE}`, {});
  first.getTrailer().get('Root').put('Draft', earlier);
  const v1 = Buffer.from(first.saveToBuffer('').asUint8Array());
  const second = new mupdf.PDFDocument(v1);
  second.getTrailer().get('Root').delete('Draft');
  const revised = Buffer.from(second.saveToBuffer('incremental').asUint8Array());

  const notes = Buffer.from('Notes of the meeting.\nÄpfel und Birnen.\n', 'utf8');
  const docx = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.from(`word/document.xml docProps/core.xml ${WHO}`)]);
  const docm = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.from(`word/vbaProject.bin ${WHO}`)]);
  const firmware = Buffer.concat([Buffer.from([0xe9, 3, 2, 0x4f]), Buffer.from(`/home/${WHO}/build ${WHEN}`)]);

  interface Case {
    key: string;
    type: 'voice' | 'file';
    ext: string;
    mime: string;
    bytes: Buffer;
    /** 'clean' is published as a copy; anything else is the reason it is withheld. */
    expect: 'clean' | RegExp | 'fault';
  }
  const octet = 'application/octet-stream';
  const f = (n: string): Buffer => readFileSync(at(n));
  const cases: Case[] = [
    { key: 'mp3', type: 'file', ext: 'mp3', mime: 'audio/mpeg', bytes: f('a.mp3'), expect: 'clean' },
    { key: 'voice (m4a)', type: 'voice', ext: 'm4a', mime: 'audio/mp4', bytes: f('a.m4a'), expect: 'clean' },
    { key: 'opus', type: 'voice', ext: 'ogg', mime: 'audio/ogg', bytes: f('a.ogg'), expect: 'clean' },
    { key: 'vorbis', type: 'file', ext: 'ogg', mime: 'audio/ogg', bytes: f('v.ogg'), expect: 'clean' },
    { key: 'wav', type: 'file', ext: 'wav', mime: 'audio/wav', bytes: f('a.wav'), expect: 'clean' },
    { key: 'pdf with an earlier version', type: 'file', ext: 'pdf', mime: 'application/pdf', bytes: revised, expect: 'clean' },
    { key: 'text', type: 'file', ext: 'txt', mime: 'text/plain', bytes: notes, expect: 'clean' },
    { key: 'word document', type: 'file', ext: 'docx', mime: octet, bytes: docx, expect: /format that cannot be cleaned/ },
    { key: 'word with a macro', type: 'file', ext: 'docm', mime: octet, bytes: docm, expect: /format that cannot be cleaned/ },
    { key: 'firmware', type: 'file', ext: 'bin', mime: octet, bytes: firmware, expect: /format that cannot be cleaned/ },
    { key: 'pdf with a script', type: 'file', ext: 'pdf', mime: 'application/pdf', bytes: pdf({ script: true }), expect: /script/ },
    { key: 'pdf that starts a program', type: 'file', ext: 'pdf', mime: 'application/pdf', bytes: pdf({ launch: true }), expect: /opens or runs/ },
    { key: 'pdf with a file attached', type: 'file', ext: 'pdf', mime: 'application/pdf', bytes: pdf({ attached: true }), expect: /attached/ },
    { key: 'pdf with a hidden layer', type: 'file', ext: 'pdf', mime: 'application/pdf', bytes: pdf({ hiddenLayer: true }), expect: /hidden layer/ },
    { key: 'pdf with a password', type: 'file', ext: 'pdf', mime: 'application/pdf', bytes: pdf({ password: true }), expect: /password/ },
    { key: 'damaged pdf', type: 'file', ext: 'pdf', mime: 'application/pdf', bytes: pdf().subarray(0, 900), expect: /damaged/ },
    { key: 'a zip called txt', type: 'file', ext: 'txt', mime: 'text/plain', bytes: Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4, 0, 0]), Buffer.from(WHO)]), expect: /not plain text/ },
    { key: 'damaged sound', type: 'voice', ext: 'm4a', mime: 'audio/mp4', bytes: Buffer.from(`ftyp is missing ${WHO}`), expect: 'fault' },
    { key: 'a film called mp3', type: 'file', ext: 'mp3', mime: 'audio/mpeg', bytes: Buffer.from(`#EXTM3U\nfile:///etc/passwd\n${WHO}`), expect: 'fault' },
  ];

  /** What "clean" means. Applied to the copy, and in the counter-test to the original. */
  const isClean = async (c: Case, file: string): Promise<string[]> => {
    const bytes = readFileSync(file);
    const found = secretsIn(bytes);
    if (c.mime.startsWith('audio/')) found.push(...(await audioTraces(file, c.mime)));
    if (c.mime === 'application/pdf') found.push(...pdfTraces(bytes));
    return found;
  };

  console.log('\n1. Counter-test: without cleaning, every planted file is found out');
  for (const c of cases.filter((x) => x.expect === 'clean' && x.mime !== 'text/plain')) {
    writeFileSync(at(`orig.${c.ext}`), c.bytes);
    const found = await isClean(c, at(`orig.${c.ext}`));
    check(`${c.key}: the original goes red`, found.some((x) => SECRETS.includes(x)), found.join(' | '));
  }

  console.log('\n2. Captured through the real path');
  const stage = await buildStage();
  const { app, db, mediaRoot } = stage;
  clearMediaFailures();
  let seq = 900;
  const posted = new Map<string, { id: number; rel: string; c: Case }>();
  for (const c of cases) {
    seq += 1;
    const id = await upsertMessage(db, {
      groupId: DEMO, groupMsgId: seq, sharedMsgId: null, senderMemberId: ADA, senderDisplayName: 'Ada',
      sentAt: `2026-09-02T12:${String(seq % 60).padStart(2, '0')}:00Z`, type: c.type, textBody: `see ${c.key}`, linksText: null, rawJson: {},
    });
    const rel = `in/${String(id)}-${NAME}.${c.ext}`;
    writeFileSync(join(mediaRoot, rel), c.bytes);
    await updateMedia(db, DEMO, seq, { mediaPath: rel, mediaMime: c.mime, mediaSize: c.bytes.length });
    await stripAndRecord(db, mediaRoot, id, rel, c.mime);
    posted.set(c.key, { id, rel, c });
  }
  const row = async (id: number) =>
    (await db.query<{ media_derived_path: string | null; media_strip_skipped: string | null }>('SELECT media_derived_path, media_strip_skipped FROM messages WHERE id = $1', [id])).rows[0]!;
  const url = (id: number): string => `/embed/${stage.open}/media/${String(id)}`;

  for (const { id, rel, c } of posted.values()) {
    const served = await app.inject({ method: 'GET', url: url(id) });
    const state = await row(id);
    check(`${c.key}: the member's original is untouched`, readFileSync(join(mediaRoot, rel)).equals(c.bytes));
    if (c.expect === 'clean') {
      const out = at(`served.${c.ext}`);
      writeFileSync(out, served.rawPayload);
      check(`${c.key}: published`, served.statusCode === 200, `${String(served.statusCode)} ${state.media_strip_skipped ?? ''}`);
      if (served.statusCode !== 200) continue;
      const found = await isClean(c, out);
      check(`${c.key}: nothing planted is left`, found.length === 0, found.join(' | '));
      const disposition = String(served.headers['content-disposition']);
      check(`${c.key}: named after the post, not after the member's file`, disposition.includes(`filename="cinderella-${c.type}-${String(id)}.`) && !disposition.includes('Jane'), disposition);
    } else {
      check(`${c.key}: not published`, served.statusCode === 404, String(served.statusCode));
      if (c.expect === 'fault') {
        check(`${c.key}: reported`, recentMediaFailures().some((x) => x.messageId === id));
      } else {
        check(`${c.key}: the reason is on record`, c.expect.test(state.media_strip_skipped ?? ''), state.media_strip_skipped ?? 'none');
        check(`${c.key}: reported to the operator`, recentMediaFailures().some((x) => x.messageId === id && x.reason === 'withheld' && c.expect instanceof RegExp && c.expect.test(x.detail)));
      }
    }
  }
  check('no reason names a file or quotes from it', recentMediaFailures().every((x) => !x.detail.includes('Jane') && !SECRETS.some((s) => x.detail.includes(s))));

  console.log('\n3. The same sound, the same pages, the same words');
  const samples = async (file: string): Promise<string> => ff(['-i', file, '-map', '0:a:0', '-f', 'md5', '-']);
  for (const c of cases.filter((x) => x.expect === 'clean' && x.mime.startsWith('audio/'))) {
    writeFileSync(at(`orig.${c.ext}`), c.bytes);
    const served = await app.inject({ method: 'GET', url: url(posted.get(c.key)!.id) });
    writeFileSync(at(`served.${c.ext}`), served.rawPayload);
    check(`${c.key}: every sample is the same`, (await samples(at(`orig.${c.ext}`))) === (await samples(at(`served.${c.ext}`))));
  }
  const textPost = await app.inject({ method: 'GET', url: url(posted.get('text')!.id) });
  check('text: byte for byte', textPost.rawPayload.equals(notes) && String(textPost.headers['content-type']).startsWith('text/plain'));
  const pdfPost = await app.inject({ method: 'GET', url: url(posted.get('pdf with an earlier version')!.id) });
  const a = pagesOf(new mupdf.PDFDocument(revised));
  const b = pagesOf(new mupdf.PDFDocument(pdfPost.rawPayload));
  check('pdf: both pages look the same', a.length === 2 && b.length === 2 && a.every((p, i) => looksTheSame(p, b[i]!)));
  check('pdf: the text on the pages stays, the author named in it too', b[0]!.words.includes('Lease written by Jane Roe') && b[0]!.words.includes('a note on the page') && b[1]!.words.includes('Second page of it'), JSON.stringify(b.map((p) => p.words)));
  check('pdf: the web link stays', new mupdf.PDFDocument(pdfPost.rawPayload).loadPage(0).getLinks().some((l) => l.getURI() === 'https://example.org/'));
  const blank = new mupdf.PDFDocument();
  blank.insertPage(-1, blank.addPage([0, 0, 320, 320], 0, {}, ''));
  check('CONTROL: an empty page does not count as the same', !looksTheSame(a[0]!, pagesOf(blank)[0]!));

  console.log('\n4. What a visitor reads');
  const page = async (id: number): Promise<string> => (await app.inject({ method: 'GET', url: `/embed/${stage.open}/m/${String(id)}`, headers: { 'sec-fetch-dest': 'iframe' } })).body;
  const voice = await page(posted.get('voice (m4a)')!.id);
  check('"Metadata removed" stands under a cleaned voice message', voice.includes('<span class="cleaned-note">Metadata removed</span>'));
  check('and under a cleaned document', (await page(posted.get('pdf with an earlier version')!.id)).includes('<span class="cleaned-note">Metadata removed</span>'));
  const refusedPage = await page(posted.get('firmware')!.id);
  const view = await app.inject({ method: 'GET', url: `/embed/${stage.open}/media/${String(stage.ids.cover)}?part=audio` });
  check('a withheld file leaves the words and no link', refusedPage.includes('see firmware') && !refusedPage.includes('Download file') && !refusedPage.includes(`/media/${String(posted.get('firmware')!.id)}`) && !refusedPage.includes('class="cleaned-note"'));
  check('no page names the member\'s file', !voice.includes('lease_') && !refusedPage.includes('lease_'));
  check('her own song is served as before, label and all left alone', view.statusCode === 200 && !(await page(stage.ids.cover)).includes('class="cleaned-note"'));

  console.log('\n5. Files published before this');
  const mark = 'no stripper for this format on this instance';
  const before = [posted.get('voice (m4a)')!, posted.get('firmware')!];
  for (const p of before) await db.query('UPDATE messages SET media_derived_path = NULL, media_strip_skipped = $2 WHERE id = $1', [p.id, mark]);
  check('CONTROL: the old mark no longer serves the original', (await app.inject({ method: 'GET', url: url(before[0]!.id) })).statusCode === 404);
  const migration = (await loadMigrationFiles()).find((m) => m.sql.includes('Voice messages and documents are cleaned'));
  await stage.pg.exec(migration?.sql ?? 'SELECT 1/0');
  check('the migration takes the old mark away', (await row(before[0]!.id)).media_strip_skipped === null && (await row(before[1]!.id)).media_strip_skipped === null);
  clearMediaFailures();
  const boot = await checkPublishedMedia(db, mediaRoot);
  check('the boot cleans what can be and marks what cannot', (await row(before[0]!.id)).media_derived_path !== null && /cannot be cleaned/.test((await row(before[1]!.id)).media_strip_skipped ?? ''), JSON.stringify(boot));
  clearMediaFailures();
  const again = await checkPublishedMedia(db, mediaRoot);
  check('after a restart the operator is told again', again.withheld >= 9 && recentMediaFailures().some((x) => x.messageId === before[1]!.id && x.reason === 'withheld'), JSON.stringify(again));
  // The two that failed with a fault are tried again; nothing that was refused is.
  check('and nothing refused is tried again', again.checked === 2, JSON.stringify(again));

  await stage.close();
  console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${String(failures)} CHECK(S) FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
