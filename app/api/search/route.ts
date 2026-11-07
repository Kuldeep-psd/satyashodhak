import { db } from "@/lib/db";
import { retrieve } from "@/lib/retrieve";
import collection from "@/lib/sections.json";
import type { SearchResponse } from "@/lib/semantic-search";

export const runtime = "nodejs";

type SearchPayload = {
  query?: unknown;
  vector?: unknown;
  limit?: unknown;
};

const DIMENSIONS = 384;

export async function POST(request: Request) {
  const payload = (await request.json().catch(() => null)) as SearchPayload | null;
  const query = typeof payload?.query === "string" ? payload.query.trim().slice(0, 800) : "";
  const rawVector = Array.isArray(payload?.vector) ? payload.vector : [];
  const requestedLimit = typeof payload?.limit === "number" ? payload.limit : 7;
  const limit = Math.max(1, Math.min(8, Math.floor(requestedLimit)));

  if (
    !query ||
    rawVector.length !== DIMENSIONS ||
    !rawVector.every((value) => typeof value === "number" && Number.isFinite(value))
  ) {
    return Response.json({ error: "A question embedding is required." }, { status: 400 });
  }

  try {
    const { sections, selected } = await retrieve(db(), rawVector as number[], query, { limit });

    const passages = await db().query<{
      id: string; book_id: string; page: number; text: string; title: string; author: string; collection: string;
      keywords: string; official_url: string; file_url: string; availability: string;
    }>(
      `SELECT p.id, p.book_id, p.page, p.text, b.title, b.author, b.collection, b.keywords, b.official_url, b.file_url, b.availability
       FROM passages p JOIN books b ON b.id = p.book_id WHERE p.id = ANY($1)`,
      [selected.map((passage) => passage.id)],
    );
    const byId = new Map(passages.rows.map((row) => [row.id, row]));

    const response: SearchResponse = {
      stats: {
        records: collection.books,
        indexedBooks: collection.books,
        chunks: collection.passages,
        dimensions: DIMENSIONS,
        embeddingModel: "all-MiniLM-L6-v2",
      },
      shortlistSections: sections,
      results: selected.flatMap(({ id, keywordShare }) => {
        const row = byId.get(id);
        if (!row) return [];
        return [{
          id,
          bookId: row.book_id,
          title: row.title,
          author: row.author,
          collection: row.collection,
          keywords: row.keywords,
          page: row.page,
          text: row.text.slice(0, 1_600),
          officialUrl: row.official_url,
          fileUrl: row.file_url,
          availability: row.availability,
          keywordShare,
        }];
      }),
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
