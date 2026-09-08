# Satyashodhak

An ultra-minimal semantic search interface for the National Science Digital Library corpus. A question is embedded in the browser, matched server-side against page-level book passages, and returned with inspectable context and an official NSDL source link.

## Run locally

Use Node.js 22.13 or newer:

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

## Search and answers

Vector retrieval works without an API key. On first use, the browser loads and caches the quantized `all-MiniLM-L6-v2` embedding model from Hugging Face. It sends only the question vector to the server, where the private signed-int8 corpus index is searched. A small lexical signal and source-diversity pass only rerank the semantic results.

For a short grounded synthesis, copy `.env.example` to `.env.local` and add a server-side Gemini API key:

```bash
GEMINI_API_KEY=your_key_here
GEMINI_MODEL=gemini-2.5-flash-lite
```

Without a key, the interface uses the strongest retrieved passage as its answer and remains fully usable.

## Rebuild the corpus

The indexing script reads the NSDL scraper dump without modifying it:

```bash
python3 -m pip install -r scripts/requirements.txt
python3 scripts/build_corpus.py
```

Set `NSDL_DUMP_DIR` if the scraper dump is not in the expected sibling directory. The public catalog is written to `public/data`, while the searchable passage index stays in `data/corpus.json` for server-side retrieval.

## Deploy

This is a standard Next.js application for Vercel. Add `GEMINI_API_KEY` as a sensitive production environment variable and set `GEMINI_MODEL` to `gemini-2.5-flash-lite`.
