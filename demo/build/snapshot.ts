/**
 * Reads a seeded database out as what the demo carries: its shape as statements, and its rows.
 *
 * A copy of the database's own files would hold every text that ever stood in it, also those that
 * were replaced since. Statements and rows hold what is there now and nothing else.
 */

import type { Snapshot, Table } from '../engine/database.js';

export interface Asked {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
}

const one = async (db: Asked, sql: string): Promise<string[]> => (await db.query(sql)).rows.map((r) => (r as { x: string }).x);

/** The statements that build the shape: in an order that works, views and functions last. */
export async function schemaOf(db: Asked): Promise<string[]> {
  const NS = `(SELECT oid FROM pg_namespace WHERE nspname = 'public')`;
  // Nothing of an extension: `CREATE EXTENSION` brings that.
  const OWN = (id: string, cls: string): string => `NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = '${cls}'::regclass AND d.objid = ${id} AND d.deptype = 'e')`;
  return [
    ...(await one(db, `SELECT format('CREATE EXTENSION IF NOT EXISTS %I', extname) AS x FROM pg_extension WHERE extname <> 'plpgsql' ORDER BY 1`)),
    ...(await one(db, `SELECT format('CREATE TYPE %I AS ENUM (%s)', t.typname, string_agg(quote_literal(e.enumlabel), ', ' ORDER BY e.enumsortorder)) AS x
      FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid WHERE t.typnamespace = ${NS} GROUP BY t.typname ORDER BY 1`)),
    // Sequences that no identity column owns.
    ...(await one(db, `SELECT format('CREATE SEQUENCE %I AS %s', c.relname, format_type(s.seqtypid, NULL)) AS x FROM pg_class c JOIN pg_sequence s ON s.seqrelid = c.oid
      WHERE c.relnamespace = ${NS} AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'i') ORDER BY 1`)),
    ...(await one(db, `SELECT pg_get_functiondef(p.oid) AS x FROM pg_proc p WHERE p.pronamespace = ${NS} AND p.prokind = 'f' AND ${OWN('p.oid', 'pg_proc')} ORDER BY p.proname, p.oid`)),
    ...(await one(db, `SELECT format('CREATE TABLE %I (%s)', c.relname, string_agg(format('%I %s%s%s%s', a.attname, format_type(a.atttypid, a.atttypmod),
        CASE WHEN co.collname IS NOT NULL AND co.collname <> 'default' THEN format(' COLLATE %I', co.collname) ELSE '' END,
        CASE WHEN a.attidentity <> '' THEN format(' GENERATED %s AS IDENTITY', CASE a.attidentity WHEN 'a' THEN 'ALWAYS' ELSE 'BY DEFAULT' END)
             WHEN a.attgenerated = 's' THEN format(' GENERATED ALWAYS AS (%s) STORED', pg_get_expr(ad.adbin, ad.adrelid))
             WHEN ad.adbin IS NOT NULL THEN format(' DEFAULT %s', pg_get_expr(ad.adbin, ad.adrelid)) ELSE '' END,
        CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END), ', ' ORDER BY a.attnum)) AS x
      FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      LEFT JOIN pg_attrdef ad ON ad.adrelid = c.oid AND ad.adnum = a.attnum LEFT JOIN pg_collation co ON co.oid = a.attcollation AND a.attcollation <> 0
      WHERE c.relkind = 'r' AND c.relnamespace = ${NS} GROUP BY c.relname ORDER BY c.relname`)),
    // Keys before what points at them.
    ...(await one(db, `SELECT format('ALTER TABLE %I ADD CONSTRAINT %I %s', c.relname, k.conname, pg_get_constraintdef(k.oid)) AS x
      FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid WHERE c.relnamespace = ${NS} AND c.relkind = 'r' AND k.contype IN ('p','u','c','f','x') ORDER BY position(k.contype::text in 'pucxf'), c.relname, k.conname`)),
    ...(await one(db, `SELECT pg_get_indexdef(i.indexrelid) AS x FROM pg_index i JOIN pg_class c ON c.oid = i.indrelid
      WHERE c.relnamespace = ${NS} AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = i.indexrelid AND k.contype IN ('p','u','x')) ORDER BY 1`)),
    ...(await viewsInOrder(db, NS)),
    ...(await one(db, `SELECT pg_get_triggerdef(t.oid) AS x FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relnamespace = ${NS} AND NOT t.tgisinternal ORDER BY 1`)),
  ];
}

async function viewsInOrder(db: Asked, ns: string): Promise<string[]> {
  const { rows } = await db.query(`SELECT c.oid::int AS id, format('CREATE VIEW %I AS %s', c.relname, pg_get_viewdef(c.oid)) AS x,
      ARRAY(SELECT DISTINCT d.refobjid::int FROM pg_rewrite r JOIN pg_depend d ON d.objid = r.oid JOIN pg_class o ON o.oid = d.refobjid AND o.relkind = 'v' WHERE r.ev_class = c.oid AND d.refobjid <> c.oid) AS needs
    FROM pg_class c WHERE c.relkind = 'v' AND c.relnamespace = ${ns} ORDER BY c.relname`);
  let left = rows as { id: number; x: string; needs: number[] }[];
  const out: string[] = [];
  while (left.length > 0) {
    const now = left.filter((v) => !v.needs.some((n) => left.some((o) => o.id === n)));
    if (now.length === 0) throw new Error('The views need each other in a circle.');
    out.push(...now.map((v) => v.x));
    left = left.filter((v) => !now.includes(v));
  }
  return out;
}

export async function snapshotOf(db: Asked, at: number): Promise<Snapshot> {
  const tables: Table[] = [];
  for (const name of await one(db, `SELECT c.relname AS x FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1`)) {
    const { rows: columns } = await db.query(`SELECT a.attname AS name, format_type(a.atttypid, NULL) AS type, a.attgenerated <> '' AS made, pg_get_serial_sequence(quote_ident($1), a.attname) AS seq
      FROM pg_attribute a WHERE a.attrelid = quote_ident($1)::regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`, [name]);
    const list = columns as { name: string; type: string; made: boolean; seq: string | null }[];
    const kept = list.filter((c) => !c.made).map((c) => `'${c.name}', t."${c.name}"`);
    // Built in pieces: one call takes at most a hundred arguments.
    const pieces: string[] = [];
    for (let i = 0; i < kept.length; i += 40) pieces.push(`jsonb_build_object(${kept.slice(i, i + 40).join(', ')})`);
    const { rows } = await db.query(`SELECT (${pieces.join(' || ')})::text AS x FROM "${name}" t ORDER BY t.ctid`);
    const sequences: Table['sequences'] = [];
    for (const c of list) {
      if (!c.seq) continue;
      const { rows: s } = await db.query(`SELECT last_value::text AS last, is_called AS called FROM ${c.seq}`);
      const v = s[0] as { last: string; called: boolean };
      sequences.push([c.seq, v.last, v.called]);
    }
    tables.push({
      name,
      rows: (rows as { x: string }[]).map((r) => JSON.parse(r.x) as Record<string, unknown>),
      moments: list.filter((c) => c.type === 'timestamp with time zone' && !c.made).map((c) => c.name),
      sequences,
    });
  }
  return { at, schema: await schemaOf(db), tables };
}
