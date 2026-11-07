type Passage = {
  id: string;
  title: string;
  author: string;
  page: number;
  text: string;
};

function extractiveFallback(passages: Passage[]) {
  const source = passages[0]?.text?.trim();
  if (!source) {
    return "No sufficiently relevant passage was found in the indexed collection.";
  }
  const sentences = source.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [source];
  return sentences.slice(0, 2).join(" ").trim().slice(0, 520);
}

const transientGeminiStatuses = new Set([408, 429, 500, 502, 503, 504]);

async function generateAnswer(endpoint: string, prompt: string) {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.15,
            maxOutputTokens: 320,
          },
        }),
      });
      if (!response.ok) {
        const error = new Error(`Gemini returned ${response.status}`);
        if (!transientGeminiStatuses.has(response.status)) throw error;
        lastError = error;
      } else {
        const result = (await response.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const answer = result.candidates?.[0]?.content?.parts
          ?.map((part) => part.text ?? "")
          .join("")
          .trim();
        if (answer) return answer;
        lastError = new Error("Gemini returned an empty response");
      }
    } catch (error) {
      lastError = error;
    }

    if (attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 450));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Gemini request failed");
}

export async function POST(request: Request) {
  const payload = (await request.json()) as {
    question?: string;
    passages?: Passage[];
  };
  const question = payload.question?.trim().slice(0, 800) ?? "";
  const passages = (payload.passages ?? []).slice(0, 5).map((passage) => ({
    ...passage,
    text: passage.text.slice(0, 1_500),
  }));

  if (!question || !passages.length) {
    return Response.json({ error: "A question and retrieved passages are required." }, { status: 400 });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return Response.json({
      answer: extractiveFallback(passages),
      mode: "extractive",
    });
  }

  const sources = passages
    .map(
      (passage, index) =>
        `[${index + 1}] ${passage.title}, ${passage.author}, page ${passage.page}\n${passage.text}`,
    )
    .join("\n\n");
  const prompt = `You are Satyashodhak, a careful library research assistant. Answer the question using only the retrieved NSDL passages below. Write 2 to 4 concise sentences. Cite claims inline with source numbers like [1]. If the passages do not establish the answer, reply with exactly NOT_FOUND and nothing else. Do not add a heading.\n\nQuestion: ${question}\n\nRetrieved passages:\n${sources}`;
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash-lite";
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  try {
    const answer = await generateAnswer(endpoint, prompt);
    if (answer.includes("NOT_FOUND")) return Response.json({ answer: "", mode: "declined" });
    return Response.json({ answer, mode: "gemini", model });
  } catch (error) {
    console.error("Gemini failed:", error instanceof Error ? error.message : "unknown");
    return Response.json({
      answer: extractiveFallback(passages),
      mode: "extractive",
    });
  }
}
