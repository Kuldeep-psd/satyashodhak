import { scoreOf, sentencesOf, strengthOf, verdictFor, type Strength, type Verdict } from "@/lib/evidence";

export type SearchProgress =
  | { stage: "model"; percent?: number }
  | { stage: "embed" | "search" | "summary" }
  | { stage: "check"; sentences: number; titles: string[] };

// Embedding holds the main thread, so this gives the browser a moment to paint the new stage first.
const paint = () => new Promise((resolve) => setTimeout(resolve, 30));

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
  similarity: number;
  keywordBoost: number;
};

export type EvidencedResult = SearchResult & {
  evidence: number;
  score: number;
  /** The part of the score that comes from shared keywords. */
  keywordPoints: number;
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
  onProgress?: (progress: SearchProgress) => void,
): Promise<Evidenced> {
  const extractor = (await loadExtractor()) as (
    text: string[],
    options: { pooling: "mean"; normalize: boolean },
  ) => Promise<{ data: Float32Array }>;
  const sentences = results.map((result) => sentencesOf(result.text));
  const all = sentences.flat();
  onProgress?.({
    stage: "check",
    sentences: all.length,
    titles: [...new Set(results.map((result) => result.title))],
  });
  await paint();
  const { data } = all.length
    ? await extractor(all, { pooling: "mean", normalize: true })
    : { data: new Float32Array() };

  let cursor = 0;
  const weighed = results
    .map((result, index) => {
      let evidence = 0;
      for (let s = 0; s < sentences[index].length; s += 1) {
        let score = 0;
        for (let d = 0; d < query.length; d += 1) score += query[d] * data[cursor * query.length + d];
        evidence = Math.max(evidence, score);
        cursor += 1;
      }
      const total = evidence + result.keywordBoost;
      const score = scoreOf(total);
      return {
        ...result,
        evidence: total,
        score,
        keywordPoints: score - scoreOf(evidence),
        strength: strengthOf(total),
      };
    })
    .sort((left, right) => right.evidence - left.evidence);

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
  return weighEvidence(output.data, search.results, onProgress);
}
