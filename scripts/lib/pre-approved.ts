/**
 * For harnesses that test something OTHER than approval (CCB-S6-023): a consent they write
 * counts as approved, and no group asks for approval. The shipped defaults are the opposite,
 * which `verify:approval` proves.
 */
export async function preApproveConsents(exec: (sql: string) => Promise<unknown>): Promise<void> {
  await exec('ALTER TABLE consent ALTER COLUMN approved_at SET DEFAULT now()');
  await exec(
    `INSERT INTO group_publication_settings (group_id, needs_approval)
     SELECT g, FALSE FROM generate_series(0, 1000) g`,
  );
}
