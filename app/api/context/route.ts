import { db } from "@/lib/db";

export const runtime = "nodejs";

const PASSAGES_EACH_WAY = 3;

// A passage's id ends in its position on the page, and page numbers put the book in order.
const NEIGHBOURS_SQL = `
  WITH ordered AS (
    SELECT id, text, row_number() OVER (ORDER BY page, substring(id FROM '-c([0-9]+)$')::int) AS position
    FROM passages
    WHERE book_id = (SELECT book_id FROM passages WHERE id = $1)
  ), target AS (
    SELECT position FROM ordered WHERE id = $1
  )
  SELECT text, ordered.position < target.position AS before
  FROM ordered, target
  WHERE ordered.id <> $1 AND abs(ordered.position - target.position) <= ${PASSAGES_EACH_WAY}
  ORDER BY ordered.position`;

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id") ?? "";
  try {
    const { rows } = await db().query<{ text: string; before: boolean }>(NEIGHBOURS_SQL, [id]);
    return Response.json(
      {
        before: rows.filter((row) => row.before).map((row) => row.text),
        after: rows.filter((row) => !row.before).map((row) => row.text),
      },
      { headers: { "Cache-Control": "public, s-maxage=604800, stale-while-revalidate=86400" } },
    );
  } catch {
    return Response.json({ error: "The text around this passage could not be read." }, { status: 503 });
  }
}
