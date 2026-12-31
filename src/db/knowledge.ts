/**
 * `cinderella_kb_*` - the knowledge base store (CCB-S5-022, D-176, migration 052).
 *
 * The reading models are `src/knowledge/chunk.ts` and `src/knowledge/retrieval.ts`; this is
 * the SQL. The one thing worth reading here is {@link searchChunks}, which is both halves of
 * hybrid retrieval in one statement.
 */

import type { Queryable } from './pool.js';
import { toVectorLiteral } from '../knowledge/embed.js';
import type { Candidate } from '../knowledge/retrieval.js';

export type DocumentState = 'pending' | 'ingesting' | 'ready' | 'failed';

export interface KbDocument {
  id: number;
  title: string;
  sourceName: string;
  contentType: string;
  byteSize: number;
  checksum: string;
  state: DocumentState;
  chunkCount: number;
  ingestError: string | null;
  ingestedAt: string | null;
  createdAt: string;
  /** Multiplies the fused retrieval score. Order only, never membership (CCB-S5-023). */
  weight: number;
  /** The ingest settings the stored chunks were cut under. NULL predates the column. */
  ingestSignature: string | null;
  /** Never given to a model run by somebody else (CCB-S6-066). */
  localOnly: boolean;
}

/**
 * TIMESTAMPTZ comes back as a `Date` from both node-postgres and PGlite, never as a string.
 * Typing it as a string compiled fine and threw `d.ingestedAt.slice is not a function` the
 * first time the console rendered a row, which is the D-162 lesson in its smallest form: the
 * type said one thing, the driver did another, and only pressing the page found it.
 */
function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  // Narrowed rather than String()d: the column is a timestamp, so anything that is neither a
  // Date nor a string is a driver surprise worth seeing as null rather than as [object Object].
  return typeof value === 'string' ? value : null;
}

interface DocRow {
  id: string;
  title: string;
  source_name: string;
  content_type: string;
  byte_size: number;
  checksum: string;
  state: DocumentState;
  chunk_count: number;
  ingest_error: string | null;
  ingested_at: Date | string | null;
  created_at: Date | string;
  weight: number;
  ingest_signature: string | null;
  local_only: boolean;
}

const toDoc = (r: DocRow): KbDocument => ({
  id: Number(r.id),
  title: r.title,
  sourceName: r.source_name,
  contentType: r.content_type,
  byteSize: Number(r.byte_size),
  checksum: r.checksum,
  state: r.state,
  chunkCount: Number(r.chunk_count),
  ingestError: r.ingest_error,
  ingestedAt: iso(r.ingested_at),
  createdAt: iso(r.created_at) ?? '',
  weight: Number(r.weight),
  localOnly: r.local_only,
  ingestSignature: r.ingest_signature,
});

const DOC_COLUMNS = `id, title, source_name, content_type, byte_size, checksum, state,
                     chunk_count, ingest_error, ingested_at, created_at, weight,
                     ingest_signature, local_only`;

/** Every document, newest first. The console's list. */
export async function listDocuments(db: Queryable): Promise<KbDocument[]> {
  const { rows } = await db.query<DocRow>(
    `SELECT ${DOC_COLUMNS} FROM cinderella_kb_documents ORDER BY created_at DESC, id DESC`,
  );
  return rows.map(toDoc);
}

export async function getDocument(db: Queryable, id: number): Promise<KbDocument | null> {
  const { rows } = await db.query<DocRow>(
    `SELECT ${DOC_COLUMNS} FROM cinderella_kb_documents WHERE id = $1`,
    [id],
  );
  const row = rows[0];
  return row ? toDoc(row) : null;
}

export async function getDocumentBody(db: Queryable, id: number): Promise<string | null> {
  const { rows } = await db.query<{ body: string }>(
    `SELECT body FROM cinderella_kb_documents WHERE id = $1`,
    [id],
  );
  return rows[0]?.body ?? null;
}

/**
 * Store a document, or recognise one already stored.
 *
 * Keyed on the CHECKSUM: re-uploading identical bytes returns the existing row untouched
 * rather than re-embedding it, because embedding a large document is minutes of GPU time and
 * an operator who drags the same file in twice has not asked for that.
 */
export async function upsertDocument(
  db: Queryable,
  doc: {
    title: string;
    sourceName: string;
    contentType: string;
    body: string;
    checksum: string;
  },
): Promise<{ id: number; alreadyStored: boolean }> {
  const existing = await db.query<{ id: string }>(
    `SELECT id FROM cinderella_kb_documents WHERE checksum = $1`,
    [doc.checksum],
  );
  const found = existing.rows[0];
  if (found) return { id: Number(found.id), alreadyStored: true };

  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO cinderella_kb_documents
       (title, source_name, content_type, body, byte_size, checksum, state)
     VALUES ($1, $2, $3, $4, $5, $6, 'pending')
     RETURNING id`,
    [
      doc.title,
      doc.sourceName,
      doc.contentType,
      doc.body,
      Buffer.byteLength(doc.body, 'utf8'),
      doc.checksum,
    ],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('Storing the document returned no id.');
  return { id: Number(id), alreadyStored: false };
}

export async function setDocumentState(
  db: Queryable,
  id: number,
  state: DocumentState,
  detail?: { chunkCount?: number; error?: string | null; ingestSignature?: string },
): Promise<void> {
  await db.query(
    `UPDATE cinderella_kb_documents
        SET state = $2,
            chunk_count = COALESCE($3, chunk_count),
            ingest_error = $4,
            ingested_at = CASE WHEN $2 = 'ready' THEN now() ELSE ingested_at END,
            -- Recorded ONLY on the transition to ready, and only from what the ingest
            -- actually used. Writing it on any other transition would claim that chunks
            -- match settings they were never cut under (CCB-S5-023).
            ingest_signature = CASE WHEN $2 = 'ready' THEN $5 ELSE ingest_signature END,
            updated_at = now()
      WHERE id = $1`,
    [id, state, detail?.chunkCount ?? null, detail?.error ?? null, detail?.ingestSignature ?? null],
  );
}

/** The operator's ordering thumb on one document (CCB-S5-023). */
export async function setDocumentWeight(
  db: Queryable,
  id: number,
  weight: number,
): Promise<void> {
  // Clamped here as well as by the CHECK, so the operator gets a stored value rather than a
  // constraint violation from a form that posted something odd.
  const bounded = Math.min(10, Math.max(0.01, Number.isFinite(weight) ? weight : 1));
  await db.query(
    `UPDATE cinderella_kb_documents SET weight = $2, updated_at = now() WHERE id = $1`,
    [id, bounded],
  );
}

/**
 * Remove a document entirely.
 *
 * The chunks go with it by cascade, which is what makes a removed document UNRETRIEVABLE
 * rather than merely hidden. A stale chunk outliving its document is the worst failure this
 * feature has, because it reads as knowledge.
 */
export async function deleteDocument(db: Queryable, id: number): Promise<boolean> {
  const { rowCount } = await db.query(`DELETE FROM cinderella_kb_documents WHERE id = $1`, [id]);
  return (rowCount ?? 0) > 0;
}

/* ── Which bot was given what ───────────────────────────────────────────────── */

export interface DocumentGrant {
  documentId: number;
  botProfileId: number;
  enabled: boolean;
}

export async function listGrants(db: Queryable): Promise<DocumentGrant[]> {
  const { rows } = await db.query<{ document_id: string; bot_profile_id: string; enabled: boolean }>(
    `SELECT document_id, bot_profile_id, enabled FROM cinderella_kb_document_bots`,
  );
  return rows.map((r) => ({
    documentId: Number(r.document_id),
    botProfileId: Number(r.bot_profile_id),
    enabled: r.enabled,
  }));
}

/** Give a document to a bot, or take it back. `null` removes the grant entirely. */
export async function setGrant(
  db: Queryable,
  documentId: number,
  botProfileId: number,
  enabled: boolean | null,
): Promise<void> {
  if (enabled === null) {
    await db.query(
      `DELETE FROM cinderella_kb_document_bots WHERE document_id = $1 AND bot_profile_id = $2`,
      [documentId, botProfileId],
    );
    return;
  }
  await db.query(
    `INSERT INTO cinderella_kb_document_bots (document_id, bot_profile_id, enabled)
     VALUES ($1, $2, $3)
     ON CONFLICT (document_id, bot_profile_id)
     DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()`,
    [documentId, botProfileId, enabled],
  );
}

/* ── The chunks ─────────────────────────────────────────────────────────────── */

/**
 * Replace a document's chunks with a new set, in one transaction.
 *
 * DELETE then INSERT rather than a merge, and that is the staleness rule in its load-bearing
 * form: after this returns, nothing produced by the previous chunking is retrievable. A
 * merge would leave chunks from an old chunk size sitting beside new ones, and a store where
 * half the chunks were made under different settings is a store nobody can reason about.
 */
export async function replaceChunks(
  db: Queryable,
  documentId: number,
  chunks: readonly { ord: number; body: string; contextPrefix: string; embedding: number[] }[],
): Promise<void> {
  // NO BEGIN/COMMIT HERE. This runs inside a transaction the CALLER opened on a handle that
  // is really one connection, because it used to open one itself through a plain `Queryable`
  // and that is not a transaction against `pg.Pool`: every statement checks out a different
  // connection, so the BEGIN stranded a connection mid-transaction, the DELETE auto-committed
  // on another, and a failed INSERT rolled back nothing. A re-ingest that failed half way
  // destroyed the previous chunk set permanently. See `KnowledgeService`'s `transaction` dep.
  await db.query(`DELETE FROM cinderella_kb_chunks WHERE document_id = $1`, [documentId]);
  for (const chunk of chunks) {
    await db.query(
      `INSERT INTO cinderella_kb_chunks (document_id, ord, body, context_prefix, embedding)
       VALUES ($1, $2, $3, $4, $5::vector)`,
      [documentId, chunk.ord, chunk.body, chunk.contextPrefix, toVectorLiteral(chunk.embedding)],
    );
  }
}

export async function countChunks(db: Queryable, documentId: number): Promise<number> {
  const { rows } = await db.query<{ n: string }>(
    `SELECT COUNT(*) AS n FROM cinderella_kb_chunks WHERE document_id = $1`,
    [documentId],
  );
  return Number(rows[0]?.n ?? 0);
}

/* ── Hybrid search ──────────────────────────────────────────────────────────── */

interface CandidateRow {
  chunk_id: string;
  document_id: string;
  title: string;
  ord: number;
  body: string;
  context_prefix: string;
  keyword_score: number | null;
  keyword_rank: number | null;
  vector_score: number | null;
  vector_rank: number | null;
  document_weight: number | null;
  local_only: boolean;
}

function toCandidate(r: CandidateRow): Candidate {
  return {
    chunkId: Number(r.chunk_id),
    documentId: Number(r.document_id),
    documentTitle: r.title,
    ord: Number(r.ord),
    body: r.body,
    contextPrefix: r.context_prefix,
    keywordScore: Number(r.keyword_score ?? 0),
    vectorScore: Number(r.vector_score ?? -1),
    keywordRank: r.keyword_rank === null ? null : Number(r.keyword_rank),
    vectorRank: r.vector_rank === null ? null : Number(r.vector_rank),
    // The operator's per-document thumb (CCB-S5-023). Neutral at 1; it multiplies the
    // FUSED score, so it reorders and can never lift a chunk over the relevance floor.
    documentWeight: Number(r.document_weight ?? 1),
    localOnly: r.local_only,
  };
}

/** Whether passages of this document may be given to a model run by somebody else (CCB-S6-066). */
export async function setDocumentLocalOnly(db: Queryable, id: number, localOnly: boolean): Promise<boolean> {
  const { rowCount } = await db.query('UPDATE cinderella_kb_documents SET local_only = $2, updated_at = now() WHERE id = $1', [id, localOnly]);
  return (rowCount ?? 0) > 0;
}

export async function setAllDocumentsLocalOnly(db: Queryable, localOnly: boolean): Promise<number> {
  const { rowCount } = await db.query('UPDATE cinderella_kb_documents SET local_only = $1, updated_at = now() WHERE local_only <> $1', [localOnly]);
  return rowCount ?? 0;
}

/**
 * The search without the small model: by words alone (CCB-S6-066).
 *
 * It stands in while that model does not answer. A passage counts when it holds most of what the
 * question names, and at least two words of it: one word in common is a coincidence.
 */
export async function searchChunksByWords(db: Queryable, botProfileId: number, query: string, limit: number): Promise<Candidate[]> {
  const { rows } = await db.query<CandidateRow>(
    `WITH q AS (SELECT ARRAY(SELECT w FROM unnest(tsvector_to_array(to_tsvector('english', $2))) w
                          -- The little words of a German question are no words of it either.
                          WHERE to_tsvector('german', w) <> '') AS words),
     hit AS (
       SELECT c.id, c.document_id, c.ord, c.body, c.context_prefix, d.title, d.weight, d.local_only,
              cardinality(q.words) AS asked,
              (SELECT count(*) FROM unnest(q.words) w WHERE w = ANY (tsvector_to_array(c.tsv))) AS held,
              ts_rank(c.tsv, to_tsquery('english', array_to_string(ARRAY(SELECT quote_literal(w) FROM unnest(q.words) w), ' | '))) AS score
         FROM q, cinderella_kb_chunks c
         JOIN cinderella_kb_documents d ON d.id = c.document_id AND d.state = 'ready'
         JOIN cinderella_kb_document_bots g ON g.document_id = d.id AND g.bot_profile_id = $1 AND g.enabled
        WHERE cardinality(q.words) >= 2
     )
     SELECT id AS chunk_id, document_id, title, ord, body, context_prefix, score AS keyword_score,
            row_number() OVER (ORDER BY held DESC, score DESC, id) AS keyword_rank,
            NULL::float AS vector_score, NULL::bigint AS vector_rank, weight AS document_weight, local_only
       FROM hit WHERE held >= 2 AND held >= 0.6 * asked
      ORDER BY held DESC, score DESC, id LIMIT $3`,
    [botProfileId, query, limit],
  );
  return rows.map(toCandidate);
}

/**
 * Both halves of hybrid retrieval, in one statement.
 *
 * ── WHAT THE SCOPE CTE IS FOR, AND WHY IT IS FIRST ───────────────────────────
 *
 * `scoped` is the only place the per-bot rule lives, and everything else selects from it. A
 * bot sees a chunk only when the document is `ready` AND granted to that bot AND the grant is
 * enabled. Filtering afterwards would mean the ranks were computed over documents the bot
 * cannot read, so a chunk it is allowed to see could be pushed out of the candidate list by
 * one it is not - a leak of ORDERING rather than of content, and still a leak.
 *
 * ── WHY EVERY CANDIDATE CARRIES A COSINE SCORE ───────────────────────────────
 *
 * The final SELECT computes the cosine similarity for every candidate, including the ones
 * only the keyword search found. The relevance floor is applied to that one calibrated
 * number (see `retrieval.ts`), so a chunk that arrived by keyword must be able to fail it.
 * Without this a keyword-only hit would bypass the floor entirely, which is exactly the
 * "confidently-delivered irrelevant chunk" the design exists to prevent.
 */
export async function searchChunks(
  db: Queryable,
  botProfileId: number,
  query: string,
  queryVector: readonly number[],
  candidatesPerSearch: number,
): Promise<Candidate[]> {
  const vec = toVectorLiteral(queryVector);
  const { rows } = await db.query<CandidateRow>(
    `WITH scoped AS (
       SELECT c.id, c.document_id, c.ord, c.body, c.context_prefix, c.embedding, c.tsv,
              d.title, d.weight, d.local_only
         FROM cinderella_kb_chunks c
         JOIN cinderella_kb_documents d
           ON d.id = c.document_id AND d.state = 'ready'
         JOIN cinderella_kb_document_bots g
           ON g.document_id = d.id AND g.bot_profile_id = $1 AND g.enabled
     ),
     kw AS (
       SELECT id,
              ts_rank(tsv, plainto_tsquery('english', $2)) AS score,
              ROW_NUMBER() OVER (
                ORDER BY ts_rank(tsv, plainto_tsquery('english', $2)) DESC, id
              ) AS rank
         FROM scoped
        WHERE plainto_tsquery('english', $2) <> '' AND tsv @@ plainto_tsquery('english', $2)
        ORDER BY score DESC, id
        LIMIT $4
     ),
     vec AS (
       SELECT id,
              1 - (embedding <=> $3::vector) AS score,
              ROW_NUMBER() OVER (ORDER BY embedding <=> $3::vector, id) AS rank
         FROM scoped
        WHERE embedding IS NOT NULL
        ORDER BY embedding <=> $3::vector, id
        LIMIT $4
     )
     SELECT s.id                                   AS chunk_id,
            s.document_id                          AS document_id,
            s.title                                AS title,
            s.ord                                  AS ord,
            s.body                                 AS body,
            s.context_prefix                       AS context_prefix,
            kw.score                               AS keyword_score,
            kw.rank                                AS keyword_rank,
            -- Computed for EVERY candidate, not only the ones the vector search returned.
            1 - (s.embedding <=> $3::vector)       AS vector_score,
            vec.rank                               AS vector_rank,
            s.weight                               AS document_weight,
            s.local_only                           AS local_only
       FROM scoped s
       LEFT JOIN kw  ON kw.id  = s.id
       LEFT JOIN vec ON vec.id = s.id
      WHERE kw.id IS NOT NULL OR vec.id IS NOT NULL`,
    [botProfileId, query, vec, candidatesPerSearch],
  );

  return rows.map(toCandidate);
}

/** How many documents this bot has been given, and how many chunks they hold. */
export async function botCorpusSize(
  db: Queryable,
  botProfileId: number,
): Promise<{ documents: number; chunks: number }> {
  const { rows } = await db.query<{ documents: string; chunks: string }>(
    `SELECT COUNT(DISTINCT d.id) AS documents, COUNT(c.id) AS chunks
       FROM cinderella_kb_documents d
       JOIN cinderella_kb_document_bots g
         ON g.document_id = d.id AND g.bot_profile_id = $1 AND g.enabled
       LEFT JOIN cinderella_kb_chunks c ON c.document_id = d.id
      WHERE d.state = 'ready'`,
    [botProfileId],
  );
  return { documents: Number(rows[0]?.documents ?? 0), chunks: Number(rows[0]?.chunks ?? 0) };
}
