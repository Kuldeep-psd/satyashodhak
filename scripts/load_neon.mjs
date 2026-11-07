// Loads a corpus file into Neon. Safe to re-run: rows that already exist are skipped.
// node --env-file=.env.local scripts/load_neon.mjs <corpus.json>
import fs from "node:fs";
import pg from "pg";

// Direct connection: schema changes and bulk loads shouldn't go through the pooler.
const client = new pg.Client({ connectionString: process.env.DATABASE_URL_UNPOOLED });
await client.connect();
await client.query(fs.readFileSync("db/schema.sql", "utf8"));

const { chunks } = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const clean = (text) => (text ?? "").replace(/\s+/g, " ").trim();

const books = new Map();
for (const chunk of chunks) {
  if (!books.has(chunk.bookId)) {
    books.set(chunk.bookId, [chunk.bookId, clean(chunk.title), clean(chunk.author), clean(chunk.collection), clean(chunk.keywords), chunk.officialUrl ?? "", chunk.fileUrl ?? "", chunk.availability ?? ""]);
  }
}
async function insert(table, columns, rows, cast = {}) {
  for (let start = 0; start < rows.length; start += 500) {
    const batch = rows.slice(start, start + 500);
    const values = batch.map((row, r) => `(${row.map((_, c) => `$${r * row.length + c + 1}${cast[c] ?? ""}`).join(",")})`).join(",");
    await client.query(`INSERT INTO ${table} (${columns}) VALUES ${values} ON CONFLICT (id) DO NOTHING`, batch.flat());
    if ((start / 500) % 10 === 0) console.log(`${table} ${start + batch.length}/${rows.length}`);
  }
}
await insert("books", "id, title, author, collection, keywords, official_url, file_url, availability", [...books.values()]);

const toVector = (encoded) => {
  const bytes = Buffer.from(encoded, "base64");
  return `[${Array.from(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), (value) => (value / 127).toFixed(4)).join(",")}]`;
};
await insert(
  "passages",
  "id, book_id, page, text, embedding",
  chunks.map((chunk) => [chunk.id, chunk.bookId, chunk.page, chunk.text.replace(/\u0000/g, ""), toVector(chunk.vector)]),
  { 4: "::halfvec" },
);

await client.query("SET maintenance_work_mem = '256MB'");
await client.query(fs.readFileSync("db/indexes.sql", "utf8"));
const { rows } = await client.query(`SELECT
  (SELECT count(*) FROM books) AS books,
  (SELECT count(*) FROM passages) AS passages,
  pg_size_pretty(pg_database_size(current_database())) AS size`);
console.log(JSON.stringify(rows[0]));
await client.end();
