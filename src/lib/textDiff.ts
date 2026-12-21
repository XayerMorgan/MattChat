/**
 * Zero-dependency line-level diff engine for comparing model responses
 * against a baseline (e.g., the Quality Judge's Top Ranked model or Model #1).
 * Uses exact LCS for normal responses (<= 400 lines per side) and falls back to
 * a fast O(N) set-based line diff for huge payloads so the UI never freezes.
 */

export type DiffLineKind = "same" | "added" | "removed";

export type DiffLine = {
  kind: DiffLineKind;
  text: string;
};

export type TextDiffSummary = {
  lines: DiffLine[];
  sameCount: number;
  addedCount: number;
  removedCount: number;
  /** Jaccard-style line similarity percentage (0..100) */
  similarityPct: number;
};

const MAX_LCS_LINES = 400;

function splitNormalizedLines(text: string): string[] {
  const normalized = (text || "").replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  return normalized.split("\n");
}

/**
 * Compute a clean line-level diff comparing `candidate` against `baseline`.
 * - `same`: line appears in both
 * - `added`: line is unique to `candidate`
 * - `removed`: line was in `baseline` but omitted by `candidate`
 */
export function computeTextDiff(
  baseline: string | null | undefined,
  candidate: string | null | undefined
): TextDiffSummary {
  const a = splitNormalizedLines(baseline || "");
  const b = splitNormalizedLines(candidate || "");

  if (!a.length && !b.length) {
    return {
      lines: [],
      sameCount: 0,
      addedCount: 0,
      removedCount: 0,
      similarityPct: 100,
    };
  }

  let lines: DiffLine[];

  if (a.length <= MAX_LCS_LINES && b.length <= MAX_LCS_LINES) {
    // Classic DP LCS table
    const n = a.length;
    const m = b.length;
    const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));

    for (let i = n - 1; i >= 0; i--) {
      const row = dp[i];
      const nextRow = dp[i + 1];
      for (let j = m - 1; j >= 0; j--) {
        if (a[i] === b[j]) {
          row[j] = nextRow[j + 1] + 1;
        } else {
          row[j] = nextRow[j] >= row[j + 1] ? nextRow[j] : row[j + 1];
        }
      }
    }

    lines = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        lines.push({ kind: "same", text: a[i] });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        lines.push({ kind: "removed", text: a[i] });
        i++;
      } else {
        lines.push({ kind: "added", text: b[j] });
        j++;
      }
    }
    while (i < n) {
      lines.push({ kind: "removed", text: a[i++] });
    }
    while (j < m) {
      lines.push({ kind: "added", text: b[j++] });
    }
  } else {
    // Fast O(N) fallback for giant responses (>400 lines)
    const baseSet = new Set(a);
    const candSet = new Set(b);
    lines = [];
    for (const line of b) {
      lines.push({ kind: baseSet.has(line) ? "same" : "added", text: line });
    }
    for (const line of a) {
      if (!candSet.has(line)) {
        lines.push({ kind: "removed", text: line });
      }
    }
  }

  let sameCount = 0;
  let addedCount = 0;
  let removedCount = 0;
  for (const l of lines) {
    if (l.kind === "same") sameCount++;
    else if (l.kind === "added") addedCount++;
    else removedCount++;
  }

  const denom = sameCount + addedCount + removedCount;
  const similarityPct = denom > 0 ? Math.round((sameCount / denom) * 100) : 100;

  return {
    lines,
    sameCount,
    addedCount,
    removedCount,
    similarityPct,
  };
}
