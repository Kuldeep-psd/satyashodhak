// Removes what isn't reading matter from data/corpus.json: reference lists, contents pages and number
// tables. Passages that end in a reference list keep their real text. Run after build_corpus.py.
// node scripts/clean_corpus.mjs [--dry]
import assert from "node:assert/strict";
import fs from "node:fs";

const REFERENCE_HEADING = /\b(Suggested Readings?|Further Readings?|Selected Readings?|References|Bibliography|Literature Cited)\b:?/;
const MIN_WORDS = 48;

const count = (text, pattern) => (text.match(pattern) ?? []).length;
const words = (text) => text.split(/\s+/).filter(Boolean).length;

/** How many citation marks per 100 words: names with initials, years, publishers and page ranges. */
export function citationDensity(text) {
  const names = count(text, /\b[A-Z][\p{L}'-]+,?\s+(?:[A-Z]\.\s?){1,3}/gu);
  const years = count(text, /\(?\b(?:1[89]|20)\d{2}\)?[.:;,]/g);
  const sources = count(text, /\b(?:Press|Publishers?|Publishing|ISBN|Edn|Edition|pp\.|Vol\.|Proc\.|Elsevier|Springer|Wiley|et al)\b/g);
  return ((names + years + sources) / Math.max(1, words(text))) * 100;
}

/** Returns the text to keep, or null if nothing is worth keeping. */
export function readingMatter(text) {
  if (count(text, /(?:\.{3,}|(?:\. ){3,})\s*\d+/g) >= 3) return null; // contents page; glossaries have no page numbers
  if (count(text, /\d/g) / text.length > 0.28) return null; // table of figures
  const heading = text.match(REFERENCE_HEADING);
  if (heading && citationDensity(text.slice(heading.index)) > 8) {
    const before = text.slice(0, heading.index).trim();
    return words(before) >= MIN_WORDS ? before : null;
  }
  return citationDensity(text) > 14 ? null : text;
}

assert.equal(readingMatter("Suggested Readings 1. Abrol, I. P., Yadav, J. S. P., Massoud, F. I. 1998. Salt affected Soils. FAO Soils Bulletin 39, pp.131. 2. Biswas, T. D. and Mukherjee, S. K. 1989. Text Book of Soil Science, Tata McGrawHill Publishing Company Limited."), null);
assert.equal(readingMatter("atom . . . . . . . the basic unit of one of the chemical elements molecule . . . . . a group of atoms"), "atom . . . . . . . the basic unit of one of the chemical elements molecule . . . . . a group of atoms");
const prose = "Soil erosion occurs when the weathered soil particles are dislodged and carried away by wind or water, and it reduces the depth of the fertile top layer so that crops have less to draw on. ".repeat(2).trim();
assert.equal(readingMatter(prose), prose);
assert.equal(readingMatter(`${prose} References 1. Ghosh, P., Polymer Science. 2. Brydson, J. A., Plastics Materials. 2001.`), prose);

if (process.argv[1].endsWith("clean_corpus.mjs")) {
  const corpus = JSON.parse(fs.readFileSync("data/corpus.json", "utf8"));
  const kept = [], dropped = [], trimmed = [];
  for (const chunk of corpus.chunks) {
    const text = readingMatter(chunk.text);
    if (text === null) dropped.push(chunk);
    else {
      if (text !== chunk.text) trimmed.push({ id: chunk.id, cut: chunk.text.slice(text.length).slice(0, 110) });
      kept.push({ ...chunk, text });
    }
  }
  console.log(`kept ${kept.length}, dropped ${dropped.length}, trimmed ${trimmed.length}`);
  if (process.argv.includes("--dry")) {
    let seed = 11;
    const pick = (list) => list[(seed = (seed * 1664525 + 1013904223) >>> 0) % list.length];
    for (let i = 0; i < 26; i += 1) { const c = pick(dropped); console.log("DROP", c.id, "|", c.text.slice(0, 120)); }
    for (let i = 0; i < 6; i += 1) { const c = pick(trimmed); console.log("TRIM", c.id, "|", c.cut); }
    process.exit(0);
  }
  corpus.chunks = kept;
  corpus.stats.chunks = kept.length;
  corpus.stats.indexedBooks = new Set(kept.map((chunk) => chunk.bookId)).size;
  fs.writeFileSync("data/corpus.json", JSON.stringify(corpus));
  const catalog = JSON.parse(fs.readFileSync("public/data/catalog.json", "utf8"));
  catalog.stats = corpus.stats;
  fs.writeFileSync("public/data/catalog.json", JSON.stringify(catalog));
  const sections = JSON.parse(fs.readFileSync("lib/sections.json", "utf8"));
  const present = new Set(kept.map((chunk) => chunk.collection.replace(/\s+/g, " ").trim()));
  fs.writeFileSync("lib/sections.json", `${JSON.stringify({ passages: kept.length, books: corpus.stats.indexedBooks, sections: sections.sections.filter((s) => present.has(s)) })}\n`);
}
