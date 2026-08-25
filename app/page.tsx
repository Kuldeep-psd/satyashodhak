"use client";

import { FormEvent, KeyboardEvent, useMemo, useRef, useState } from "react";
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
        ? `Loading semantic model ${progress.percent}%`
        : "Loading semantic model";
    }
    if (progress.stage === "search") return "Finding the closest passages";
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
      }).then(async (response) => {
        if (!response.ok) throw new Error("Answer generation failed");
        return response.json() as Promise<{
          answer: string;
          mode: "gemini" | "extractive";
        }>;
      }).catch(() => fallbackAnswer);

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

  function startDictation() {
    type RecognitionInstance = {
      lang: string;
      interimResults: boolean;
      start: () => void;
      onresult: (event: {
        results: ArrayLike<{ 0: { transcript: string } }>;
      }) => void;
      onerror: () => void;
    };
    const browserWindow = window as typeof window & {
      webkitSpeechRecognition?: new () => RecognitionInstance;
      SpeechRecognition?: new () => RecognitionInstance;
    };
    const Recognition =
      browserWindow.SpeechRecognition ?? browserWindow.webkitSpeechRecognition;
    if (!Recognition) {
      setError("Voice input is not supported in this browser.");
      return;
    }
    const recognition = new Recognition();
    recognition.lang = "en-IN";
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      setQuestion(event.results[0][0].transcript);
      setError("");
    };
    recognition.onerror = () => setError("Voice input could not hear you.");
    recognition.start();
  }

  function openReader(result: SearchResult) {
    setSelectedResult(result);
    setScreen("reader");
    window.scrollTo({ top: 0, behavior: "auto" });
  }

  if (screen === "loading") {
    return (
      <main className="loading-screen" aria-live="polite">
        <header className="quiet-header">
          <p>{submittedQuestion}</p>
          <button type="button" onClick={cancelSearch} aria-label="Cancel search">
            ×
          </button>
        </header>
        <section className="reading-list">
          <span>{progressLabel}</span>
          <h1>Reading {readingTitles.length > 1 ? "across the archive" : "the archive"}...</h1>
          <ul>
            {readingTitles.map((title) => (
              <li key={title}>{title}</li>
            ))}
            <li>...and more</li>
          </ul>
        </section>
      </main>
    );
  }

  if (screen === "reader" && selectedResult) {
    return (
      <main className="reader-screen">
        <header className="result-header reader-header">
          <button type="button" onClick={() => setScreen("results")} aria-label="Back to results">
            ←
          </button>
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
            <Score value={selectedResult.confidence} />
          </div>
          <div className="source-dock-actions">
            <span>Page {selectedResult.page}</span>
            <a href={selectedResult.officialUrl} target="_blank" rel="noreferrer">
              View book <span aria-hidden="true">›</span>
            </a>
          </div>
        </aside>
      </main>
    );
  }

  if (screen === "results") {
    return (
      <main className="results-screen">
        <header className="result-header">
          <button type="button" onClick={() => setScreen("home")} aria-label="Back to search">
            ←
          </button>
          <span>Satyashodhak</span>
          <a href="/info" aria-label="Open information">Info</a>
        </header>

        <section className="results-content">
          <div className="question-row">
            <h1>{submittedQuestion}</h1>
            <button type="button" onClick={editQuestion} aria-label="Edit question">
              Edit
            </button>
          </div>

          <article className="answer-panel">
            <span>{answerMode === "gemini" ? "Answer from retrieved text" : "Closest context"}</span>
            <p>{answer}</p>
          </article>

          <div className="result-list" aria-label="Retrieved passages">
            {results.map((result) => (
              <article
                className="result-card"
                key={result.id}
                role="button"
                tabIndex={0}
                onClick={() => openReader(result)}
                onKeyDown={(event: KeyboardEvent<HTMLElement>) => {
                  if (event.key === "Enter" || event.key === " ") openReader(result);
                }}
              >
                <p>{result.text}</p>
                <footer>
                  <div>
                    <h2>{result.title}</h2>
                    <span>{result.author} · Page {result.page}</span>
                  </div>
                  <Score value={result.confidence} />
                </footer>
              </article>
            ))}
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="home-screen">
      <header className="home-header">
        <span className="mini-brand">Satyashodhak</span>
        <a href="/info">Info</a>
      </header>

      <section className="home-title">
        <h1>Satyashodhak</h1>
        <p>Discover answers hidden inside the library&apos;s collection.</p>
      </section>

      <form className="minimal-search" onSubmit={runSearch}>
        <input
          ref={inputRef}
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="Ask a question..."
          aria-label="Ask the NSDL collection"
        />
        <button className="voice-button" type="button" onClick={startDictation} aria-label="Use voice input">
          <span aria-hidden="true">◉</span>
        </button>
        <button className="submit-button" type="submit" aria-label="Search">
          ↑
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
        background: `conic-gradient(#16c95f ${value * 3.6}deg, #d6d6d6 0deg)`,
      }}
      aria-label={`${value} percent semantic match`}
    >
      <span>{value}</span>
    </span>
  );
}
