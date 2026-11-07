// Decides whether the collection can answer a question, by comparing the question with each
// sentence of the retrieved passages, plus a small boost for shared keywords. A passage vector
// blurs a whole page; one sentence doesn't.
// Set from scripts/eval_retrieval.mjs. Re-run it if the corpus or the model changes.
export const STRONG = 0.74;
export const RELATED = 0.6;

/**
 * The raw similarity on a 0 to 100 scale anchored to the tested cutoffs: 80 is STRONG, 60 is RELATED.
 * Raw scores rarely reach 0.8 even for good answers, so they can't be read directly. Not a probability.
 */
export function scoreOf(raw: number) {
  const value = Math.max(0, Math.min(1, raw));
  if (value >= STRONG) return Math.round(80 + ((value - STRONG) / (1 - STRONG)) * 20);
  // Capped so rounding can never push a score into the band above it.
  if (value >= RELATED) return Math.min(79, Math.round(60 + ((value - RELATED) / (STRONG - RELATED)) * 20));
  return Math.min(59, Math.round((value / RELATED) * 60));
}

/** How much sharing all the question's keywords adds to the score. */
export const KEYWORD_SCORE = 0.055;

export type Strength = "strong" | "related" | "weak";
export type Verdict = "answered" | "unsure" | "unknown";

export function strengthOf(score: number): Strength {
  if (score >= STRONG) return "strong";
  return score >= RELATED ? "related" : "weak";
}

export function verdictFor(bestScore: number): Verdict {
  if (bestScore >= STRONG) return "answered";
  return bestScore >= RELATED ? "unsure" : "unknown";
}

export function sentencesOf(text: string) {
  return (text.match(/[^.!?]+[.!?]+/g) ?? [text])
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.split(/\s+/).length >= 5);
}
