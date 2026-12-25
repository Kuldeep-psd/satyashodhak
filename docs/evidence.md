# Decisions and evidence

Why Satyashodhak works the way it does, and how well it does it. "I" is Kuldeep Singh, who made it.

Measured with `npx tsx --env-file=.env.local scripts/eval_retrieval.mjs`, on questions in `scripts/eval_questions.mjs`. **Limits:** I wrote and labelled the questions myself, and it's a small set. The held-out unanswerable questions are mostly clearly off-topic, so their perfect score is an easy case.

| Measure | Tuning set | Held out |
|---|---|---|
| Right book in the seven | 56/59 | 20/20 |
| Right book ranked first | 38/59 | 14/20 |
| Mean reciprocal rank | 0.756 | 0.829 |
| Separates answerable from not (1.0 is perfect) | 0.940 | 1.000 |
| Answerable: 80+ / 60-79 / hidden | 43 / 22 / 8 | 9 / 11 / 0 |
| Not answerable: 80+ / 60-79 / hidden | 3 / 5 / 47 | 0 / 0 / 20 |

**Why MiniLM?** It's small enough to run in a browser, so a search needs no paid embedding API. No alternatives have been compared yet, and it's best in English. Passages over 256 tokens are cut off, and the book's title and keywords use part of that.

**Why these chunks?** So an excerpt reads as a complete thought. The sizes were chosen by judgment, not tested against others. Scoring single sentences afterwards helps, because a passage's vector blurs its contents.

**Why an approximate index?** At this size it's a small win. See [speed and size](#speed-and-size-at-43219-passages): exact search is still viable, so the index is there mostly for growth.

**The keyword boost.** Tested from 0 to 0.09. Retrieval improved steadily (52/59 at 0 to 56/59 at 0.075), so ranking uses 0.075. It barely affected the score's ability to separate answers, so the score keeps 0.055. These were tuned on the same 59 questions.

**Rank fusion was tried and rejected.** Reciprocal rank fusion found the right book in 48/59, against 55/59 for similarity plus boost, on Postgres's `ts_rank_cd`. A true BM25 ranking might do better, and is untested.

**Indexing every page mattered.** The first index sampled up to eight pages per book (3,794 pages). The full index has 21,000+. Eight questions labelled unanswerable became answerable, including why the sky is blue.

## Speed and size at 43,219 passages

- The index finds 96% of the exact top 100 and 98% of the exact top 10 at `ef_search` 200, in about 78 ms against about 130 ms for exact search (30 questions). At 400 it reaches 98% for both at the same speed, so there's room to raise it.
- Search takes about 460 ms from the app to Neon in Singapore, and about 1 s at the 95th percentile. The first query after an idle spell can take several seconds while Neon wakes.
- The database is about 200 MB: a 48 MB vector index and 22 MB of keyword index, within the free plan's 1 GB.

## The 3D map

- **Projection:** UMAP (`umap-js`, 3 dimensions, `nNeighbors` 30, `minDist` 0.45, fixed seed) on every passage, with distance from the centre eased inwards for display. Settings were picked by eye.
- **Your question** isn't projected. It's placed at a weighted average of its five nearest passages.
- **The disc:** distance is 1 minus true cosine similarity from the 384-dimensional vectors, stored in 8 bits and capped at 0.7. Angle has no meaning.
- **Scores and connections** come from the original vectors, never from the projection. Connections are the seven chosen passages, so they aren't always the closest dots. Examples are precomputed for three questions (`scripts/build_retrieval_map.mjs`).

## Not yet done

An independent labelled test set, comparing embedding models and chunk sizes, true BM25, and a reranker or System One model for judging. Two scanned books, slide decks and four records that return server errors aren't indexed.
