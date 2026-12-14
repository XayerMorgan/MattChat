"use client";

import { useState } from "react";
import {
  durationBetween,
  formatClinicalTime,
  formatDurationMs,
  type TimingStamp,
} from "@/lib/time";
import styles from "./TimingStrip.module.css";

type Props = {
  timing?: TimingStamp | null;
  tokensPerSec?: number | null;
  outTokens?: number | null;
  /** Compact single-line for chips */
  compact?: boolean;
  className?: string;
};

export function TimingStrip({
  timing,
  tokensPerSec,
  outTokens,
  compact,
  className,
}: Props) {
  const [expanded, setExpanded] = useState(false);

  if (!timing?.startIso) return null;

  const duration =
    timing.durationMs ??
    durationBetween(timing.startIso, timing.endIso) ??
    null;

  if (compact) {
    return (
      <div className={`${styles.compact} ${className || ""}`}>
        <span title={formatClinicalTime(timing.startIso)}>
          {formatClinicalTime(timing.startIso)}
        </span>
        {timing.endIso && (
          <span title={formatClinicalTime(timing.endIso)}>
            → {formatClinicalTime(timing.endIso)}
          </span>
        )}
        <span className={styles.dur}>{formatDurationMs(duration)}</span>
      </div>
    );
  }

  const ttftVal = timing.answerTtftMs ?? timing.ttftMs;
  const parts: string[] = [];
  if (ttftVal != null) parts.push(`TTFT ${formatDurationMs(ttftVal)}`);
  if (duration != null) parts.push(`Duration ${formatDurationMs(duration)}`);
  if (tokensPerSec != null && tokensPerSec > 0) {
    parts.push(`${Math.round(tokensPerSec)} tok/s`);
  }
  if (outTokens != null && outTokens > 0) {
    parts.push(`out ${outTokens.toLocaleString()} tok`);
  }

  return (
    <div className={`${styles.wrap} ${className || ""}`}>
      <div className={styles.strip}>
        <div className={styles.summary}>
          {parts.length > 0 ? (
            parts.map((p, i) => (
              <span key={p} className={styles.part}>
                {i > 0 && <span className={styles.sep}>·</span>}
                <span>{p}</span>
              </span>
            ))
          ) : (
            <span>Timing recorded</span>
          )}
        </div>
        <button
          type="button"
          className={styles.toggleBtn}
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? "Hide timing details ▴" : "Timing details ▾"}
        </button>
      </div>
      {expanded && (
        <div className={styles.panel}>
          <div className={styles.row}>
            <span className={styles.key}>Start</span>
            <span className={styles.val}>{formatClinicalTime(timing.startIso)}</span>
          </div>
          <div className={styles.row}>
            <span className={styles.key}>Finish</span>
            <span className={styles.val}>
              {timing.endIso ? formatClinicalTime(timing.endIso) : "— (in progress)"}
            </span>
          </div>
          <div className={styles.row}>
            <span className={styles.key}>Duration</span>
            <span className={styles.val}>{formatDurationMs(duration)}</span>
          </div>
          {(timing.ttftMs != null || timing.answerTtftMs != null) && (
            <div className={styles.row}>
              <span className={styles.key}>TTFT</span>
              <span className={styles.val}>
                {formatDurationMs(timing.ttftMs)}
                {timing.answerTtftMs != null
                  ? ` · answer ${formatDurationMs(timing.answerTtftMs)}`
                  : ""}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

type CompareProps = {
  a?: TimingStamp | null;
  b?: TimingStamp | null;
  aLabel?: string;
  bLabel?: string;
};

/** Side-by-side clinical timing for A/B. */
export function TimingCompare({ a, b, aLabel = "A", bLabel = "B" }: CompareProps) {
  if (!a?.startIso && !b?.startIso) return null;

  const durA =
    a?.durationMs ?? durationBetween(a?.startIso, a?.endIso) ?? null;
  const durB =
    b?.durationMs ?? durationBetween(b?.startIso, b?.endIso) ?? null;
  let deltaNote = "";
  if (durA != null && durB != null) {
    const d = durA - durB;
    if (Math.abs(d) < 5) deltaNote = "≈ same wall time";
    else if (d < 0)
      deltaNote = `${aLabel} faster by ${formatDurationMs(Math.abs(d))}`;
    else deltaNote = `${bLabel} faster by ${formatDurationMs(d)}`;
  }

  return (
    <div className={styles.compare}>
      <div className={styles.compareTitle}>Clinical timing comparison</div>
      <div className={styles.compareGrid}>
        <div className={styles.compareSide}>
          <div className={styles.compareHead}>{aLabel}</div>
          <div className={styles.compareMetrics}>
            {a?.ttftMs != null && <span>TTFT {formatDurationMs(a.ttftMs)}</span>}
            <span>Duration {formatDurationMs(durA)}</span>
          </div>
        </div>
        <div className={styles.compareSide}>
          <div className={styles.compareHead}>{bLabel}</div>
          <div className={styles.compareMetrics}>
            {b?.ttftMs != null && <span>TTFT {formatDurationMs(b.ttftMs)}</span>}
            <span>Duration {formatDurationMs(durB)}</span>
          </div>
        </div>
      </div>
      {deltaNote && <div className={styles.delta}>{deltaNote}</div>}
    </div>
  );
}
