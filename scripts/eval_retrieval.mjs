// Measures retrieval and the confidence score on labelled questions, straight against the database.
// npx tsx --env-file=.env.local scripts/eval_retrieval.mjs
import { pipeline } from "@huggingface/transformers";
import pg from "pg";
import { retrieve } from "../lib/retrieve.ts";
import { KEYWORD_SCORE, RELATED, sentencesOf, STRONG } from "../lib/evidence.ts";
import { answerable, heldOutAnswerable, heldOutUnanswerable, unanswerable } from "./eval_questions.mjs";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
const embed = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", { dtype: "q8" });
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i += 1) s += a[i] * b[i]; return s; };

async function run(q) {
  const { data: vector } = await embed(q, { pooling: "mean", normalize: true });
  const started = Date.now();
  const { selected } = await retrieve(pool, vector, q);
  const ms = Date.now() - started;
  const { rows } = await pool.query("SELECT id, text FROM passages WHERE id = ANY($1)", [selected.map((s) => s.id)]);
  const textOf = new Map(rows.map((row) => [row.id, row.text]));
  // One batch per passage, as lib/semantic-search.ts does: padding nudges the scores slightly.
  const passages = [];
  for (const s of selected) {
    const sentences = sentencesOf((textOf.get(s.id) ?? "").slice(0, 1600));
    const { data } = sentences.length ? await embed(sentences, { pooling: "mean", normalize: true }) : { data: [] };
    let raw = 0;
    sentences.forEach((_, i) => { raw = Math.max(raw, dot(vector, data.subarray(i * vector.length, (i + 1) * vector.length))); });
    passages.push({ raw, share: s.keywordShare, bookId: s.bookId });
  }
  return { q, ms, passages };
}

const report = async (name, yesList, noList) => {
  const ans = [];
  for (const [q, gold] of yesList) ans.push({ ...(await run(q)), gold });
  const non = [];
  for (const q of noList) non.push(await run(q));
  const best = (r) => Math.max(0, ...r.passages.map((p) => p.raw + Math.min(1, p.share) * KEYWORD_SCORE));
  const Y = ans.map(best), N = non.map(best);
  let wins = 0;
  for (const a of Y) for (const b of N) wins += a > b ? 1 : a === b ? 0.5 : 0;
  const bands = (list) => [list.filter((v) => v >= STRONG).length, list.filter((v) => v >= RELATED && v < STRONG).length, list.filter((v) => v < RELATED).length].join("/");
  const withBook = ans.filter((r) => r.gold);
  const rank = (r) => r.passages.findIndex((p) => p.bookId === r.gold) + 1;
  const times = [...ans, ...non].map((r) => r.ms).sort((a, b) => a - b);
  console.log(`\n${name}`);
  console.log(`  Right book in the seven: ${withBook.filter((r) => rank(r) > 0).length}/${withBook.length}, first: ${withBook.filter((r) => rank(r) === 1).length}, MRR ${(withBook.reduce((s, r) => s + (rank(r) ? 1 / rank(r) : 0), 0) / withBook.length).toFixed(3)}`);
  console.log(`  Missed: ${withBook.filter((r) => !rank(r)).map((r) => r.q).join(" | ")}`);
  console.log(`  Separation ${(wins / (Y.length * N.length)).toFixed(3)}. Bands (80+/60-79/hidden): answerable ${bands(Y)}, not ${bands(N)}`);
  console.log(`  Answerable but hidden: ${ans.filter((r) => best(r) < RELATED).map((r) => r.q).join(" | ")}`);
  console.log(`  Not answerable, scored 60+: ${non.filter((r) => best(r) >= RELATED).map((r) => `${best(r).toFixed(2)} ${r.q}`).join(" | ")}`);
  console.log(`  Retrieval ms: median ${times[times.length >> 1]}, p95 ${times[Math.floor(times.length * 0.95)]}`);
};
await report("Tuning set", answerable, unanswerable);
await report("Held out, written after the settings were fixed", heldOutAnswerable, heldOutUnanswerable);
await pool.end();
