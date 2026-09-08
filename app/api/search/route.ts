import { readFile } from "node:fs/promises";
import path from "node:path";
import type { CorpusChunk, SearchResponse } from "@/lib/semantic-search";

export const runtime = "nodejs";

type CorpusFile = {
  stats: SearchResponse["stats"];
  chunks: CorpusChunk[];
};

type SearchPayload = {
  query?: unknown;
  vector?: unknown;
  limit?: unknown;
};

let corpusPromise: Promise<CorpusFile> | null = null;
let decodedVectors: Int8Array[] | null = null;

function loadCorpus() {
  if (!corpusPromise) {
    const corpusPath = path.join(process.cwd(), "data", "corpus.json");
    corpusPromise = readFile(corpusPath, "utf8").then(
      (contents) => JSON.parse(contents) as CorpusFile,
    );
  }
  return corpusPromise;
}

function decodeVector(encoded: string) {
  const bytes = Buffer.from(encoded, "base64");
  return new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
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
    ?.filter(
      (term) =>
        !["what", "when", "where", "which", "have", "from", "that", "this", "with"].includes(
          term,
        ),
    );
  if (!terms?.length) return 0;
  const haystack = `${chunk.title} ${chunk.keywords} ${chunk.text}`.toLocaleLowerCase();
  const matches = new Set(terms.filter((term) => haystack.includes(term))).size;
  return Math.min(0.055, (matches / terms.length) * 0.055);
}

function displayConfidence(similarity: number) {
  return Math.round(Math.max(58, Math.min(98, 58 + Math.max(0, similarity) * 58)));
}

export async function POST(request: Request) {
  const payload = (await request.json().catch(() => null)) as SearchPayload | null;
  const query = typeof payload?.query === "string" ? payload.query.trim().slice(0, 800) : "";
  const rawVector = Array.isArray(payload?.vector) ? payload.vector : [];
  const requestedLimit = typeof payload?.limit === "number" ? payload.limit : 7;
  const limit = Math.max(1, Math.min(8, Math.floor(requestedLimit)));

  if (
    !query ||
    rawVector.length > 768 ||
    !rawVector.every((value) => typeof value === "number" && Number.isFinite(value))
  ) {
    return Response.json({ error: "A question embedding is required." }, { status: 400 });
  }

  try {
    const corpus = await loadCorpus();
    if (rawVector.length !== corpus.stats.dimensions) {
      return Response.json({ error: "The question embedding has the wrong size." }, { status: 400 });
    }

    const queryVector = Float32Array.from(rawVector);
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
        const mmr =
          candidate.similarity * 0.88 -
          duplicateSimilarity * 0.12 -
          sameSourcePenalty;
        if (mmr > winnerScore) {
          winnerScore = mmr;
          winner = candidate;
        }
      }
      if (!winner) break;
      selected.push(winner);
      sourceCounts.set(
        winner.chunk.bookId,
        (sourceCounts.get(winner.chunk.bookId) ?? 0) + 1,
      );
    }

    const response: SearchResponse = {
      stats: corpus.stats,
      results: selected.map(({ chunk, similarity }) => ({
        id: chunk.id,
        bookId: chunk.bookId,
        title: chunk.title,
        author: chunk.author,
        collection: chunk.collection,
        keywords: chunk.keywords,
        page: chunk.page,
        text: chunk.text.slice(0, 1_600),
        officialUrl: chunk.officialUrl,
        fileUrl: chunk.fileUrl,
        availability: chunk.availability,
        similarity,
        confidence: displayConfidence(similarity),
      })),
    };

    return Response.json(response, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json(
      { error: "The semantic collection could not be opened." },
      { status: 500 },
    );
  }
}
