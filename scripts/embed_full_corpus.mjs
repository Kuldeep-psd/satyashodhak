// Stage 2 of the full index: turns each passage into the same q8 MiniLM vector the browser produces.
// Safe to stop and re-run: finished passages are kept in <out>.vectors.
// node scripts/embed_full_corpus.mjs <passages.jsonl> <out corpus.json> [limit]
import fs from "node:fs";
import { pipeline } from "@huggingface/transformers";

const [input, out, limit] = process.argv.slice(2);
const BATCH = 32;
const catalog = JSON.parse(fs.readFileSync("public/data/catalog.json", "utf8"));
const books = new Map(catalog.books.map((book) => [book.id, book]));
const passages = fs.readFileSync(input, "utf8").trim().split("\n").map((line) => JSON.parse(line));
const checkpoint = `${out}.vectors`;
const done = fs.existsSync(checkpoint) ? fs.readFileSync(checkpoint, "utf8").split("\n").filter(Boolean) : [];
const total = limit ? Math.min(Number(limit), passages.length) : passages.length;

// The same shape build_corpus.py embedded, so scores stay comparable.
const embeddingInput = (passage) => {
  const book = books.get(passage.bookId);
  return `${[book.title, book.author, book.collection, book.keywords].filter(Boolean).join(". ")}. ${passage.text}`;
};

const embed = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", { dtype: "q8" });
const log = fs.createWriteStream(checkpoint, { flags: "a" });
const started = Date.now();
for (let start = done.length; start < total; start += BATCH) {
  const batch = passages.slice(start, Math.min(start + BATCH, total));
  const { data, dims } = await embed(batch.map(embeddingInput), { pooling: "mean", normalize: true });
  const size = dims[1];
  batch.forEach((_, i) => {
    const vector = Int8Array.from(data.subarray(i * size, (i + 1) * size), (v) => Math.max(-127, Math.min(127, Math.round(v * 127))));
    const encoded = Buffer.from(vector.buffer).toString("base64");
    log.write(`${encoded}\n`);
    done.push(encoded);
  });
  if ((start / BATCH) % 25 === 0) {
    const rate = (done.length - (start === 0 ? 0 : 0)) && (start + batch.length) / ((Date.now() - started) / 1000);
    console.log(`${start + batch.length}/${total}, ${rate.toFixed(1)} passages a second`);
  }
}
await new Promise((resolve) => log.end(resolve));

if (done.length >= passages.length) {
  const chunks = passages.map((passage, i) => {
    const book = books.get(passage.bookId);
    return { ...passage, title: book.title, author: book.author, collection: book.collection, keywords: book.keywords, officialUrl: book.officialUrl, fileUrl: book.fileUrl, availability: book.availability, vector: done[i] };
  });
  const stats = { ...catalog.stats, indexedBooks: new Set(chunks.map((chunk) => chunk.bookId)).size, chunks: chunks.length };
  const stream = fs.createWriteStream(out);
  stream.write(`{"stats":${JSON.stringify(stats)},"chunks":[`);
  chunks.forEach((chunk, i) => stream.write(`${i ? "," : ""}${JSON.stringify(chunk)}`));
  stream.write("]}");
  await new Promise((resolve) => stream.end(resolve));
  console.log(JSON.stringify(stats));
}
