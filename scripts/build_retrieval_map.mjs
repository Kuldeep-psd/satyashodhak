// Builds the data behind the 3D map: a UMAP projection of every passage, and real scores for three questions.
// Positions are only for display. Similarities and scores all come from the original 384-dimensional vectors.
// npx tsx --env-file=.env.local scripts/build_retrieval_map.mjs [path to also write the case study's copy]
import fs from "node:fs";
import { pipeline } from "@huggingface/transformers";
import pg from "pg";
import { UMAP } from "umap-js";
import { KEYWORD_SCORE, scoreOf, sentencesOf } from "../lib/evidence.ts";
import { retrieve, termsOf } from "../lib/retrieve.ts";

const QUESTIONS = ["How does soil erosion happen?", "How much does insulin cost in India?", "What is the capital of France?"];
const FIELD_MAX = 0.7;
const SUBJECTS = [
  ["Medicine and pharmacy", /pharma|immuno|medic|hospital|clinical/i],
  ["Farming", /agri|agrono|crop|horticul|soil|weed|vegetable|farm|floricul|harvest/i],
  ["Chemistry", /chemist|polymer|coating|rubber/i],
  ["Cells and genes", /cell|molecular|genetic|dna|enzym|biomolec|metabol|microb/i],
  ["Plants and animals", /diversity|zoolog|botany|entomolog|flowering|evolution|physiolog|reproduction|developmental/i],
  ["Earth and environment", /ecolog|ecosystem|environment|earth|energy|water/i],
  ["People and society", /anthrop|tribal|culture/i],
  ["Maths and computing", /statistic|stochastic|number theory|decision|finite element|information technology|web/i],
];

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL_UNPOOLED, max: 2 });
const embed = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", { dtype: "q8" });
const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i += 1) s += a[i] * b[i]; return s; };
const clean = (text) => text.replace(/\s+/g, " ").replace(/\s\.\s/g, ". ").trim();

// A fixed seed keeps the map the same between runs.
let seed = 20261108;
const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

const prepared = [];
for (const q of QUESTIONS) {
  const { data: vector } = await embed(q, { pooling: "mean", normalize: true });
  prepared.push({ q, vector: Array.from(vector), picks: (await retrieve(pool, vector, q)).selected });
}
const { rows } = await pool.query(
  "SELECT p.id, p.embedding::text AS embedding, b.collection FROM passages p JOIN books b ON b.id = p.book_id ORDER BY p.id",
);
const points = rows.map((row) => ({ id: row.id, collection: row.collection, vector: JSON.parse(row.embedding) }));
const indexOf = new Map(points.map((point, index) => [point.id, index]));
console.log(`projecting ${points.length} passages`);

const raw = new UMAP({ nComponents: 3, nNeighbors: 30, minDist: 0.45, random }).fit(points.map((point) => point.vector));
const centre = [0, 1, 2].map((axis) => [...raw.map((p) => p[axis])].sort((a, b) => a - b)[raw.length >> 1]);
const centred = raw.map((p) => p.map((v, axis) => v - centre[axis]));
const radii = centred.map((p) => Math.hypot(...p));
const reach = [...radii].sort((a, b) => a - b)[Math.floor(radii.length * 0.9)];
// A few outlying subjects would shrink everything else, so distance from the centre is eased inwards.
const map = centred.map((p, i) => { const eased = (Math.tanh((radii[i] / reach) * 1.1) * 1.2) / (radii[i] || 1); return p.map((v) => v * eased); });
const round = (v) => +v.toFixed(3);
const median = (values) => values.sort((a, b) => a - b)[values.length >> 1];
const subjects = SUBJECTS.map(([label, pattern]) => {
  const members = map.filter((_, i) => pattern.test(points[i].collection));
  return { label, at: [0, 1, 2].map((axis) => round(median(members.map((p) => p[axis])))) };
});

const passages = {};
const traces = [];
const fields = [];
for (const { q, vector, picks } of prepared) {
  const similarity = points.map((point) => dot(vector, point.vector));
  // A question isn't in the projection, so it's placed among the passages closest to it.
  const nearest = similarity.map((value, index) => ({ value, index })).sort((a, b) => b.value - a.value).slice(0, 5);
  const weightOf = (n) => Math.max(n.value, 0.01) ** 4;
  const total = nearest.reduce((sum, n) => sum + weightOf(n), 0);
  const at = [0, 1, 2].map((axis) => round(nearest.reduce((sum, n) => sum + map[n.index][axis] * weightOf(n), 0) / total));

  const { rows: details } = await pool.query(
    "SELECT p.id, p.page, p.text, b.title, b.author, b.official_url, b.keywords FROM passages p JOIN books b ON b.id = p.book_id WHERE p.id = ANY($1)",
    [picks.map((pick) => pick.id)],
  );
  const byId = new Map(details.map((row) => [row.id, row]));
  const results = [];
  for (const pick of picks) {
    const row = byId.get(pick.id);
    const sentences = sentencesOf(row.text.slice(0, 1600));
    const { data } = await embed(sentences, { pooling: "mean", normalize: true });
    let evidence = 0, sentence = "";
    sentences.forEach((candidate, i) => {
      const value = dot(vector, data.subarray(i * vector.length, (i + 1) * vector.length));
      if (value > evidence) { evidence = value; sentence = candidate; }
    });
    const score = scoreOf(evidence + pick.keywordShare * KEYWORD_SCORE);
    const haystack = `${row.title} ${row.keywords} ${row.text}`.toLowerCase();
    const title = clean(row.title);
    passages[pick.id] = { title: row.title, author: row.author, page: row.page, url: row.official_url.replace("nsdl.niscair.res.in", "nsdl.niscpr.res.in"), text: row.text };
    results.push({
      id: pick.id,
      index: indexOf.get(pick.id),
      score,
      keywordPoints: score - scoreOf(evidence),
      keywords: termsOf(q).filter((term) => new RegExp(`\\b${term}(s|es)?(?![-\\p{L}\\p{N}])`, "iu").test(haystack)),
      sentence,
      fullTitle: title,
      title: title.length > 30 ? `${title.slice(0, 29).trimEnd()}…` : title,
      page: row.page,
    });
  }
  results.sort((a, b) => b.score - a.score);
  fields.push(Buffer.from(similarity.map((s) => Math.round(Math.max(0, Math.min(1, s / FIELD_MAX)) * 255))).toString("base64"));
  traces.push({ q, at, results });
  console.log(q, results.map((r) => r.score).join(" "));
}
await pool.end();

const packed = Buffer.from(Int8Array.from(map.flat(), (v) => Math.round((Math.max(-1.25, Math.min(1.25, v)) / 1.25) * 127)).buffer).toString("base64");
// The dots are large, so they're kept apart from the scores and loaded only when the map opens.
const dots = JSON.stringify({ points: packed, subjects, fields });
fs.writeFileSync("app/info/retrieval-dots.json", dots);
fs.writeFileSync("app/info/retrieval-map.json", JSON.stringify({ traces }));
if (process.argv[2]) {
  const previous = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
  const quoted = JSON.parse(fs.readFileSync(process.argv[3], "utf8")).flatMap((answer) => [answer.lead, ...answer.groups.flatMap((group) => group.excerpts)].filter(Boolean).map((excerpt) => excerpt.id));
  // The answers mock quotes passages kept from the earlier index, which are still real text.
  for (const id of quoted) passages[id] ??= previous.passages[id];
  fs.writeFileSync(process.argv[2], JSON.stringify({ traces, passages }));
  fs.writeFileSync(process.argv[2].replace("-traces.json", "-dots.json"), dots);
}
