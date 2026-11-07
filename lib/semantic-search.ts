import { KEYWORD_SCORE, scoreOf, sentencesOf, strengthOf, verdictFor, type Strength, type Verdict } from "@/lib/evidence";

export type SearchProgress =
  | { stage: "model"; percent?: number }
  | { stage: "embed" | "search" | "summary" }
  | {
      stage: "check";
      sentences: number;
      sections: string[];
      passages: { id: string; title: string; score?: number; strength?: Strength }[];
      /** The closest sentence found so far. */
      closest: string;
    };

// Embedding holds the main thread, so this gives the browser a moment to paint the new stage first.
const paint = () => new Promise((resolve) => setTimeout(resolve, 30));

// Time for the loading screen's transitions to play out, since embedding holds the main thread.
const pause = (milliseconds: number) =>
  new Promise((resolve) =>
    setTimeout(resolve, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 30 : milliseconds),
  );

export type CorpusChunk = {
  id: string;
  bookId: string;
  title: string;
  author: string;
  collection: string;
  keywords: string;
  page: number;
  text: string;
  officialUrl: string;
  fileUrl: string;
  availability: string;
  vector: string;
};

export type SearchResult = Omit<CorpusChunk, "vector"> & {
  keywordShare: number;
};

export type EvidencedResult = SearchResult & {
  evidence: number;
  score: number;
  strength: Strength;
};

export type SearchResponse = {
  stats: {
    records: number;
    indexedBooks: number;
    chunks: number;
    dimensions: number;
    embeddingModel: string;
  };
  /** The sections holding the top candidates, which is where the search narrowed to. */
  shortlistSections: string[];
  results: SearchResult[];
};

export type Evidenced = { verdict: Verdict; results: EvidencedResult[] };

let extractorPromise: Promise<unknown> | null = null;

async function loadExtractor(onProgress?: (progress: SearchProgress) => void) {
  if (!extractorPromise) {
    extractorPromise = import("@huggingface/transformers").then(
      async ({ env, pipeline }) => {
        env.allowRemoteModels = true;
        env.allowLocalModels = false;
        return pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", {
          dtype: "q8",
          progress_callback: (event) => {
            const progress =
              "progress" in event && typeof event.progress === "number"
                ? event.progress
                : undefined;
            if (typeof progress === "number") {
              onProgress?.({ stage: "model", percent: Math.round(progress) });
            } else {
              onProgress?.({ stage: "model" });
            }
          },
        });
      },
    );
  }
  return extractorPromise;
}

/** Scores each passage by its closest sentence to the question, strongest first. */
async function weighEvidence(
  query: Float32Array,
  results: SearchResult[],
  sections: string[],
  onProgress?: (progress: SearchProgress) => void,
): Promise<Evidenced> {
  const extractor = (await loadExtractor()) as (
    text: string[],
    options: { pooling: "mean"; normalize: boolean },
  ) => Promise<{ data: Float32Array }>;
  const sentences = results.map((result) => sentencesOf(result.text));
  const count = sentences.flat().length;
  const passages: Extract<SearchProgress, { stage: "check" }>["passages"] = results.map(({ id, title }) => ({ id, title }));
  let closest = "";
  let closestScore = 0;
  const report = () =>
    onProgress?.({ stage: "check", sentences: count, sections, passages: passages.map((passage) => ({ ...passage })), closest });

  report();
  await pause(800);

  // One passage at a time, so the page stays alive and shows real progress between them.
  const weighed = [];
  for (const [index, result] of results.entries()) {
    report();
    await paint();
    const { data } = sentences[index].length
      ? await extractor(sentences[index], { pooling: "mean", normalize: true })
      : { data: new Float32Array() };
    let evidence = 0;
    sentences[index].forEach((sentence, s) => {
      let score = 0;
      for (let d = 0; d < query.length; d += 1) score += query[d] * data[s * query.length + d];
      evidence = Math.max(evidence, score);
      if (score > closestScore) {
        closestScore = score;
        closest = sentence;
      }
    });
    const total = evidence + result.keywordShare * KEYWORD_SCORE;
    const scored = { ...result, evidence: total, score: scoreOf(total), strength: strengthOf(total) };
    weighed.push(scored);
    passages[index] = { ...passages[index], score: scored.score, strength: scored.strength };
  }
  report();
  await pause(750);
  weighed.sort((left, right) => right.evidence - left.evidence);

  return { verdict: verdictFor(weighed[0]?.evidence ?? 0), results: weighed };
}

export async function semanticSearch(
  query: string,
  onProgress?: (progress: SearchProgress) => void,
  limit = 7,
) {
  const extractor = await loadExtractor(onProgress);
  onProgress?.({ stage: "embed" });
  await paint();
  const output = await (
    extractor as (
      text: string,
      options: { pooling: "mean"; normalize: boolean },
    ) => Promise<{ data: Float32Array }>
  )(query, { pooling: "mean", normalize: true });

  onProgress?.({ stage: "search" });
  const response = await fetch("/api/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      query,
      vector: Array.from(output.data),
      limit,
    }),
  });

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as
      | { error?: string }
      | null;
    throw new Error(payload?.error || "The semantic collection is not available.");
  }

  const search = (await response.json()) as SearchResponse;
  return weighEvidence(output.data, search.results, search.shortlistSections, onProgress);
}
