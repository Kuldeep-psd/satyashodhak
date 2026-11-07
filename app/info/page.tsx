import Link from "next/link";
import collection from "@/lib/sections.json";
import RetrievalMap from "./RetrievalMap";

export const metadata = {
  title: "Info - Satyashodhak",
};

export default function InfoPage() {
  return (
    <main className="info-screen screen-enter">
      <header className="result-header info-header">
        <Link href="/" aria-label="Back to Satyashodhak">←</Link>
        <span>Satyashodhak</span>
        <span />
      </header>
      <article className="info-copy">
        <h1>How Satyashodhak works</h1>
        <p className="info-lead">
          It finds passages in the National Science Digital Library that are close in meaning to your question, and shows you the authors’ own words.
        </p>

        <section>
          <RetrievalMap />
          <h2 className="info-after-map-title">Watch it search</h2>
          <p className="info-after-map">
            Every page of {collection.books} books was split into {collection.passages.toLocaleString("en")} passages. Each one was turned into a vector ahead of time, a list of 384 numbers that captures its meaning, and stored in a Neon Postgres database. Every dot is one of those passages.
          </p>
        </section>

        <section>
          <h2>Where each part runs</h2>
          <dl className="info-facts">
            <div>
              <dt>Your browser</dt>
              <dd>Turns your question into a vector, and checks the sentences in what comes back</dd>
            </div>
            <div>
              <dt>Neon</dt>
              <dd>A Postgres database in Singapore holding the passages and their precomputed vectors. It finds the closest ones using pgvector, alongside keyword search.</dd>
            </div>
            <div>
              <dt>Vercel</dt>
              <dd>Runs the app in Mumbai, and passes your question between your browser, Neon and Gemini</dd>
            </div>
            <div>
              <dt>Gemini</dt>
              <dd>Writes the optional summary</dd>
            </div>
          </dl>
        </section>

        <section>
          <h2>The model on your device</h2>
          <dl className="info-facts">
            <div>
              <dt>Model</dt>
              <dd>
                <a href="https://huggingface.co/Xenova/all-MiniLM-L6-v2" target="_blank" rel="noreferrer">
                  all-MiniLM-L6-v2 ↗
                </a>
                , compressed to run in a browser
              </dd>
            </div>
            <div>
              <dt>Download</dt>
              <dd>About 23 MB from Hugging Face on your first search, then kept by your browser</dd>
            </div>
            <div>
              <dt>Runs with</dt>
              <dd>Transformers.js, inside this page</dd>
            </div>
            <div>
              <dt>Its job</dt>
              <dd>Turning text into numbers. It doesn’t write anything.</dd>
            </div>
          </dl>
        </section>

        <section>
          <h2>Reading the confidence score</h2>
          <ul className="info-scores">
            <li><i className="score-ring is-strong">80+</i><span>Strong match. May answer your question.</span></li>
            <li><i className="score-ring is-related">60+</i><span>Related material. May not answer it.</span></li>
            <li><i className="score-ring is-weak">&lt;60</i><span>Hidden, unless you choose to see it.</span></li>
          </ul>
          <p>
            The score is mostly how close a passage’s nearest sentence is in meaning, with a small bonus for sharing your question’s keywords. It isn’t a probability, and a high score doesn’t mean the text answers you or is true, so read the passage.
          </p>
        </section>

        <section>
          <h2>How to read the map</h2>
          <p>
            The 3D view is a UMAP projection, which squeezes 384 dimensions into three, so nearness there is only a rough guide. On the disc, each passage’s similarity to your question, calculated from the original 384 numbers, is drawn as its distance from the centre; its angle means nothing. Scores come from the original numbers too, not from anything you see in the picture, and the examples are precomputed.
          </p>
        </section>

        <section>
          <h2>The summary</h2>
          <p>
            With Contextual summary on, the app sends your question and up to five passages to Google’s Gemini 2.5 Flash-Lite, which writes a short summary with numbered citations. It’s told to use only those passages and to decline if they don’t answer. If no passage reaches 60, Gemini isn’t called. The passages themselves are never rewritten. Turn it off to see the excerpts alone.
          </p>
        </section>

        <section>
          <h2>What leaves your browser</h2>
          <ul className="info-list">
            <li>Your question and its vector go to the app on Vercel, which searches the database on Neon.</li>
            <li>With the summary on, your question and the passages also go to Google.</li>
          </ul>
        </section>

        <section>
          <h2>What it can’t do</h2>
          <ul className="info-list">
            <li>The model works best in English.</li>
            <li>It reads text only. To see diagrams and tables, use Open exact page.</li>
            <li>It can rank things wrongly, so a good answer may score low, and a poor one high.</li>
          </ul>
        </section>

        <section>
          <h2>Source</h2>
          <p>
            Publicly accessible material from the National Science Digital Library at NIScPR. Rights remain with the authors and publishers.{" "}
            <a href="https://nsdl.niscpr.res.in/" target="_blank" rel="noreferrer">
              Browse the NSDL collection ↗
            </a>
          </p>
        </section>

        <section className="info-project">
          <h2>Project</h2>
          <p>
            Satyashodhak is part of Rajgruha, a larger project reimagining India’s public libraries as digital public infrastructure.
          </p>
          <p className="info-links">
            <a href="https://www.kuldes.com/project/rajgruha" target="_blank" rel="noreferrer">
              Read the Rajgruha case study ↗
            </a>
          </p>
          <p>Made by Kuldeep Singh.</p>
          <p className="info-links">
            <a href="https://www.kuldes.com" target="_blank" rel="noreferrer">
              Portfolio ↗
            </a>
            <a href="https://www.linkedin.com/in/kuldeep-singh-9818721068/" target="_blank" rel="noreferrer">
              LinkedIn ↗
            </a>
          </p>
        </section>
      </article>
    </main>
  );
}
