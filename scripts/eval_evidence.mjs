// Runs labelled questions through the real /api/search and the sentence check, and reports how often
// the app answers when it should and refuses when it should. Needs `npm run dev` on the port below.
// npx tsx scripts/eval_evidence.mjs [port]
import fs from "node:fs";
import { pipeline } from "@huggingface/transformers";
import assert from "node:assert/strict";
import { RELATED, scoreOf, sentencesOf, STRONG } from "../lib/evidence.ts";
import { holdoutNo, holdoutYes, no, yes } from "./eval_questions.mjs";

assert.deepEqual([RELATED, STRONG, 0, 1, 2, -1].map(scoreOf), [60, 80, 0, 100, 100, 0]);

const port = process.argv[2] ?? 3000;
const embed = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", { dtype: "q8" });
const vectorOf = async (text) => (await embed(text, { pooling: "mean", normalize: true })).data;
const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);

async function score(q) {
  const vector = await vectorOf(q);
  const response = await fetch(`http://localhost:${port}/api/search`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query: q, vector: Array.from(vector), limit: 7 }),
  });
  const { results } = await response.json();
  // One batch, as lib/semantic-search.ts does: padding nudges the scores slightly.
  const perPassage = results.map((result) => sentencesOf(result.text));
  const { data } = await embed(perPassage.flat(), { pooling: "mean", normalize: true });
  let cursor = 0;
  const passages = perPassage.map((sentences, index) => {
    let best = 0;
    for (const _ of sentences) {
      best = Math.max(best, dot(vector, data.subarray(cursor * vector.length, (cursor + 1) * vector.length)));
      cursor += 1;
    }
    return best + results[index].keywordBoost;
  });
  return { q, best: Math.max(...passages), passages };
}

function report(name, questions, shouldAnswer) {
  const answered = questions.filter((r) => r.best >= STRONG).length;
  const unsure = questions.filter((r) => r.best >= RELATED && r.best < STRONG).length;
  const unknown = questions.length - answered - unsure;
  console.log(`${name}: ${questions.length} questions, answered ${answered}, unsure ${unsure}, unknown ${unknown}`);
  const wrong = questions.filter((r) => (shouldAnswer ? r.best < RELATED : r.best >= STRONG));
  for (const r of wrong) console.log(`  wrong: ${r.best.toFixed(2)} ${r.q}`);
}

const run = async (list) => { const out = []; for (const q of list) out.push(await score(q)); return out; };
const sets = { yes: await run(yes.map(([q]) => q)), no: await run(no), holdoutYes: await run(holdoutYes), holdoutNo: await run(holdoutNo) };
report("Tuning, answerable", sets.yes, true);
report("Tuning, unanswerable", sets.no, false);
if (holdoutYes.length) report("Held out, answerable", sets.holdoutYes, true);
if (holdoutNo.length) report("Held out, unanswerable", sets.holdoutNo, false);
if (process.env.EVAL_OUT) fs.writeFileSync(process.env.EVAL_OUT, JSON.stringify(sets));
