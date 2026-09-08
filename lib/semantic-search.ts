export type SearchProgress = {
  stage: "corpus" | "model" | "search";
  percent?: number;
};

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
  confidence: number;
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

export async function semanticSearch(
  query: string,
  onProgress?: (progress: SearchProgress) => void,
  limit = 7,
) {
  onProgress?.({ stage: "model" });
  const extractor = await loadExtractor(onProgress);
  const output = await (
    extractor as (
      text: string,
      options: { pooling: "mean"; normalize: boolean },
    ) => Promise<{ data: Float32Array }>
  )(query, { pooling: "mean", normalize: true });

  onProgress?.({ stage: "search", percent: 25 });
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

  onProgress?.({ stage: "search", percent: 100 });
  return response.json() as Promise<SearchResponse>;
}
