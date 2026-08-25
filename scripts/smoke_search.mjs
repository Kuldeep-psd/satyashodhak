import fs from "node:fs/promises";
import { env, pipeline } from "@huggingface/transformers";

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = ".cache/transformers/";

const query = process.argv.slice(2).join(" ") || "How do medicinal plants support healthcare?";
const corpus = JSON.parse(await fs.readFile("public/data/corpus.json", "utf8"));
const extractor = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", {
  dtype: "q8",
});
const output = await extractor(query, { pooling: "mean", normalize: true });
const queryVector = output.data;

function decode(encoded) {
  return new Int8Array(Buffer.from(encoded, "base64"));
}

function similarity(candidate) {
  let score = 0;
  for (let index = 0; index < queryVector.length; index += 1) {
    score += queryVector[index] * (candidate[index] / 127);
  }
  return score;
}

const top = corpus.chunks
  .map((chunk) => ({ chunk, score: similarity(decode(chunk.vector)) }))
  .sort((left, right) => right.score - left.score)
  .slice(0, 6)
  .map(({ chunk, score }) => ({
    score: Number(score.toFixed(4)),
    title: chunk.title,
    page: chunk.page,
    excerpt: chunk.text.slice(0, 180),
  }));

console.log(JSON.stringify({ query, top }, null, 2));
