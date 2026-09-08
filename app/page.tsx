"use client";

import { useMemo, useRef, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import {
  SearchProgress,
  SearchResult,
  semanticSearch,
} from "@/lib/semantic-search";

type Screen = "home" | "loading" | "results" | "reader";

const loadingTitles = [
  "Medicinal Plants",
  "Food Preservation",
  "Spices and Condiments",
  "Beverages",
  "Food Contamination",
];

function wait(milliseconds: number) {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

function uniqueTitles(results: SearchResult[]) {
  return [...new Set(results.map((result) => result.title))].slice(0, 5);
}

export default function Home() {
  const [screen, setScreen] = useState<Screen>("home");
  const [question, setQuestion] = useState("");
  const [submittedQuestion, setSubmittedQuestion] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [selectedResult, setSelectedResult] = useState<SearchResult | null>(null);
  const [answer, setAnswer] = useState("");
  const [answerMode, setAnswerMode] = useState<"gemini" | "extractive">("extractive");
  const [progress, setProgress] = useState<SearchProgress>({ stage: "corpus" });
  const [readingTitles, setReadingTitles] = useState(loadingTitles);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const activeSearchRef = useRef(0);

  const progressLabel = useMemo(() => {
    if (progress.stage === "model") {
      return progress.percent
        ? `Preparing semantic search · ${progress.percent}%`
        : "Preparing semantic search";
    }
    if (progress.stage === "search") return "Comparing the closest passages";
    return "Opening the collection";
  }, [progress]);

  async function runSearch(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const query = question.trim();
    if (!query) {
      inputRef.current?.focus();
      return;
    }

    setError("");
    setSubmittedQuestion(query);
    setReadingTitles(loadingTitles);
    setScreen("loading");
    const searchId = activeSearchRef.current + 1;
    activeSearchRef.current = searchId;

    try {
      const searchStarted = Date.now();
      const search = await semanticSearch(query, setProgress, 7);
      if (activeSearchRef.current !== searchId) return;
      if (!search.results.length) throw new Error("No relevant passages were found.");
      setReadingTitles(uniqueTitles(search.results));
      const minimumLoadingTime = Math.max(0, 1_050 - (Date.now() - searchStarted));
      const fallbackAnswer = {
        answer: search.results[0].text,
        mode: "extractive" as const,
      };

      const answerRequest = fetch("/api/answer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: query,
          passages: search.results.slice(0, 5).map((result) => ({
            id: result.id,
            title: result.title,
            author: result.author,
            page: result.page,
            text: result.text,
          })),
        }),
      })
        .then(async (response) => {
          if (!response.ok) throw new Error("Answer generation failed");
          return response.json() as Promise<{
            answer: string;
            mode: "gemini" | "extractive";
          }>;
        })
        .catch(() => fallbackAnswer);

      const [answerResponse] = await Promise.all([
        answerRequest,
        wait(minimumLoadingTime),
      ]);
      if (activeSearchRef.current !== searchId) return;
      setResults(search.results);
      setAnswer(answerResponse.answer);
      setAnswerMode(answerResponse.mode);
      setScreen("results");
      window.scrollTo({ top: 0, behavior: "auto" });
    } catch (searchError) {
      if (activeSearchRef.current !== searchId) return;
      setError(
        searchError instanceof Error
          ? searchError.message
          : "The semantic search could not start.",
      );
      setScreen("home");
    }
  }

  function cancelSearch() {
    activeSearchRef.current += 1;
    setScreen("home");
  }

  function editQuestion() {
    setScreen("home");
    window.setTimeout(() => inputRef.current?.focus(), 50);
  }

  function openReader(result: SearchResult) {
    setSelectedResult(result);
    setScreen("reader");
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  if (screen === "loading") {
    return (
      <main className="loading-screen screen-enter" aria-live="polite">
        <header className="quiet-header">
          <p>{submittedQuestion}</p>
          <button type="button" onClick={cancelSearch} aria-label="Cancel search">
            ×
          </button>
        </header>

        <section className="loading-stage">
          <div className="search-motion" aria-hidden="true">
            <span className="motion-orbit orbit-one" />
            <span className="motion-orbit orbit-two" />
            <span className="motion-orbit orbit-three" />
            <span className="motion-core">
              <span className="motion-lens" />
            </span>
            <span className="motion-scan" />
          </div>

          <div className="reading-list">
            <span>{progressLabel}</span>
            <h1>Reading across the archive</h1>
            <div className="progress-track" aria-hidden="true">
              <span />
            </div>
            <ul>
              {readingTitles.map((title) => (
                <li key={title}>{title}</li>
              ))}
              <li>...and more</li>
            </ul>
          </div>
        </section>
      </main>
    );
  }

  if (screen === "reader" && selectedResult) {
    return (
      <main className="reader-screen screen-enter">
        <header className="result-header reader-header">
          <button type="button" onClick={() => setScreen("results")} aria-label="Back to results">
            ←
          </button>
          <span>Satyashodhak</span>
          <a href="/info" aria-label="Open information">Info</a>
        </header>
        <article className="reader-copy">
          <span className="reader-label">Retrieved passage</span>
          <p>{selectedResult.text}</p>
        </article>
        <aside className="source-dock">
          <div className="source-dock-title">
            <div>
              <h1>{selectedResult.title}</h1>
              <p>{selectedResult.author}</p>
            </div>
            <Score value={selectedResult.confidence} />
          </div>
          <div className="source-dock-actions">
            <span>Page {selectedResult.page}</span>
            <a href={selectedResult.officialUrl} target="_blank" rel="noreferrer">
              View book <span aria-hidden="true">↗</span>
            </a>
          </div>
        </aside>
      </main>
    );
  }

  if (screen === "results") {
    return (
      <main className="results-screen screen-enter">
        <header className="result-header">
          <button type="button" onClick={() => setScreen("home")} aria-label="Back to search">
            ←
          </button>
          <span>Satyashodhak</span>
          <a href="/info" aria-label="Open information">Info</a>
        </header>

        <section className="results-content">
          <div className="question-row">
            <div>
              <span>Your question</span>
              <h1>{submittedQuestion}</h1>
            </div>
            <button type="button" onClick={editQuestion} aria-label="Edit question">
              Edit
            </button>
          </div>

          <article className="answer-panel">
            <div className="answer-label">
              <i aria-hidden="true" />
              <span>{answerMode === "gemini" ? "Grounded answer" : "Closest context"}</span>
            </div>
            <p>{answer}</p>
          </article>

          <section className="evidence-section" aria-labelledby="evidence-title">
            <header className="evidence-heading">
              <div>
                <span>Retrieved evidence</span>
                <h2 id="evidence-title">{results.length} passages</h2>
              </div>
              <p>Open a row to inspect its full context.</p>
            </header>

            <div className="evidence-table-shell">
              <table className="evidence-table">
                <caption>Semantically matched passages from the NSDL collection</caption>
                <colgroup>
                  <col className="excerpt-column" />
                  <col className="source-column" />
                  <col className="match-column" />
                  <col className="action-column" />
                </colgroup>
                <thead>
                  <tr>
                    <th scope="col">Excerpt</th>
                    <th scope="col">Source</th>
                    <th scope="col">Match</th>
                    <th scope="col"><span className="sr-only">Open passage</span></th>
                  </tr>
                </thead>
                <tbody>
                  {results.map((result, index) => (
                    <tr
                      key={result.id}
                      style={{ "--row-delay": `${320 + index * 65}ms` } as CSSProperties}
                    >
                      <td className="excerpt-cell" data-label="Excerpt">
                        <button type="button" onClick={() => openReader(result)}>
                          {result.text}
                        </button>
                      </td>
                      <td className="source-cell" data-label="Source">
                        <strong>{result.title}</strong>
                        <span>{result.author}</span>
                        <small>Page {result.page} · {result.availability}</small>
                      </td>
                      <td className="match-cell" data-label="Match">
                        <Score value={result.confidence} />
                      </td>
                      <td className="row-action-cell">
                        <button
                          className="row-open"
                          type="button"
                          onClick={() => openReader(result)}
                          aria-label={`Read passage from ${result.title}, page ${result.page}`}
                        >
                          <span className="action-label">Read</span>
                          <span aria-hidden="true">↗</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </section>
      </main>
    );
  }

  return (
    <main className="home-screen screen-enter">
      <div className="ambient-field" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>

      <header className="home-header">
        <span className="mini-brand">Satyashodhak</span>
        <a href="/info">Info</a>
      </header>

      <section className="home-title">
        <h1>Satyashodhak</h1>
        <p>Discover answers hidden inside the library&apos;s collection.</p>
      </section>

      <form
        className={`minimal-search${question.trim() ? " has-value" : ""}`}
        onSubmit={runSearch}
      >
        <span className="search-mark" aria-hidden="true" />
        <input
          ref={inputRef}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="Ask a question..."
          aria-label="Ask the NSDL collection"
        />
        <button className="submit-button" type="submit" aria-label="Search">
          <span aria-hidden="true">↑</span>
        </button>
      </form>
      {error ? <p className="search-error" role="alert">{error}</p> : null}
      <p className="source-note">Direct answers from verified library texts.</p>
    </main>
  );
}

function Score({ value }: { value: number }) {
  return (
    <span
      className="score-ring"
      style={{
        background: `conic-gradient(#19c865 ${value * 3.6}deg, #e2e3e8 0deg)`,
      }}
      aria-label={`${value} percent semantic match`}
    >
      <span>{value}</span>
    </span>
  );
}
