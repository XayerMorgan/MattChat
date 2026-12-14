"use client";

import { useCallback, useState } from "react";
import { Icon } from "@/components/Icon";
import styles from "./ErrorCard.module.css";

type Props = {
  model?: string;
  host?: string;
  error: string;
  code?: number;
  durationMs?: number | null;
  onRetry?: () => void;
  onRescan?: () => void;
  disabled?: boolean;
};

function extractHttpCode(error: string, explicitCode?: number): number | undefined {
  if (explicitCode && Number.isFinite(explicitCode)) return explicitCode;
  const m = error.match(/\bHTTP\s*(\d{3})\b/i) || error.match(/\b(4\d{2}|5\d{2})\b/);
  return m ? Number(m[1]) : undefined;
}

function isReachabilityError(error: string, code?: number): boolean {
  if (code === 502 || code === 503 || code === 504) return true;
  return /ECONNREFUSED|ENOTFOUND|ECONNRESET|ETIMEDOUT|fetch failed|network|could not reach|unreachable|timed out/i.test(
    error
  );
}

function plainCause(error: string, code?: number): string {
  const lower = error.toLowerCase();
  if (code === 401 || code === 403 || /unauthorized|invalid api key|authentication/i.test(lower)) {
    return "Authentication failed. Check your API key in Keys & hosts and try again.";
  }
  if (code === 404 || /model.*not found|does not exist/i.test(lower)) {
    return "The selected model was not found on the server. Rescan models to pick an available one.";
  }
  if (code === 429 || /rate limit|too many requests/i.test(lower)) {
    return "The provider rate-limited this request. Wait a moment and retry.";
  }
  if (code && code >= 500) {
    return `Upstream server returned HTTP ${code}. Your prompt is safe—retry or check the model server.`;
  }
  if (/econnrefused|fetch failed|unreachable|could not reach|enotfound/i.test(lower)) {
    return "The model server could not be reached. Verify the host URL and that LM Studio / API is running.";
  }
  if (/timeout|timed out/i.test(lower)) {
    return "The request timed out before the model finished responding. Try again or pick a smaller model.";
  }
  if (/abort|cancel/i.test(lower)) {
    return "Generation was stopped before completion.";
  }
  return error;
}

function formatDuration(ms?: number | null): string {
  if (ms == null || !Number.isFinite(ms)) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

export function ErrorCard({
  model,
  host,
  error,
  code,
  durationMs,
  onRetry,
  onRescan,
  disabled,
}: Props) {
  const [copied, setCopied] = useState(false);
  const httpCode = extractHttpCode(error, code);
  const reachErr = isReachabilityError(error, httpCode);
  const hostLabel = host
    ? host.replace(/^https?:\/\//i, "").replace(/\/v1\/?$/i, "")
    : "model host";
  const modelLabel = model && model !== "no model" ? model : "Model";
  const title = reachErr
    ? `Could not reach ${hostLabel}`
    : `${modelLabel} stopped responding`;
  const cause = plainCause(error, httpCode);
  const durStr = formatDuration(durationMs);
  const pillParts = [
    httpCode ? `HTTP ${httpCode}` : null,
    durStr || null,
  ].filter(Boolean);

  const onCopyDetails = useCallback(async () => {
    const details = [
      title,
      pillParts.length ? `Status: ${pillParts.join(" · ")}` : null,
      host ? `Host: ${host}` : null,
      `Error: ${error}`,
    ]
      .filter(Boolean)
      .join("\n");
    try {
      await navigator.clipboard.writeText(details);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = details;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand("copy");
      } finally {
        ta.parentNode?.removeChild(ta);
      }
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }, [title, pillParts, host, error]);

  return (
    <div className={styles.card} role="alert">
      <div className={styles.header}>
        <div className={styles.titleRow}>
          <span className={styles.iconWrap}>
            <Icon name="alert" size={18} />
          </span>
          <strong className={styles.title}>{title}</strong>
        </div>
        {pillParts.length > 0 && (
          <span className={styles.pill}>{pillParts.join(" · ")}</span>
        )}
      </div>

      <p className={styles.cause}>{cause}</p>
      {cause !== error && <p className={styles.raw}>{error}</p>}

      <div className={styles.actions}>
        {onRetry && (
          <button
            type="button"
            className={styles.retryBtn}
            onClick={onRetry}
            disabled={disabled}
          >
            <Icon name="retry" size={14} />
            <span>Retry</span>
          </button>
        )}
        {onRescan && (
          <button
            type="button"
            className={styles.secondaryBtn}
            onClick={onRescan}
            disabled={disabled}
          >
            <Icon name="scan" size={14} />
            <span>Rescan models</span>
          </button>
        )}
        <button
          type="button"
          className={`${styles.secondaryBtn} ${copied ? styles.copied : ""}`}
          onClick={() => void onCopyDetails()}
        >
          <Icon name={copied ? "check" : "copy"} size={14} />
          <span>{copied ? "Copied" : "Copy details"}</span>
        </button>
      </div>
    </div>
  );
}
