"use client";

import { useCallback, useMemo, useState } from "react";
import { OutputPopout } from "@/components/OutputPopout";
import { Icon } from "@/components/Icon";
import { markdownToHtml, sanitizeHtml } from "@/lib/simpleMarkdown";
import styles from "./CopyBox.module.css";

type Props = {
  text: string;
  /** Optional label above the box */
  label?: string;
  /** Hide box when empty (default false for A/B live panels) */
  hideIfEmpty?: boolean;
  /** Larger single-column output */
  large?: boolean;
  /** Render text as sanitized Markdown HTML (Copy still copies raw text) */
  markdown?: boolean;
  /** Omit outer card border/bar background when nested inside another card */
  frameless?: boolean;
  /** Still generating */
  streaming?: boolean;
  className?: string;
  placeholder?: string;
};

export function CopyBox({
  text,
  label = "Output",
  hideIfEmpty = false,
  large = false,
  markdown = false,
  frameless = false,
  streaming = false,
  className,
  placeholder = "Waiting for model output…",
}: Props) {
  const [copied, setCopied] = useState(false);
  const [popout, setPopout] = useState(false);
  const value = typeof text === "string" ? text : String(text ?? "");

  const mdHtml = useMemo(() => {
    if (!markdown || !value.trim()) return "";
    try {
      return sanitizeHtml(markdownToHtml(value));
    } catch {
      return "";
    }
  }, [markdown, value]);

  const onCopy = useCallback(async () => {
    if (!value.trim()) return;
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = value;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
      } finally {
        if (ta.parentNode) ta.parentNode.removeChild(ta);
      }
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }, [value]);

  if (hideIfEmpty && !value.trim() && !streaming) return null;

  return (
    <div
      className={`${styles.wrap} ${large ? styles.large : ""} ${
        frameless ? styles.frameless : ""
      } ${className || ""}`}
    >
      <div className={styles.bar}>
        <span className={styles.label}>
          {label}
          {streaming ? (
            <span className={styles.live}> · streaming</span>
          ) : null}
        </span>
        <div className={styles.barActions}>
          <button
            type="button"
            className={styles.copyBtn}
            onClick={() => setPopout(true)}
            disabled={!value.trim() && !streaming}
            title="Pop out full-screen (text / markdown / HTML)"
            aria-label="Pop out output"
          >
            <Icon name="popout" size={14} />
            <span>Pop out</span>
          </button>
          <button
            type="button"
            className={`${styles.copyBtn} ${copied ? styles.copied : ""}`}
            onClick={() => void onCopy()}
            disabled={!value.trim()}
            title="Copy this side’s output to clipboard"
            aria-label={copied ? "Copied raw text" : "Copy raw text"}
          >
            <Icon name={copied ? "check" : "copy"} size={14} />
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
        </div>
      </div>
      {markdown && value.trim() && mdHtml ? (
        <div
          className={`${styles.mdBox} ${streaming ? styles.streaming : ""}`}
          tabIndex={0}
          dangerouslySetInnerHTML={{ __html: mdHtml }}
        />
      ) : (
        <pre
          className={`${styles.box} ${!value.trim() ? styles.boxEmpty : ""}`}
          tabIndex={0}
        >
          {value.trim() ? value : placeholder}
        </pre>
      )}
      <OutputPopout
        open={popout}
        onClose={() => setPopout(false)}
        text={value}
        title={label}
        streaming={streaming}
      />
    </div>
  );
}
