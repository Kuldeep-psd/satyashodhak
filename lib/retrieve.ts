import type { Pool } from "pg";

const STOP_WORDS = ["what", "when", "where", "which", "have", "from", "that", "this", "with"];

// How far each search looks, and how many candidates reach the variety step.
const BY_MEANING = 100;
const BY_KEYWORD = 50;
const FOR_VARIETY = 40;
// Tested from 0 to 0.09 on labelled questions (scripts/eval_retrieval.mjs). See the README for results.
export const KEYWORD_BOOST = 0.075;

export const termsOf = (query: string) =>
  [...new Set(query.toLocaleLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])].filter(
    (term) => !STOP_WORDS.includes(term),
  );

type Row = {
  id: string;
  book_id: string;
  collection: string;
  embedding: string;
  meaning: number;
  shared: number;
};

// Text stays in the database at this stage, since Neon's free plan counts data sent out.
const CANDIDATE_SQL = `
  WITH by_meaning AS (
    SELECT id FROM passages ORDER BY embedding <=> $1::halfvec LIMIT ${BY_MEANING}
  ), by_keyword AS (
    SELECT id FROM passages, websearch_to_tsquery('english', $3) query
    WHERE search @@ query
    ORDER BY ts_rank_cd(search, query, 1) DESC
    LIMIT ${BY_KEYWORD}
  )
  SELECT p.id, p.book_id, b.collection, p.embedding::text AS embedding,
    1 - (p.embedding <=> $1::halfvec) AS meaning,
    -- A whole word, so "blue" doesn't count as a match for "blue-green".
    (SELECT count(*) FROM unnest($2::text[]) AS term
      WHERE lower(b.title || ' ' || b.keywords || ' ' || p.text) ~ ('\\y' || term || '(s|es)?(?![-[:alnum:]])'))::int AS shared
  FROM (SELECT id FROM by_meaning UNION SELECT id FROM by_keyword) found
  JOIN passages p ON p.id = found.id
  JOIN books b ON b.id = p.book_id
`;

const dot = (left: Float32Array, right: Float32Array) => {
  let score = 0;
  for (let index = 0; index < left.length; index += 1) score += left[index] * right[index];
  return score;
};

export type Retrieved = { id: string; bookId: string; keywordShare: number };
export type RetrieveOptions = { limit?: number; efSearch?: number; keywordBoost?: number };

/** Combines the meaning and keyword rankings, then picks passages with some variety across books. */
export async function retrieve(pool: Pool, vector: ArrayLike<number>, query: string, options: RetrieveOptions = {}) {
  const { limit = 7, efSearch = 200, keywordBoost = KEYWORD_BOOST } = options;
  const terms = termsOf(query);
  const client = await pool.connect();
  let rows: Row[];
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL hnsw.ef_search = ${Math.floor(efSearch)}`);
    rows = (await client.query<Row>(CANDIDATE_SQL, [`[${Array.from(vector).join(",")}]`, terms, terms.join(" or ")])).rows;
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  const candidates = rows
    .map((row) => ({
      ...row,
      similarity: row.meaning + (terms.length ? Math.min(1, row.shared / terms.length) * keywordBoost : 0),
      vector: Float32Array.from(JSON.parse(row.embedding) as number[]),
    }))
    .sort((left, right) => right.similarity - left.similarity)
    .slice(0, FOR_VARIETY);

  const selected: typeof candidates = [];
  const fromBook = new Map<string, number>();
  while (selected.length < Math.min(limit, candidates.length)) {
    let winner: (typeof candidates)[number] | null = null;
    let winnerScore = Number.NEGATIVE_INFINITY;
    for (const candidate of candidates) {
      if (selected.includes(candidate)) continue;
      const duplicate = selected.length
        ? Math.max(...selected.map((existing) => dot(candidate.vector, existing.vector)))
        : 0;
      const score = candidate.similarity * 0.88 - duplicate * 0.12 - (fromBook.get(candidate.book_id) ?? 0) * 0.045;
      if (score > winnerScore) {
        winnerScore = score;
        winner = candidate;
      }
    }
    if (!winner) break;
    selected.push(winner);
    fromBook.set(winner.book_id, (fromBook.get(winner.book_id) ?? 0) + 1);
  }

  return {
    sections: [...new Set(rows.map((row) => row.collection))],
    selected: selected.map(
      (candidate): Retrieved => ({
        id: candidate.id,
        bookId: candidate.book_id,
        keywordShare: terms.length ? Math.min(1, candidate.shared / terms.length) : 0,
      }),
    ),
  };
}
