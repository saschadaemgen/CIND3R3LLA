/**
 * A PDF without its hidden data (D-298). Runs in a worker thread (`pdf-worker.ts`).
 *
 * The document is not re-made: its pages, fonts, pictures and drawing commands stay the
 * objects they were. What happens to it:
 *
 *   - anything that runs or loads (scripts, actions that open something, attached files,
 *     forms of the XFA kind, references to other files) REFUSES it, as does a lock, damage,
 *     or a layer that is switched off;
 *   - comments and form fields are drawn into the page as they looked, and are then gone;
 *   - every dictionary keeps only the keys of {@link KEYS}. Title, author, program, dates,
 *     the XMP packets and the accessibility tree are not on it, nor is anything nobody
 *     thought of;
 *   - a JPEG inside it loses its camera block, which a PDF carries through unread;
 *   - it is written afresh, so earlier versions and deleted objects are not in it.
 *
 * NOTHING IS TAKEN ON TRUST. Every page of the copy must draw the same pixels and yield the
 * same text as the original, and {@link pdfTraces} reads the copy back against the same list.
 *
 * It cannot see what the page itself shows or hides: text under a black box, white text, the
 * part of a picture that is cropped away, names inside an embedded font.
 */

import { deflateSync, inflateSync } from 'node:zlib';
import * as mupdf from 'mupdf';
import { Refusal } from './clean-refusal.js';

type Obj = mupdf.PDFObject;

const MAX_PAGES = 300;
/** Pixels of one page at 72 per inch. A0 is about 8 million. */
const MAX_PAGE_PIXELS = 20_000_000;

/** Every key a clean document may use, outside the tables of names below. */
const KEYS = new Set(
  (
    'Type Subtype Pages Kids Count Parent Resources MediaBox CropBox BleedBox TrimBox ArtBox ' +
    'Contents Rotate Group UserUnit Tabs Version Lang PageMode PageLayout Outlines Names Dests ' +
    'PageLabels First Last Prev Next Title Dest A S URI D F C Nums P St Annots Rect Border BS H ' +
    'QuadPoints W LW LC LJ ML RI OP op OPM Font BG BG2 UCR UCR2 TR TR2 HT FL SM SA BM SMask CA ' +
    'ca AIS TK UseBlackPtComp G BC HalftoneType Frequency Angle SpotFunction TransferFunction CS ' +
    'I K Width Height ColorSpace BitsPerComponent Intent ImageMask Mask Decode Interpolate ' +
    'SMaskInData Matte Name FormType BBox Matrix PatternType PaintType TilingType XStep YStep ' +
    'Shading ExtGState ShadingType Background AntiAlias Coords Domain Function Extend ' +
    'BitsPerCoordinate BitsPerFlag VerticesPerRow FunctionType Range Size BitsPerSample Order ' +
    'Encode C0 C1 N Functions Bounds WhitePoint BlackPoint Gamma Alternate Colorants Process ' +
    'MixingHints Components BaseFont FirstChar LastChar Widths FontDescriptor Encoding ' +
    'ToUnicode DescendantFonts CIDSystemInfo Registry Ordering Supplement DW DW2 W2 CIDToGIDMap ' +
    'FontBBox FontMatrix CharProcs Differences BaseEncoding FontName FontFamily FontStretch ' +
    'FontWeight Flags ItalicAngle Ascent Descent Leading CapHeight XHeight StemV StemH AvgWidth ' +
    'MaxWidth MissingWidth FontFile FontFile2 FontFile3 CharSet CIDSet Style Panose Length ' +
    'Filter DecodeParms DL Length1 Length2 Length3 Predictor Colors Columns EarlyChange ' +
    'EndOfLine EncodedByteAlign Rows EndOfBlock BlackIs1 DamagedRowsBeforeError ColorTransform ' +
    'MCID ActualText Alt E Limits Root XObject Pattern Properties'
  ).split(' '),
);

/** Under `Resources`, these are tables whose keys are names the maker chose. */
const NAME_TABLES = new Set(['Font', 'XObject', 'ExtGState', 'ColorSpace', 'Pattern', 'Shading', 'Properties']);

/** A key that means the document runs, opens or carries something. */
const LOADS: Readonly<Record<string, string>> = {
  JavaScript: 'contains a script',
  JS: 'contains a script',
  AA: 'runs something on its own',
  EmbeddedFiles: 'has files attached',
  EF: 'has files attached',
  AF: 'has files attached',
  XFA: 'is a form that runs scripts',
  RichMediaContent: 'contains a player',
  Ref: 'loads pages from another file',
  OPI: 'loads pictures from another file',
  Collection: 'is a bundle of files',
  PS: 'contains printer commands',
};

const LOADING_ANNOTATIONS = new Set(['FileAttachment', 'Sound', 'Movie', 'Screen', '3D', 'RichMedia']);

type Where = 'dict' | 'names' | 'resources' | 'action';

interface Seen {
  obj: Obj;
  where: Where;
}

/** Every dictionary reachable from the catalog, once each, with the role it is met in. */
function walk(root: Obj, visit: (dict: Obj, where: Where) => void): void {
  const done = new Set<number>();
  const todo: Seen[] = [{ obj: root, where: 'dict' }];
  while (todo.length > 0) {
    const { obj, where } = todo.pop() as Seen;
    if (obj.isIndirect()) {
      const n = obj.asIndirect();
      if (done.has(n)) continue;
      done.add(n);
    }
    if (obj.isArray()) {
      obj.forEach((v) => todo.push({ obj: v, where }));
    } else if (obj.isDictionary()) {
      visit(obj, where);
      obj.forEach((v, key) => {
        const k = String(key);
        const next: Where =
          where === 'resources' && NAME_TABLES.has(k)
            ? 'names'
            : k === 'Resources'
              ? 'resources'
              : k === 'CharProcs' || k === 'Colorants' || (k === 'Dests' && v.isDictionary() && v.get('Names').isNull() && v.get('Kids').isNull())
                ? 'names'
                : k === 'A' && where === 'dict'
                  ? 'action'
                  : 'dict';
        todo.push({ obj: v, where: next });
      });
    }
  }
}

const allowedIn = (where: Where, key: string): boolean =>
  where === 'names'
    ? true
    : where === 'resources'
      ? NAME_TABLES.has(key)
      : where === 'action'
        ? key === 'Type' || key === 'S' || key === 'D' || key === 'URI'
        : KEYS.has(key);

const nameOf = (o: Obj): string => (o.isName() ? o.asName() : '');

function refuseAction(action: Obj): void {
  if (action.isNull() || action.isArray() || action.isName() || action.isString()) return;
  const kind = nameOf(action.get('S'));
  if (kind === 'JavaScript') throw new Refusal('contains a script');
  if (kind !== 'GoTo' && kind !== 'URI') throw new Refusal('has a link that opens or runs something');
  if (!action.get('Next').isNull()) throw new Refusal('runs something on its own');
  if (kind === 'URI' && !/^(https?|mailto):/i.test(action.get('URI').asString())) {
    throw new Refusal('has a link to something that is not a web page');
  }
}

/** Throws when anything in the document runs, loads or is hidden. Looks, changes nothing. */
function refuseWhatRuns(catalog: Obj): void {
  refuseAction(catalog.get('OpenAction'));
  const layers = catalog.get('OCProperties', 'D');
  if (!layers.isNull()) {
    const off = layers.get('OFF');
    if ((off.isArray() && off.length > 0) || nameOf(layers.get('BaseState')) === 'OFF') {
      throw new Refusal('has a hidden layer');
    }
  }
  walk(catalog, (dict, where) => {
    if (where === 'names') return;
    dict.forEach((v, key) => {
      const k = String(key);
      const why = LOADS[k];
      // Name tables are skipped above: there a key is a name the maker chose, `PS` or `JS` too.
      if (why) throw new Refusal(why);
      if (k === 'A' && where === 'dict') refuseAction(v);
    });
    if (dict.isStream() && (!dict.get('F').isNull() || !dict.get('FFilter').isNull())) {
      throw new Refusal('loads its content from another file');
    }
    const subtype = nameOf(dict.get('Subtype'));
    if (LOADING_ANNOTATIONS.has(subtype)) throw new Refusal('has files or a player attached');
    if (subtype === 'PS') throw new Refusal('contains printer commands');
  });
}

/* ── Pictures and colour profiles ────────────────────────────────────────── */

/** A JPEG with only what draws it: no camera block, comment, preview or appended data. */
export function scrubJpeg(b: Buffer): Buffer {
  if (b[0] !== 0xff || b[1] !== 0xd8) throw new Refusal('holds a picture that cannot be read');
  const keep: Buffer[] = [b.subarray(0, 2)];
  let at = 2;
  while (at + 1 < b.length) {
    if (b[at] !== 0xff) throw new Refusal('holds a picture that cannot be read');
    const marker = b[at + 1] ?? 0;
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0xd9) {
      keep.push(b.subarray(at, at + 2));
      return Buffer.concat(keep);
    }
    const length = at + 4 <= b.length ? b.readUInt16BE(at + 2) : 0;
    if (length < 2 || at + 2 + length > b.length) break;
    let end = at + 2 + length;
    const body = b.subarray(at + 4, end);
    if (marker === 0xda) {
      // The compressed picture runs until the next marker that is neither stuffing nor a restart.
      while (end + 1 < b.length) {
        const next = b[end + 1] ?? 0;
        if (b[end] === 0xff && next !== 0 && next !== 0xff && (next < 0xd0 || next > 0xd7)) break;
        end++;
      }
      keep.push(b.subarray(at, end));
    } else if (marker === 0xe0) {
      if (body.toString('latin1', 0, 5) === 'JFIF\0' && body.length >= 14) {
        // Without the small preview that may follow: it can show what was cropped away.
        const head = Buffer.from(b.subarray(at, at + 18));
        head.writeUInt16BE(16, 2);
        head.fill(0, 16, 18);
        keep.push(head);
      }
    } else if (marker === 0xee) {
      if (body.toString('latin1', 0, 5) === 'Adobe') keep.push(b.subarray(at, end));
    } else if (!((marker >= 0xe1 && marker <= 0xef) || marker === 0xfe)) {
      keep.push(b.subarray(at, end));
    }
    at = end;
  }
  throw new Refusal('holds a picture that cannot be read');
}

const filtersOf = (dict: Obj): string[] => {
  const f = dict.get('Filter');
  if (f.isName()) return [f.asName()];
  const out: string[] = [];
  if (f.isArray()) f.forEach((v) => out.push(nameOf(v)));
  return out;
};

const PLAIN_FILTERS = new Set(['FlateDecode', 'LZWDecode', 'ASCII85Decode', 'ASCIIHexDecode', 'RunLengthDecode', 'CCITTFaxDecode', 'DCTDecode', 'Fl', 'LZW', 'A85', 'AHx', 'RL', 'CCF', 'DCT']);

/** The JPEG a picture object holds, unpacked from any wrapping, or null for another kind. */
function jpegOf(dict: Obj): Buffer | null {
  const filters = filtersOf(dict);
  if (filters.some((f) => !PLAIN_FILTERS.has(f))) throw new Refusal('holds a picture of a kind that cannot be cleaned');
  const last = filters.at(-1);
  if (last !== 'DCTDecode' && last !== 'DCT') {
    if (filters.some((f) => f === 'DCTDecode' || f === 'DCT')) throw new Refusal('holds a picture that cannot be read');
    return null;
  }
  let data: Buffer = Buffer.from(dict.readRawStream().asUint8Array());
  for (const f of filters.slice(0, -1)) {
    if (f !== 'FlateDecode' && f !== 'Fl') throw new Refusal('holds a picture of a kind that cannot be cleaned');
    data = inflateSync(data, { maxOutputLength: 200 * 1024 * 1024 });
  }
  return data;
}

/** A colour profile without the date, maker and serial of its header. Colours stay. */
function scrubProfile(profile: Obj): void {
  const b = Buffer.from(profile.readStream().asUint8Array());
  if (b.length < 128) return;
  b.fill(0, 24, 36);
  b.fill(0, 48, 56);
  b.fill(0, 80, 100);
  profile.delete('Filter');
  profile.delete('DecodeParms');
  profile.writeStream(b);
}

const COMPACT_FONTS = new Set(['Type1C', 'CIDFontType0C', 'OpenType']);

/**
 * A JPEG written INTO the drawing commands would keep its camera block, and there is no
 * object to clean. Rare; refused.
 */
function refuseInlineJpeg(doc: mupdf.PDFDocument): void {
  for (let n = 1; n < doc.countObjects(); n++) {
    const o = doc.newIndirect(n);
    if (!o.isStream() || nameOf(o.get('Subtype')) === 'Image') continue;
    // Fonts and colour profiles are data, not drawing commands.
    if (!o.get('Length1').isNull() || !o.get('N').isNull() || COMPACT_FONTS.has(nameOf(o.get('Subtype')))) continue;
    if (Buffer.from(o.readStream().asUint8Array()).includes(Buffer.from([0xff, 0xd8, 0xff]))) {
      throw new Refusal('holds a picture inside its drawing commands');
    }
  }
}

/* ── The whole document ──────────────────────────────────────────────────── */

function open(source: Uint8Array): mupdf.PDFDocument {
  let doc: mupdf.PDFDocument;
  try {
    doc = new mupdf.PDFDocument(source);
    if (doc.needsPassword() || !doc.getTrailer().get('Encrypt').isNull()) throw new Refusal('is locked with a password');
    if (doc.wasRepaired()) throw new Refusal('is damaged');
    const pages = doc.countPages();
    if (pages < 1) throw new Refusal('is damaged');
    if (pages > MAX_PAGES) throw new Refusal(`has more than ${String(MAX_PAGES)} pages`);
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal('is damaged');
  }
  return doc;
}

/** How far a channel of a pixel may move: baking a highlight rounds its blend by a level or two. */
const SAME_WITHIN = 4;

export interface PageSight {
  size: string;
  /** Packed, because three hundred pages unpacked are half a gigabyte. */
  pixels: Buffer;
  words: string;
}

/** What a reader gets from each page: what it looks like and its words. */
export function pagesOf(doc: mupdf.PDFDocument): PageSight[] {
  const out: PageSight[] = [];
  for (let i = 0; i < doc.countPages(); i++) {
    const page = doc.loadPage(i);
    const [x0, y0, x1, y1] = page.getBounds();
    if ((x1 - x0) * (y1 - y0) > MAX_PAGE_PIXELS) throw new Refusal('has a page too large to compare');
    const pixels = page.toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false, true);
    out.push({
      size: `${String(pixels.getWidth())}x${String(pixels.getHeight())}`,
      pixels: deflateSync(pixels.getPixels(), { level: 1 }),
      words: page.toStructuredText('preserve-whitespace').asText(),
    });
    pixels.destroy();
    page.destroy();
  }
  return out;
}

export function looksTheSame(a: PageSight, b: PageSight): boolean {
  if (a.size !== b.size) return false;
  const x = inflateSync(a.pixels);
  const y = inflateSync(b.pixels);
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) {
    if (Math.abs((x[i] as number) - (y[i] as number)) > SAME_WITHIN) return false;
  }
  return true;
}

/** A clean copy of a PDF. Throws {@link Refusal} when there is none to be had. */
export function scrubPdf(source: Uint8Array): Uint8Array {
  if (Buffer.from(source.subarray(0, 5)).toString('latin1') !== '%PDF-') throw new Refusal('is damaged');
  const doc = open(source);
  const catalog = doc.getTrailer().get('Root');
  // Dropped before anything is judged: the accessibility tree is not published, and it uses
  // the key `A` for something that is no action.
  catalog.delete('StructTreeRoot');
  catalog.delete('MarkInfo');
  refuseWhatRuns(catalog);
  const before = pagesOf(doc);

  doc.bake(true, true);
  // The words as they stand once comments and fields are part of the page.
  const words = pagesOf(doc).map((p) => p.words);
  // What the pages said before has to be among them: baking adds, and takes nothing away.
  before.forEach((page, i) => {
    for (const line of page.words.split('\n')) {
      if (!words[i]?.includes(line)) throw new Refusal('would not read the same without its hidden data');
    }
  });

  const profiles: Obj[] = [];
  const pictures: Obj[] = [];
  walk(catalog, (dict, where) => {
    const drop: string[] = [];
    dict.forEach((v, key) => {
      const k = String(key);
      if (!allowedIn(where, k)) drop.push(k);
      if (v.isArray() && v.length === 2 && nameOf(v.get(0)) === 'ICCBased') profiles.push(v.get(1));
    });
    for (const k of drop) dict.delete(k);
    if (nameOf(dict.get('Subtype')) === 'Image' && dict.isStream()) pictures.push(dict);
  });
  for (const p of profiles) if (p.isStream()) scrubProfile(p);
  for (const p of pictures) {
    const jpeg = jpegOf(p);
    if (!jpeg) continue;
    const parms = p.get('DecodeParms');
    const transform = parms.isArray() ? parms.get(parms.length - 1) : parms;
    const kept = transform.isDictionary() ? transform.get('ColorTransform') : null;
    const value = kept && !kept.isNull() ? kept.asNumber() : null;
    p.writeRawStream(scrubJpeg(jpeg));
    p.put('Filter', doc.newName('DCTDecode'));
    p.delete('DecodeParms');
    if (value !== null) p.put('DecodeParms', { ColorTransform: value });
  }
  const trailer = doc.getTrailer();
  trailer.delete('Info');
  trailer.delete('ID');

  const out = Buffer.from(doc.saveToBuffer('garbage=deduplicate,clean=yes').asUint8Array());

  refuseInlineJpeg(open(out));
  const left = pdfTraces(out);
  if (left.length > 0) throw new Refusal(`still holds ${left.join(', ')} after cleaning`);
  const after = pagesOf(open(out));
  if (after.length !== before.length || after.some((p, i) => !looksTheSame(before[i] as PageSight, p))) {
    throw new Refusal('would not look the same without its hidden data');
  }
  if (after.some((p, i) => p.words !== words[i])) {
    throw new Refusal('would not read the same without its hidden data');
  }
  return out;
}

/** What is still in this PDF besides what draws its pages. Empty for a clean one. */
export function pdfTraces(source: Uint8Array): string[] {
  const found = new Set<string>();
  const bytes = Buffer.from(source);
  const doc = new mupdf.PDFDocument(source);
  if (doc.wasRepaired()) found.add('damage');
  if (bytes.toString('latin1').split('%%EOF').length !== 2) found.add('an earlier version');
  const trailer = doc.getTrailer();
  for (const key of ['Info', 'Encrypt', 'Prev']) if (!trailer.get(key).isNull()) found.add(`the trailer key ${key}`);
  const reached = new Set<number>();
  const catalog = trailer.get('Root');
  if (catalog.isIndirect()) reached.add(catalog.asIndirect());
  walk(catalog, (dict, where) => {
    dict.forEach((v, key) => {
      const k = String(key);
      if (!allowedIn(where, k)) found.add(`the key ${/^\w{1,30}$/.test(k) ? k : 'with an odd name'}`);
      if (v.isIndirect()) reached.add(v.asIndirect());
    });
    if (dict.isStream() && nameOf(dict.get('Subtype')) === 'Image') {
      const jpeg = jpegOf(dict);
      if (jpeg && !scrubJpeg(jpeg).equals(jpeg)) found.add('a camera block inside a picture');
    }
  });
  // Objects nothing points at are where deleted things stay. Arrays point too.
  const inArrays = (o: Obj, depth: number): void => {
    if (o.isIndirect()) reached.add(o.asIndirect());
    else if (depth < 8 && o.isArray()) o.forEach((v) => inArrays(v, depth + 1));
  };
  for (let n = 1; n < doc.countObjects(); n++) {
    const o = doc.newIndirect(n);
    if (o.isArray()) o.forEach((v) => inArrays(v, 0));
    else if (o.isDictionary()) o.forEach((v) => inArrays(v, 0));
  }
  for (let n = 1; n < doc.countObjects(); n++) {
    const o = doc.newIndirect(n).resolve();
    if (!o.isNull() && !reached.has(n)) found.add('an object nothing uses');
  }
  return [...found];
}
