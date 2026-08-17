"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./ThinkingBlock.module.css";

type Props = {
  thinking: string;
  /** While the model is still streaming thinking tokens */
  active?: boolean;
  /** Default open when true */
  defaultOpen?: boolean;
};

export function ThinkingBlock({ thinking, active, defaultOpen }: Props) {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const activeRef = useRef(active);

  useEffect(() => {
    // Automatically collapse thinking block once thinking completes so the primary answer takes focus
    if (activeRef.current && !active) {
      setOpen(false);
    } else if (!activeRef.current && active) {
      setOpen(true);
    }
    activeRef.current = active;
  }, [active]);

  if (!thinking && !active) return null;

  const charCount = thinking ? thinking.length.toLocaleString() : "0";

  return (
    <div className={`${styles.wrap} ${active ? styles.active : ""}`}>
      <button
        type="button"
        className={styles.toggle}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={
          active
            ? `Thinking process in progress (${charCount} characters). Click to ${open ? "collapse" : "expand"}`
            : `Reasoning log (${charCount} characters). Click to ${open ? "collapse" : "expand"}`
        }
      >
        <span className={styles.icon}>{active ? "◉" : "🧠"}</span>
        <span className={styles.title}>
          {active ? "Thinking…" : "Reasoning Process"}
        </span>
        <span className={styles.meta}>
          {thinking ? `${charCount} chars` : "—"}
        </span>
        <span className={styles.chev}>{open ? "▾" : "▸"}</span>
      </button>
      {open && (
        <pre className={styles.body} aria-live="polite">
          {thinking || (active ? "…" : "")}
        </pre>
      )}
    </div>
  );
}
