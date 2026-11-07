"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, FormEvent } from "react";
import {
  EvidencedResult,
  SearchProgress,
  semanticSearch,
} from "@/lib/semantic-search";
import type { Strength, Verdict } from "@/lib/evidence";
import collection from "@/lib/sections.json";
// shortcut: a snapshot of NSDL's download-only PDFs (Nov 2026), re-check if NSDL changes its settings.
import downloadOnly from "@/lib/download-only.json";

type Screen = "home" | "loading" | "results" | "reader";

const exampleQuestions = [
  "How do medicinal plants support healthcare?",
  "What methods are used to preserve food?",
];

/** How far along a search really is, from 0 to 1. Most of the wait is the sentence check. */
function progressOf(progress: SearchProgress) {
  switch (progress.stage) {
    case "model":
      return 0.04 + ((progress.percent ?? 0) / 100) * 0.16;
    case "embed":
      return 0.22;
    case "search":
      return 0.3;
    case "check":
      return 0.35 + (progress.passages.filter((passage) => passage.score !== undefined).length / Math.max(1, progress.passages.length)) * 0.55;
    case "summary":
      return 0.95;
  }
}

function stageLabel(progress: SearchProgress) {
  switch (progress.stage) {
    case "model":
      return progress.percent
        ? `Loading the search model, ${progress.percent}%`
        : "Loading the search model";
    case "embed":
      return "Turning your question into numbers";
    case "search":
      return `Comparing it with all ${collection.passages.toLocaleString("en")} passages in ${collection.books} books`;
    case "check":
      return `Checking ${progress.sentences} sentences from the best passages`;
    case "summary":
      return "Writing a short summary from those passages";
  }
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
  const [showWeak, setShowWeak] = useState(false);
  const [progress, setProgress] = useState<SearchProgress>({ stage: "model" });
  const [lastCheck, setLastCheck] = useState<CheckProgress | null>(null);
  const [error, setError] = useState("");
  const [guideOpen, setGuideOpen] = useState(false);
  const [aiAnswerEnabled, setAiAnswerEnabled] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const guideCloseRef = useRef<HTMLButtonElement>(null);
  const activeSearchRef = useRef(0);

  // Browsers can restore typed text on reload before the page is ready, leaving text the app doesn't know about.
  useEffect(() => {
    const clear = (event?: PageTransitionEvent) => {
      if (event && !event.persisted) return;
      if (inputRef.current) inputRef.current.value = "";
      setQuestion("");
    };
    const frame = requestAnimationFrame(() => clear());
    window.addEventListener("pageshow", clear);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pageshow", clear);
    };
  }, []);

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

  async function runSearch(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const query = question.trim();
    if (!query) {
      inputRef.current?.focus();
      return;
    }

    setError("");
    setSubmittedQuestion(query);
    setProgress({ stage: "model" });
    setLastCheck(null);
    setScreen("loading");
    const searchId = activeSearchRef.current + 1;
    activeSearchRef.current = searchId;

    try {
      const search = await semanticSearch(
        query,
        (next) => {
          setProgress(next);
          if (next.stage === "check") setLastCheck(next);
        },
        7,
      );
      if (activeSearchRef.current !== searchId) return;
      // Passages below 60 only appear if the reader asks for them. No answer is built from them.
      const readable = search.results.filter((result) => result.strength !== "weak");
      const fallbackAnswer = {
        answer: readable[0]?.text ?? "",
        mode: "extractive" as const,
      };

      // Nothing relevant came back, so no model gets the chance to make something of it.
      const wantsSummary = aiAnswerEnabled && search.verdict !== "unknown";
      if (wantsSummary) setProgress({ stage: "summary" });
      const answerRequest = wantsSummary
        ? fetch("/api/answer", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              question: query,
              passages: readable.slice(0, 5).map((result) => ({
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

      const answerResponse = await answerRequest;
      if (activeSearchRef.current !== searchId) return;
      setResults(search.results);
      setShowWeak(false);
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
    return <LoadingScreen key={submittedQuestion} question={submittedQuestion} progress={progress} check={lastCheck} onCancel={cancelSearch} />;
  }

  if (screen === "reader" && selectedResult) {
    // The same passages the results list shows, in the same order.
    const browsable = showWeak ? results : results.filter((result) => result.strength !== "weak");
    const position = browsable.findIndex((result) => result.id === selectedResult.id);
    return (
      <main className="reader-screen screen-enter">
        <header className="result-header reader-header">
          <button type="button" onClick={() => setScreen("results")} aria-label="Back to results">
            ←
          </button>
          <span>Satyashodhak</span>
          <a className="info-link" href="/info" aria-label="Information"><InfoIcon /></a>
        </header>
        <ReaderText key={selectedResult.id} result={selectedResult} />
        <aside className="source-dock">
          <div className="source-dock-title">
            <div>
              <h1>{selectedResult.title}</h1>
              <p>{selectedResult.author}</p>
            </div>
            <Score value={selectedResult.score} strength={selectedResult.strength} />
          </div>
          <div className="source-dock-actions">
            <div className="passage-switcher">
              <button
                type="button"
                aria-label="Previous passage"
                disabled={position <= 0}
                onClick={() => openReader(browsable[position - 1])}
              >
                <span aria-hidden="true">←</span>
              </button>
              <span>
                Passage {position + 1} of {browsable.length} · Page {selectedResult.page}
              </span>
              <button
                type="button"
                aria-label="Next passage"
                disabled={position >= browsable.length - 1}
                onClick={() => openReader(browsable[position + 1])}
              >
                <span aria-hidden="true">→</span>
              </button>
            </div>
            <div className="source-dock-links">
              <a className="is-quiet" href={selectedResult.officialUrl} target="_blank" rel="noreferrer">
                View on NSDL <span aria-hidden="true">↗</span>
              </a>
              {/\.pdf$/i.test(selectedResult.fileUrl) && !downloadOnly.includes(selectedResult.bookId) ? (
                // Only a PDF NSDL shows in the browser can jump to a page: .doc and .ppt files download, web pages have no pages, and NSDL sends PDFs over about 8 MB as downloads.
                <a className="source-exact-page" href={`${selectedResult.fileUrl}#page=${selectedResult.page}`} target="_blank" rel="noreferrer">
                  Open exact page <span aria-hidden="true">↗</span>
                </a>
              ) : null}
            </div>
          </div>
        </aside>
      </main>
    );
  }

  if (screen === "results") {
    const readable = results.filter((result) => result.strength !== "weak");
    const weak = results.filter((result) => result.strength === "weak");
    const sourceTable = (rows: EvidencedResult[]) => (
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
                    <th scope="col">Confidence score</th>
                    <th scope="col"><span className="sr-only">Open passage</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((result, index) => (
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
                      <td className="match-cell" data-label="Confidence score">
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
    );
    return (
      <main className="results-screen screen-enter">
        <header className="result-header">
          <button type="button" onClick={() => setScreen("home")} aria-label="Back to search">
            ←
          </button>
          <span>Satyashodhak</span>
          <a className="info-link" href="/info" aria-label="Information"><InfoIcon /></a>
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
                <span>{verdict === "unsure" && results[0] ? <i className={`score-ring is-${results[0].strength}`}>{results[0].score}</i> : null}I don&apos;t know</span>
              </div>
              <p>
                {verdict === "unknown"
                  ? "Nothing in this collection answers that."
                  : "These passages are related, but they don't really answer the question."}
              </p>
            </article>
          ) : null}

          {answer ? (
            <article className="answer-panel">
              <div className="answer-label">
                <span>{results[0] ? <i className={`score-ring is-${results[0].strength}`}>{results[0].score}</i> : null}{answerMode === "gemini" ? "Grounded answer" : "Closest context"}</span>
              </div>
              <p>{answer}</p>
            </article>
          ) : null}

          {readable.length ? <section className="evidence-section" aria-labelledby="evidence-title">
            <header className="evidence-heading">
              <h2 id="evidence-title">Sources <span>{readable.length}</span></h2>
            </header>

            {sourceTable(readable)}
          </section> : null}

          {weak.length ? (
            <section className="weak-section">
              <button type="button" className="weak-toggle" aria-expanded={showWeak} onClick={() => setShowWeak(!showWeak)}>
                <i className="score-ring is-weak is-empty" aria-hidden="true" />
                <span>
                  {weak.length} {weak.length === 1 ? "passage" : "passages"} below 60. Not recommended, they probably don&apos;t answer this.
                </span>
                <svg className="weak-chevron" width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              {showWeak ? sourceTable(weak) : null}
            </section>
          ) : null}
        </section>
      </main>
    );
  }

  return (
    <main className="home-screen screen-enter">
      <header className="home-header">
        <a className="info-link" href="/info" aria-label="Information"><InfoIcon /></a>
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
              autoComplete="off"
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
          Contextual summary <span>{aiAnswerEnabled ? "On" : "Off"}</span>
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
                    <span aria-hidden="true">→</span>
                  </button>
                ))}
              </div>
            </section>

            <section className="guide-section collection-summary">
              <h3>Indexed collection</h3>
              <p>
                This prototype searches {collection.books} books and {collection.passages.toLocaleString("en")} passages,
                with material across biology, agriculture, food science, health,
                ecology, chemistry and technical education.
              </p>
              <a href="https://nsdl.niscpr.res.in/" target="_blank" rel="noreferrer">
                Browse the NSDL collection <span aria-hidden="true">↗</span>
              </a>
            </section>

            <section className="guide-section ai-setting">
              <div>
                <h3>Contextual summary</h3>
                <p>
                  On adds a short Gemini summary above the sources, to give the excerpts context. Off shows the excerpts alone.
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

type CheckProgress = Extract<SearchProgress, { stage: "check" }>;

/** Anything marked data-flip glides from where it was to where it now is, instead of jumping. */
function useGlide(container: React.RefObject<HTMLElement | null>) {
  const previous = useRef(new Map<string, DOMRect>());
  useLayoutEffect(() => {
    if (!container.current) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const next = new Map<string, DOMRect>();
    container.current.querySelectorAll<HTMLElement>("[data-flip]").forEach((element) => {
      const key = element.dataset.flip as string;
      const now = element.getBoundingClientRect();
      next.set(key, now);
      const before = previous.current.get(key);
      if (!before || still) return;
      const x = before.left - now.left;
      const y = before.top - now.top;
      if (Math.abs(x) < 1 && Math.abs(y) < 1) return;
      element.animate(
        [{ transform: `translate(${x}px, ${y}px)` }, { transform: "translate(0, 0)" }],
        { duration: 620, easing: "cubic-bezier(.22,1,.36,1)", composite: "add" },
      );
    });
    previous.current = next;
  });
}

/** One continuous narrowing: every section, then the sections that matter, then the books, best first. */
function LoadingScreen({ question, progress, check, onCancel }: { question: string; progress: SearchProgress; check: CheckProgress | null; onCancel: () => void }) {
  const stage = useRef<HTMLElement>(null);
  useGlide(stage);
  // Kept through the summary stage, so the books stay on screen while it's written.
  const checking = check;
  const shortlist = check?.sections ?? null;

  // Dropped sections fade out first, then leave, so the survivors have somewhere to glide to.
  const [settled, setSettled] = useState(false);
  const narrowing = Boolean(checking);
  useEffect(() => {
    if (!narrowing) return;
    const timer = window.setTimeout(() => setSettled(true), 200);
    return () => window.clearTimeout(timer);
  }, [narrowing]);

  const passages = checking?.passages ?? [];
  const finished = passages.length > 0 && passages.every((passage) => passage.score !== undefined);
  const ordered = finished ? [...passages].sort((left, right) => (right.score ?? 0) - (left.score ?? 0)) : passages;
  const workingId = passages.find((passage) => passage.score === undefined)?.id;
  const sections = collection.sections.filter((section) => !settled || !shortlist || shortlist.includes(section));

  return (
    <main className="loading-screen screen-enter" aria-live="polite">
      <header className="quiet-header">
        <p>{question}</p>
        <button type="button" onClick={onCancel} aria-label="Cancel search">
          ×
        </button>
      </header>

      <section ref={stage} className="loading-stage">
        <div className="reading-list">
          <h1 key={progress.stage === "summary" ? "summary" : finished ? "done" : progress.stage}>
            {progress.stage === "summary" ? stageLabel(progress) : finished ? "Putting the best passages first" : stageLabel(progress)}
          </h1>
          <div className="progress-track" aria-hidden="true">
            <span style={{ transform: `scaleX(${progressOf(progress)})` }} />
          </div>
          <p
            className="section-wall"
            data-active={!checking || undefined}
            data-all={!shortlist || undefined}
            data-settled={settled || undefined}
          >
            {sections.map((section, index) => (
              <span
                key={section}
                data-flip={`section-${section}`}
                data-out={(checking && shortlist && !shortlist.includes(section)) || undefined}
                style={{ "--wave": `${(index % 24) * 70}ms` } as CSSProperties}
              >
                {section}
              </span>
            ))}
          </p>
          {settled && checking ? (
            <>
              <ul className="check-list" data-sorted={finished || undefined}>
                {ordered.map((passage) => (
                  <li
                    key={passage.id}
                    data-flip={`passage-${passage.id}`}
                    data-state={passage.score !== undefined ? "done" : passage.id === workingId ? "working" : "waiting"}
                    style={{ "--enter": `${passages.indexOf(passage) * 55}ms` } as CSSProperties}
                  >
                    <i className={`score-ring ${passage.strength ? `is-${passage.strength}` : ""}`}>{passage.score ?? ""}</i>
                    <span>{passage.title}</span>
                  </li>
                ))}
              </ul>
              {/* Always there, so its arrival doesn't shove the rows. */}
              <p className="check-closest">
                <small>{checking.closest ? "Closest sentence so far" : "\u00a0"}</small>
                <span key={checking.closest}>{checking.closest}</span>
              </p>
            </>
          ) : null}
        </div>
      </section>
    </main>
  );
}

/** The passage straight away, then the passages around it from the book, without moving what you're reading. */
function ReaderText({ result }: { result: EvidencedResult }) {
  const [around, setAround] = useState<{ before: string[]; after: string[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const passageRef = useRef<HTMLParagraphElement>(null);
  const topBeforeRef = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/context?id=${encodeURIComponent(result.id)}`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error("No context");
        return response.json() as Promise<{ before: string[]; after: string[] }>;
      })
      .then((context) => {
        topBeforeRef.current = passageRef.current?.getBoundingClientRect().top ?? 0;
        setAround(context);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [result.id]);

  useLayoutEffect(() => {
    if (!around || !passageRef.current) return;
    // Instant, so the passage doesn't appear to move when the text around it arrives.
    window.scrollBy({ top: passageRef.current.getBoundingClientRect().top - topBeforeRef.current, behavior: "instant" });
  }, [around]);

  return (
    <article className="reader-copy">
      {around?.before.map((text) => <p key={text} className="reader-around">{text}</p>)}
      <p ref={passageRef} className="reader-passage">{result.text}</p>
      {around?.after.map((text) => <p key={text} className="reader-around">{text}</p>)}
      {failed ? (
        <p className="reader-status" role="status">The text around this passage couldn&apos;t be loaded.</p>
      ) : null}
    </article>
  );
}

function InfoIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="10" cy="10" r="8.25" stroke="currentColor" strokeWidth="1.5" />
      <path d="M10 9v5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="10" cy="6.25" r="1" fill="currentColor" />
    </svg>
  );
}

const strengthLabels: Record<Strength, string> = { strong: "Strong match", related: "Related", weak: "Weak" };

function Score({ value, strength }: { value: number; strength: Strength }) {
  return (
    <i className={`score-ring is-${strength}`} aria-label={`Score ${value} out of 100, ${strengthLabels[strength]}`}>
      {value}
    </i>
  );
}
