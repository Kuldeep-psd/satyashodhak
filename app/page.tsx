"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import {
  EvidencedResult,
  SearchProgress,
  semanticSearch,
} from "@/lib/semantic-search";
import type { Strength, Verdict } from "@/lib/evidence";

type Screen = "home" | "loading" | "results" | "reader";

const loadingTitles = [
  "Medicinal Plants",
  "Food Preservation",
  "Spices and Condiments",
  "Beverages",
  "Food Contamination",
];

const exampleQuestions = [
  "How do medicinal plants support healthcare?",
  "What methods are used to preserve food?",
];

function wait(milliseconds: number) {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

function uniqueTitles(results: EvidencedResult[]) {
  return [...new Set(results.map((result) => result.title))].slice(0, 5);
}

export default function Home() {
  const [screen, setScreen] = useState<Screen>("home");
  const [question, setQuestion] = useState("");
  const [submittedQuestion, setSubmittedQuestion] = useState("");
  const [results, setResults] = useState<EvidencedResult[]>([]);
  const [selectedResult, setSelectedResult] = useState<EvidencedResult | null>(null);
  const [answer, setAnswer] = useState("");
  const [answerMode, setAnswerMode] = useState<"gemini" | "extractive">("extractive");
  const [verdict, setVerdict] = useState<Verdict>("answered");
  const [progress, setProgress] = useState<SearchProgress>({ stage: "corpus" });
  const [readingTitles, setReadingTitles] = useState(loadingTitles);
  const [error, setError] = useState("");
  const [guideOpen, setGuideOpen] = useState(false);
  const [aiAnswerEnabled, setAiAnswerEnabled] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const guideCloseRef = useRef<HTMLButtonElement>(null);
  const activeSearchRef = useRef(0);

  useEffect(() => {
    if (!guideOpen) return;

    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setGuideOpen(false);
    };

    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", closeOnEscape);
    window.setTimeout(() => guideCloseRef.current?.focus(), 0);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", closeOnEscape);
      previousFocus?.focus();
    };
  }, [guideOpen]);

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
      if (search.results.length) setReadingTitles(uniqueTitles(search.results));
      const minimumLoadingTime = Math.max(0, 1_050 - (Date.now() - searchStarted));
      const fallbackAnswer = {
        answer: search.results[0]?.text ?? "",
        mode: "extractive" as const,
      };

      // Nothing relevant came back, so no model gets the chance to make something of it.
      const answerRequest = aiAnswerEnabled && search.verdict !== "unknown"
        ? fetch("/api/answer", {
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
                mode: "gemini" | "extractive" | "declined";
              }>;
            })
            .catch(() => fallbackAnswer)
        : Promise.resolve(null);

      const [answerResponse] = await Promise.all([
        answerRequest,
        wait(minimumLoadingTime),
      ]);
      if (activeSearchRef.current !== searchId) return;
      setResults(search.results);
      const generated = answerResponse?.mode === "gemini";
      // Gemini reads the passages, so it can settle an unsure match or overrule a strong one.
      const finalVerdict: Verdict =
        search.verdict === "unknown"
          ? "unknown"
          : answerResponse?.mode === "declined"
            ? "unsure"
            : generated
              ? "answered"
              : search.verdict;
      setVerdict(finalVerdict);
      setAnswer(finalVerdict === "answered" ? (answerResponse?.answer ?? "") : "");
      setAnswerMode(generated ? "gemini" : "extractive");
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

  function openReader(result: EvidencedResult) {
    setSelectedResult(result);
    setScreen("reader");
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  function chooseExample(example: string) {
    setQuestion(example);
    setGuideOpen(false);
    window.setTimeout(() => inputRef.current?.focus(), 50);
  }

  function updateAiPreference(enabled: boolean) {
    setAiAnswerEnabled(enabled);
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
          <p>{selectedResult.text}</p>
        </article>
        <aside className="source-dock">
          <div className="source-dock-title">
            <div>
              <h1>{selectedResult.title}</h1>
              <p>{selectedResult.author}</p>
            </div>
            <Score value={selectedResult.score} strength={selectedResult.strength} />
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
              <h1>{submittedQuestion}</h1>
            </div>
            <button type="button" onClick={editQuestion} aria-label="Edit question">
              Edit
            </button>
          </div>

          {verdict !== "answered" ? (
            <article className="answer-panel">
              <div className="answer-label">
                <span>I don&apos;t know</span>
              </div>
              <p>
                {verdict === "unknown"
                  ? "Nothing in this collection answers that. Only part of each book is indexed, so the full text could still hold it."
                  : "These passages are related, but they don't really answer the question."}
              </p>
            </article>
          ) : null}

          {answer ? (
            <article className="answer-panel">
              <div className="answer-label">
                <span>{answerMode === "gemini" ? "Grounded answer" : "Closest context"}</span>
              </div>
              <p>{answer}</p>
            </article>
          ) : null}

          {verdict !== "unknown" ? <section className="evidence-section" aria-labelledby="evidence-title">
            <header className="evidence-heading">
              <h2 id="evidence-title">Sources <span>{results.length}</span></h2>
              <p className="score-note">
                Score is how close the passage&apos;s nearest sentence is to your question. 80 and up likely answers it, 60 to 79 is related, and anything lower isn&apos;t shown. It measures closeness in meaning, not whether the text is true.
              </p>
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
                    <th scope="col">Score</th>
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
                      <td className="match-cell" data-label="Score">
                        <Score value={result.score} strength={result.strength} />
                      </td>
                      <td className="row-action-cell">
                        <button
                          className="row-open"
                          type="button"
                          onClick={() => openReader(result)}
                          aria-label={`Read passage from ${result.title}, page ${result.page}`}
                        >
                          <span className="action-label">Read</span>
                          <span aria-hidden="true">→</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section> : null}
        </section>
      </main>
    );
  }

  return (
    <main className="home-screen screen-enter">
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
      <div className="home-tools" aria-label="Search options">
        <button type="button" onClick={() => setGuideOpen(true)}>
          What can I ask?
        </button>
        <button
          type="button"
          role="switch"
          aria-checked={aiAnswerEnabled}
          onClick={() => updateAiPreference(!aiAnswerEnabled)}
        >
          AI answer <span>{aiAnswerEnabled ? "On" : "Off"}</span>
        </button>
      </div>

      {guideOpen ? (
        <div
          className="guide-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setGuideOpen(false);
          }}
        >
          <section
            className="guide-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="guide-title"
          >
            <header className="guide-header">
              <h2 id="guide-title">What can I ask?</h2>
              <button
                ref={guideCloseRef}
                type="button"
                onClick={() => setGuideOpen(false)}
              >
                Close
              </button>
            </header>

            <p className="guide-intro">
              Ask a complete question about a subject in the collection. The
              search matches meaning, so you do not need to know a book title or
              exact phrase.
            </p>

            <section className="guide-section">
              <h3>Try a question</h3>
              <div className="example-list">
                {exampleQuestions.map((example) => (
                  <button key={example} type="button" onClick={() => chooseExample(example)}>
                    <span>{example}</span>
                    <span aria-hidden="true">Use</span>
                  </button>
                ))}
              </div>
            </section>

            <section className="guide-section collection-summary">
              <h3>Indexed collection</h3>
              <p>
                This prototype searches 529 books and 6,696 page-level passages,
                with material across biology, agriculture, food science, health,
                ecology, chemistry and technical education.
              </p>
              <a href="https://nsdl.niscpr.res.in/" target="_blank" rel="noreferrer">
                Browse the NSDL collection <span aria-hidden="true">↗</span>
              </a>
            </section>

            <section className="guide-section ai-setting">
              <div>
                <h3>AI answer</h3>
                <p>
                  On adds a short Gemini answer above the sources. Off performs
                  semantic search only and shows the retrieved excerpts.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={aiAnswerEnabled}
                onClick={() => updateAiPreference(!aiAnswerEnabled)}
              >
                {aiAnswerEnabled ? "On" : "Off"}
              </button>
            </section>
          </section>
        </div>
      ) : null}
    </main>
  );
}

const strengthLabels: Record<Strength, string> = { strong: "Likely answers", related: "Related", weak: "Weak" };

function Score({ value, strength }: { value: number; strength: Strength }) {
  return (
    <span className="score-meter" aria-label={`Score ${value} out of 100, ${strengthLabels[strength]}`}>
      <span className="score-number">{value}</span>
      <span className="score-line" aria-hidden="true">
        <span style={{ width: `${value}%` }} />
      </span>
      <small className="score-word">{strengthLabels[strength]}</small>
    </span>
  );
}
