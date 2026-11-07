// Stage 1 of the full index: every page of every PDF, split by paragraph, without references.
// node scripts/extract_full_corpus.mjs <dump dir> <out.jsonl> [book ids to test, comma separated]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { getDocumentProxy } from "unpdf";
import { citationDensity, readingMatter } from "./clean_corpus.mjs";

const [dump, out, only] = process.argv.slice(2);
const TARGET_WORDS = 130;
const MAX_WORDS = 220;
const MIN_WORDS = 40;
const REFERENCES = /^(?:\d+\.?\s*)?(references?|bibliography|suggested (?:further )?readings?|further readings?|selected readings?|literature cited)\b[\s:.]*$/i;

const words = (text) => text.split(/\s+/).filter(Boolean).length;
const median = (values) => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;
const shape = (text) => text.toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").trim();

async function linesOf(page) {
  const { items } = await page.getTextContent();
  const lines = [];
  let line = null;
  for (const item of items) {
    if (!item.str) continue;
    const y = item.transform[5], x = item.transform[4];
    if (!line || Math.abs(y - line.y) > 2.5) {
      line = { text: "", y, x, right: x };
      lines.push(line);
    }
    line.text += item.str;
    line.right = Math.max(line.right, x + (item.width ?? 0));
  }
  for (const entry of lines) entry.text = entry.text.replace(/\s+/g, " ").trim();
  return lines.filter((entry) => entry.text);
}

/** Lines that repeat at the top or bottom of many pages are running headers and footers. */
function repeatedEdges(pages) {
  const seen = new Map();
  for (const lines of pages) {
    for (const entry of [...lines.slice(0, 2), ...lines.slice(-2)]) {
      const key = shape(entry.text);
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  }
  const bar = Math.max(3, pages.length * 0.25);
  return new Set([...seen].filter(([, count]) => count >= bar).map(([key]) => key));
}

function paragraphsOf(lines, repeats, page, state, into) {
  const kept = lines.filter((entry) => !/^[\divxlc]{1,5}\.?$/i.test(entry.text) && !repeats.has(shape(entry.text)));
  const gaps = kept.slice(1).map((entry, i) => kept[i].y - entry.y).filter((gap) => gap > 0);
  const lineGap = median(gaps) || 14;
  const width = Math.max(0, ...kept.map((entry) => entry.right));
  let current = "";
  const flush = () => {
    const text = current.replace(/(\p{L})-\s+(\p{Ll})/gu, "$1$2").replace(/\s+/g, " ").trim();
    current = "";
    if (!text) return;
    if (state.inReferences) {
      // A reference list ends when ordinary prose comes back.
      if (words(text) >= 30 && citationDensity(text) < 4) state.inReferences = false;
      else return;
    }
    into.push({ page, text });
  };
  kept.forEach((entry, i) => {
    if (REFERENCES.test(entry.text)) {
      flush();
      state.inReferences = true;
      return;
    }
    const previous = kept[i - 1];
    const gap = previous ? previous.y - entry.y : 0;
    // New column or a wide gap, or the last line stopped short after a full stop.
    const breaks = previous && (gap <= 0 || gap > lineGap * 1.5 || (/[.:?!]$/.test(previous.text) && previous.right < width * 0.75));
    if (breaks) flush();
    current += `${current ? " " : ""}${entry.text}`;
  });
  flush();
}

function chunksOf(paragraphs) {
  const chunks = [];
  let text = "", page = 0;
  const push = () => {
    const kept = readingMatter(text);
    if (kept && words(kept) >= MIN_WORDS) chunks.push({ page, text: kept });
    text = "";
  };
  for (const paragraph of paragraphs) {
    const pieces = words(paragraph.text) > MAX_WORDS ? paragraph.text.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) ?? [paragraph.text] : [paragraph.text];
    for (const piece of pieces) {
      if (!text) page = paragraph.page;
      if (text && words(text) + words(piece) > MAX_WORDS) push();
      if (!text) page = paragraph.page;
      text += `${text ? " " : ""}${piece.trim()}`;
      // A very long "sentence" (a table, usually) is still cut at the limit.
      if (words(text) >= TARGET_WORDS && /[.!?]["')\]]?$/.test(text)) push();
    }
  }
  if (text) {
    if (chunks.length && words(text) < MIN_WORDS && words(chunks.at(-1).text) + words(text) <= MAX_WORDS * 1.2) chunks.at(-1).text += ` ${text}`;
    else push();
  }
  return chunks;
}

// The catalogue names each record's main PDF, so page numbers line up with the links shown to readers.
const catalog = JSON.parse(fs.readFileSync("public/data/catalog.json", "utf8")).books;
const byBook = new Map();
for (const book of catalog) {
  const folder = path.join(dump, "files", `123456789_${book.id}`);
  if (!fs.existsSync(folder)) continue;
  const names = fs.readdirSync(folder).sort();
  const pdfs = names.filter((name) => /\.pdf$/i.test(name));
  const named = path.basename(book.fileUrl ?? "").replace(/%/g, "_");
  // Records with no PDF can still be read if they're Word or web documents. Slides can't, without more tools.
  const pick = pdfs.includes(named) ? named : pdfs[0] ?? names.find((name) => /\.(docx?|html?)$/i.test(name));
  if (pick) byBook.set(book.id, path.join(folder, pick));
}
const wanted = only ? only.split(",") : [...byBook.keys()];
const stream = fs.createWriteStream(out);
const report = { books: 0, pages: 0, chunks: 0, noText: [], failed: [] };
for (const id of wanted) {
  const file = byBook.get(id);
  if (!file) continue;
  try {
    if (!/\.pdf$/i.test(file)) {
      const text = execFileSync("textutil", ["-convert", "txt", "-stdout", file], { encoding: "utf8", maxBuffer: 1 << 28 });
      const state = { inReferences: false };
      const paragraphs = [];
      paragraphsOf(text.split(/\n+/).map((line, i) => ({ text: line.replace(/\s+/g, " ").trim(), y: -i * 40, x: 0, right: 0 })).filter((line) => line.text), new Set(), 1, state, paragraphs);
      const chunks = chunksOf(paragraphs);
      chunks.forEach((chunk, i) => stream.write(`${JSON.stringify({ id: `${id}-p1-c${i + 1}`, bookId: id, page: 1, text: chunk.text })}\n`));
      report.books += 1;
      report.chunks += chunks.length;
      if (!chunks.length) report.noText.push(id);
      continue;
    }
    const pdf = await getDocumentProxy(new Uint8Array(fs.readFileSync(file)), { verbosity: 0 });
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n += 1) {
      const page = await pdf.getPage(n);
      pages.push(await linesOf(page));
      page.cleanup();
    }
    await pdf.destroy();
    const repeats = repeatedEdges(pages);
    const state = { inReferences: false };
    const paragraphs = [];
    pages.forEach((lines, index) => paragraphsOf(lines, repeats, index + 1, state, paragraphs));
    const chunks = chunksOf(paragraphs);
    if (!chunks.length) report.noText.push(id);
    const perPage = new Map();
    for (const chunk of chunks) {
      const c = (perPage.get(chunk.page) ?? 0) + 1;
      perPage.set(chunk.page, c);
      stream.write(`${JSON.stringify({ id: `${id}-p${chunk.page}-c${c}`, bookId: id, page: chunk.page, text: chunk.text })}\n`);
    }
    report.books += 1;
    report.pages += pages.length;
    report.chunks += chunks.length;
    if (report.books % 25 === 0) console.log(`${report.books}/${wanted.length} books, ${report.pages} pages, ${report.chunks} chunks`);
  } catch (error) {
    report.failed.push(`${id}: ${String(error.message).slice(0, 80)}`);
  }
}
stream.end();
console.log(JSON.stringify(report));
