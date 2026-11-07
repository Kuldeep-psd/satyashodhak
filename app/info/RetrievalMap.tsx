"use client";

import { useEffect, useRef, useState } from "react";
import data from "./retrieval-map.json";
import type { RagSpace } from "./ragSpace";

const toneOf = (score: number) => (score >= 80 ? "is-strong" : score >= 60 ? "is-related" : "is-weak");

function stageText(stage: number, scores: number[]) {
  if (stage === 0) return "A small model in your browser turned your question into a vector of 384 numbers, the same form as every passage, so it lands among them.";
  if (stage === 1) return "Now distance is meaning. Your question is compared with the precomputed vectors in Neon, and the closer a passage is in meaning, the nearer it moves.";
  const shown = scores.filter((score) => score >= 60).length;
  if (!shown) return "The seven best candidates are checked sentence by sentence. None is good enough, so it says it doesn\u2019t know.";
  if (scores[0] < 80) return `The seven best candidates are checked sentence by sentence. ${shown === 1 ? "One is" : `${shown} are`} related, but nothing really answers it.`;
  return `The seven best candidates are checked sentence by sentence, and ${shown === 7 ? "all seven are" : `${shown} are`} good enough to show.`;
}

/** The real index in 3D, using real scores for three questions: passages move toward the question by similarity. */
export default function RetrievalMap() {
  const host = useRef<HTMLDivElement>(null);
  const space = useRef<RagSpace | null>(null);
  const fieldsRef = useRef<string[] | null>(null);
  const [active, setActive] = useState(0);
  const [selected, setSelected] = useState(0);
  const [stage, setStage] = useState(0);
  const [failed, setFailed] = useState(false);
  const trace = data.traces[active];
  const current = trace.results[selected];

  useEffect(() => {
    let cancelled = false;
    let observer: IntersectionObserver | undefined;
    void Promise.all([import("./ragSpace"), import("./retrieval-dots.json")]).then(([{ createRagSpace }, dots]) => {
      if (cancelled || !host.current) return;
      fieldsRef.current = dots.fields;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      try {
        space.current = createRagSpace(host.current, dots.points, dots.subjects, reduced, setSelected, setStage);
      } catch {
        // No WebGL: the sentence and score below still work.
        setFailed(true);
        return;
      }
      space.current.show({ ...data.traces[0], field: dots.fields[0] }, 0);
      observer = new IntersectionObserver(([entry]) => space.current?.run(entry.isIntersecting), { threshold: 0.15 });
      observer.observe(host.current);
    });
    return () => {
      cancelled = true;
      observer?.disconnect();
      space.current?.dispose();
      space.current = null;
    };
  }, []);

  useEffect(() => {
    space.current?.select(selected);
  }, [selected]);

  function pick(index: number) {
    setActive(index);
    setSelected(0);
    if (fieldsRef.current) space.current?.show({ ...data.traces[index], field: fieldsRef.current[index] }, 0);
  }

  return (
    <div className="retrieval">
      <div className="retrieval-questions" role="group" aria-label="Pick a question">
        {data.traces.map((item, index) => (
          <button key={item.q} type="button" aria-pressed={index === active} onClick={() => pick(index)}>
            {item.q}
          </button>
        ))}
      </div>
      {failed ? null : (
        <div ref={host} className="rag-space">
          <button type="button" className="rag-space-replay" onClick={() => space.current?.replay()}>
            Replay
          </button>
        </div>
      )}
      <p className="retrieval-stage" aria-live="polite">{stageText(stage, trace.results.map((result) => result.score))}</p>
      <div className="retrieval-picked">
        <i className={`score-ring ${toneOf(current.score)}`}>{current.score}</i>
        <div>
          <blockquote>{current.sentence}</blockquote>
          <small>{current.fullTitle}, page {current.page}. Click a dot to see another.</small>
        </div>
      </div>
    </div>
  );
}
