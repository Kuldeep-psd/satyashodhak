# Satyashodhak

**Ask a science question and read the exact page that answers it.** Every answer comes from 553 books and lessons in India's National Science Digital Library, with the author, the page and a link to the source.

### [Ask it something →](https://satyashodhak-nsdl.vercel.app)

![A question about soil erosion, with a short cited answer above the passages it came from](docs/answer.webp)

Satyashodhak means "truth seeker".

- **The authors' own words.** Passages are never rewritten. The short summary on top is optional, and cites the passages it used.
- **It can say "I don't know".** If nothing in the library is close enough, it tells you so and writes no summary.
- **Scores you can check.** Each passage shows how closely it matches your question. Weak matches are hidden unless you ask for them.
- **Finds meaning, not only words.** "Why do hills lose their soil?" can find a page about erosion.

## See how it searches

![Thousands of grey dots grouped by subject, with the ones closest to the question in blue](docs/map.webp)

Every dot is one of 43,219 passages. The [Info page](https://satyashodhak-nsdl.vercel.app/info) lets you watch a question land among them, and explains what the scores mean and what leaves your browser.

## How it works

1. **Ahead of time,** every page is split into passages of about 130 to 220 words. Each becomes a list of 384 numbers that stands for its meaning.
2. **In your browser,** a small model (23 MB, downloaded once) turns your question into the same kind of list.
3. **On the server,** Postgres finds the nearest passages by meaning and by keyword, then picks seven from a mix of books.
4. **Back in your browser,** each sentence in those seven is compared with your question to give the score. If nothing reaches 60 out of 100, it says it doesn't know.
5. **If you want a summary,** Gemini writes one from up to five of the passages. It is told to use nothing else, and to decline if they don't answer the question.

A score measures closeness in meaning. It isn't a probability, and it doesn't mean the text is true.

## How well it works

| On 20 answerable and 20 unanswerable questions kept aside for testing | |
| --- | --- |
| The right book is among the seven passages | 20 of 20 |
| The right book comes first | 14 of 20 |
| Unanswerable questions where it showed nothing | 20 of 20 |

I wrote these questions myself, and most of the unanswerable ones are clearly off-topic, so treat this as a good sign and not as proof. [Decisions and evidence](docs/evidence.md) has the full results, what I tried and dropped, and what's still untested.

## Run it

You need Node 24, a [Neon](https://neon.com) Postgres database and, for summaries, a [Gemini key](https://aistudio.google.com/apikey). Both have free plans.

```bash
npm install
cp .env.example .env.local   # then fill it in
npm run dev
```

The database starts empty. **The documents aren't included,** because they belong to their authors and publishers. To fill it, you need the PDFs from the [NSDL collection](https://nsdl.niscpr.res.in), saved as `files/123456789_<item number>/<file>.pdf`:

```bash
node scripts/extract_full_corpus.mjs <folder> passages.jsonl          # split the PDFs into passages
node scripts/embed_full_corpus.mjs passages.jsonl corpus-full.json    # turn them into numbers
node --env-file=.env.local scripts/load_neon.mjs corpus-full.json     # load the database
npx tsx --env-file=.env.local scripts/build_retrieval_map.mjs         # redraw the map on the Info page
```

It runs on Vercel with no extra setup beyond the settings in `.env.example`.

## Where things are

| Path | |
| --- | --- |
| `app/page.tsx` | Asking, results and reading a passage |
| `app/info/` | The Info page and its 3D map |
| `app/api/` | Search, summaries, and the text around a passage |
| `lib/retrieve.ts` | How passages are found and chosen |
| `lib/evidence.ts` | How scores are worked out |
| `scripts/` | Preparing the library, and measuring the search |

## Licence and credits

[MIT](LICENSE) for the code. The books, lessons and quoted passages come from the National Science Digital Library at NIScPR and belong to their authors and publishers. This is an independent project, not run or endorsed by NIScPR.

Part of [Rajgruha](https://kuldes.com), a project reimagining India's public libraries. Made by [Kuldeep Singh](https://kuldes.com).
