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

Vector retrieval works without an API key. On first use, the browser loads and caches the quantized `all-MiniLM-L6-v2` embedding model from Hugging Face. It sends the question and its vector to the server, where the private signed-int8 corpus index is searched. The question text is used for a small lexical signal, and a source-diversity pass reranks the semantic results.

Back in the browser, each sentence of the returned passages is compared with the question, and each passage gets a score from its closest sentence plus the small keyword boost (`lib/evidence.ts`). Results show both parts:

- 80 and up: likely answers the question.
- 60 to 79: related, but doesn't really answer it. The app says it doesn't know for sure and shows these as leads.
- Below 60: hidden unless the reader opens them with the option under the results, and never used for an answer. If nothing reaches 60, the app says it doesn't know and no model is called.

The score is a raw similarity rescaled to tested cutoffs (0.68 becomes 80, 0.56 becomes 60). It measures closeness in meaning, not truth, and it isn't a probability.

To re-check the cutoffs against labelled questions (`scripts/eval_questions.mjs`), with the app running:

```bash
npx tsx scripts/eval_evidence.mjs 3000
```

For a short grounded synthesis, copy `.env.example` to `.env.local` and add a server-side Gemini API key:

```bash
GEMINI_API_KEY=your_key_here
GEMINI_MODEL=gemini-2.5-flash-lite
```

Gemini replies `NOT_FOUND` when the passages don't establish an answer, and the app then says it doesn't know. Without a key, the interface uses the strongest retrieved passage as its answer and remains fully usable.

## Rebuild the corpus

The indexing script reads the NSDL scraper dump without modifying it:

```bash
python3 -m pip install -r scripts/requirements.txt
python3 scripts/build_corpus.py
```

Set `NSDL_DUMP_DIR` if the scraper dump is not in the expected sibling directory. The public catalog is written to `public/data`, while the searchable passage index stays in `data/corpus.json` for server-side retrieval.

## Deploy

This is a standard Next.js application for Vercel. Add `GEMINI_API_KEY` as a sensitive production environment variable and set `GEMINI_MODEL` to `gemini-2.5-flash-lite`.
