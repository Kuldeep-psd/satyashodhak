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

type CorpusFile = {
  stats: {
    records: number;
    indexedBooks: number;
    chunks: number;
    dimensions: number;
    embeddingModel: string;
  };
  chunks: CorpusChunk[];
};

let corpusPromise: Promise<CorpusFile> | null = null;
let decodedVectors: Int8Array[] | null = null;
let extractorPromise: Promise<unknown> | null = null;

function loadCorpus(onProgress?: (progress: SearchProgress) => void) {
  if (!corpusPromise) {
    onProgress?.({ stage: "corpus", percent: 0 });
    corpusPromise = fetch("/data/corpus.json").then(async (response) => {
      if (!response.ok) {
        throw new Error("The semantic corpus is not available yet.");
      }
      const corpus = (await response.json()) as CorpusFile;
      onProgress?.({ stage: "corpus", percent: 100 });
      return corpus;
    });
  }
  return corpusPromise;
}

async function loadExtractor(onProgress?: (progress: SearchProgress) => void) {
  if (!extractorPromise) {
    extractorPromise = import("@huggingface/transformers").then(
      async ({ env, pipeline }) => {
        env.allowRemoteModels = true;
        env.allowLocalModels = false;
        return pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", {
          dtype: "q8",
          progress_callback: (event: { progress?: number; status?: string }) => {
            if (typeof event.progress === "number") {
              onProgress?.({ stage: "model", percent: Math.round(event.progress) });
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

function decodeVector(encoded: string) {
  const binary = window.atob(encoded);
  const vector = new Int8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    vector[index] = binary.charCodeAt(index) - (binary.charCodeAt(index) > 127 ? 256 : 0);
  }
  return vector;
}

function cosineWithQuery(query: Float32Array, candidate: Int8Array) {
  let score = 0;
  const dimensions = Math.min(query.length, candidate.length);
  for (let index = 0; index < dimensions; index += 1) {
    score += query[index] * (candidate[index] / 127);
  }
  return score;
}

function cosineBetween(left: Int8Array, right: Int8Array) {
  let score = 0;
  const dimensions = Math.min(left.length, right.length);
  for (let index = 0; index < dimensions; index += 1) {
    score += (left[index] * right[index]) / (127 * 127);
  }
  return score;
}

function smallLexicalBoost(query: string, chunk: CorpusChunk) {
  const terms = query
    .toLocaleLowerCase()
    .match(/[\p{L}\p{N}]{4,}/gu)
    ?.filter((term) => !["what", "when", "where", "which", "have", "from", "that", "this", "with"].includes(term));
  if (!terms?.length) return 0;
  const haystack = `${chunk.title} ${chunk.keywords} ${chunk.text}`.toLocaleLowerCase();
  const matches = new Set(terms.filter((term) => haystack.includes(term))).size;
  return Math.min(0.055, (matches / terms.length) * 0.055);
}

function displayConfidence(similarity: number) {
  return Math.round(Math.max(58, Math.min(98, 58 + Math.max(0, similarity) * 58)));
}

export async function semanticSearch(
  query: string,
  onProgress?: (progress: SearchProgress) => void,
  limit = 7,
) {
  const [corpus, extractor] = await Promise.all([
    loadCorpus(onProgress),
    loadExtractor(onProgress),
  ]);

  onProgress?.({ stage: "search", percent: 20 });
  const output = await (
    extractor as (
      text: string,
      options: { pooling: "mean"; normalize: boolean },
    ) => Promise<{ data: Float32Array }>
  )(query, { pooling: "mean", normalize: true });
  const queryVector = output.data;

  if (!decodedVectors) {
    decodedVectors = corpus.chunks.map((chunk) => decodeVector(chunk.vector));
  }

  const candidates = corpus.chunks
    .map((chunk, index) => ({
      chunk,
      index,
      similarity:
        cosineWithQuery(queryVector, decodedVectors![index]) +
        smallLexicalBoost(query, chunk),
    }))
    .sort((left, right) => right.similarity - left.similarity)
    .slice(0, 90);

  onProgress?.({ stage: "search", percent: 72 });

  // Maximal marginal relevance keeps the evidence semantically close while
  // avoiding a result page filled with near-duplicate passages from one PDF.
  const selected: typeof candidates = [];
  const sourceCounts = new Map<string, number>();
  while (selected.length < Math.min(limit, candidates.length)) {
    let winner: (typeof candidates)[number] | null = null;
    let winnerScore = Number.NEGATIVE_INFINITY;
    for (const candidate of candidates) {
      if (selected.includes(candidate)) continue;
      const duplicateSimilarity = selected.length
        ? Math.max(
            ...selected.map((existing) =>
              cosineBetween(
                decodedVectors![candidate.index],
                decodedVectors![existing.index],
              ),
            ),
          )
        : 0;
      const sameSourcePenalty = (sourceCounts.get(candidate.chunk.bookId) ?? 0) * 0.045;
      const mmr = candidate.similarity * 0.88 - duplicateSimilarity * 0.12 - sameSourcePenalty;
      if (mmr > winnerScore) {
        winnerScore = mmr;
        winner = candidate;
      }
    }
    if (!winner) break;
    selected.push(winner);
    sourceCounts.set(winner.chunk.bookId, (sourceCounts.get(winner.chunk.bookId) ?? 0) + 1);
  }

  onProgress?.({ stage: "search", percent: 100 });
  return {
    stats: corpus.stats,
    results: selected.map(({ chunk, similarity }) => ({
      id: chunk.id,
      bookId: chunk.bookId,
      title: chunk.title,
      author: chunk.author,
      collection: chunk.collection,
      keywords: chunk.keywords,
      page: chunk.page,
      text: chunk.text,
      officialUrl: chunk.officialUrl,
      fileUrl: chunk.fileUrl,
      availability: chunk.availability,
      similarity,
      confidence: displayConfidence(similarity),
    } satisfies SearchResult)),
  };
}
