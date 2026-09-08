import Link from "next/link";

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
        <p className="info-label">Info</p>
        <h1>A small tool for reading the NSDL collection through evidence.</h1>
        <section>
          <h2>What it does</h2>
          <p>
            Satyashodhak turns a natural-language question into a semantic
            vector, retrieves the closest page-level passages, and keeps every
            excerpt attached to its book, author, page and official NSDL record.
          </p>
        </section>
        <section>
          <h2>How to read it</h2>
          <p>
            The short blue response is only an orientation. The evidence table
            below it contains the sources; open any row to read the full indexed
            passage and continue to the official record.
          </p>
        </section>
        <section>
          <h2>Source</h2>
          <p>
            The prototype indexes publicly accessible material from the
            National Science Digital Library at NIScPR. Source material and
            rights remain with their respective authors and publishers.{" "}
            <a href="https://nsdl.niscair.res.in/" target="_blank" rel="noreferrer">
              Browse the NSDL collection ↗
            </a>
          </p>
        </section>
        <section>
          <h2>Project</h2>
          <p>
            An independent portfolio prototype by{" "}
            <a href="https://kuldes.com" target="_blank" rel="noreferrer">
              Kuldes · kuldes.com ↗
            </a>
          </p>
        </section>
      </article>
    </main>
  );
}
