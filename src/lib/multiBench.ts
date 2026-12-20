/** Multi-Model Serial Benchmark types, comparative metrics, report & AI Quality Judge helpers. */

import {
  PROVIDER_META,
  displayModelName,
  type ChatMessage,
  type ProviderId,
} from "./providers";
import type { TimingStamp } from "./time";

export type BenchSlot = {
  id: string;
  provider: ProviderId;
  model: string;
  baseUrl?: string;
};

export type BenchSlotStatus = "queued" | "running" | "done" | "error" | "skipped";

export type BenchSlotResult = {
  slotId: string;
  order: number;
  provider: ProviderId;
  model: string;
  label: string;
  status: BenchSlotStatus;
  text: string;
  thinking: string;
  thinkingActive?: boolean;
  error?: string;
  latencyMs?: number;
  ttftMs?: number | null;
  answerTtftMs?: number | null;
  outTokens?: number | null;
  thinkingTokens?: number | null;
  promptTokens?: number | null;
  totalTokens?: number | null;
  tokensPerSec?: number | null;
  exactUsage?: boolean;
  wordCount: number;
  charCount: number;
  timing?: TimingStamp;
};

export type BenchJudgeState = {
  provider: ProviderId;
  model: string;
  label: string;
  criteria?: string;
  status: "idle" | "running" | "done" | "error";
  content: string;
  thinking: string;
  thinkingActive?: boolean;
  error?: string;
  timing?: TimingStamp;
};

export type BenchRun = {
  id: string;
  prompt: string;
  startedIso: string;
  finishedIso?: string;
  fastMode: boolean;
  results: BenchSlotResult[];
  judge?: BenchJudgeState;
};

export type BenchHighlights = {
  fastestTotalId?: string;
  fastestTtftId?: string;
  highestTpsId?: string;
  deepestThinkingId?: string;
  mostComprehensiveId?: string;
};

export function countWords(text: string): number {
  const trimmed = (text || "").trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function fmtBenchMs(ms?: number | null): string {
  if (ms == null || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(2)}s`;
  const mins = Math.floor(ms / 60_000);
  const secs = ((ms % 60_000) / 1000).toFixed(1);
  return `${mins}m ${secs}s`;
}

export function fmtBenchTok(n?: number | null): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return Math.round(n).toLocaleString();
}

export function fmtBenchTps(tps?: number | null): string {
  if (tps == null || !Number.isFinite(tps) || tps <= 0) return "—";
  return `${tps.toFixed(1)} tok/s`;
}

/**
 * Identify standout models across speed, thinking depth, and comprehensiveness.
 */
export function computeBenchHighlights(results: BenchSlotResult[]): BenchHighlights {
  const done = results.filter((r) => r.status === "done" && !r.error);
  if (done.length < 2) return {};

  let fastestTotal: BenchSlotResult | undefined;
  let fastestTtft: BenchSlotResult | undefined;
  let highestTps: BenchSlotResult | undefined;
  let deepestThinking: BenchSlotResult | undefined;
  let mostComprehensive: BenchSlotResult | undefined;

  for (const r of done) {
    if (
      r.latencyMs != null &&
      r.latencyMs > 0 &&
      (!fastestTotal || r.latencyMs < (fastestTotal.latencyMs ?? Infinity))
    ) {
      fastestTotal = r;
    }
    const ttft = r.answerTtftMs ?? r.ttftMs;
    if (
      ttft != null &&
      ttft > 0 &&
      (!fastestTtft || ttft < ((fastestTtft.answerTtftMs ?? fastestTtft.ttftMs) ?? Infinity))
    ) {
      fastestTtft = r;
    }
    if (
      r.tokensPerSec != null &&
      r.tokensPerSec > 0 &&
      (!highestTps || r.tokensPerSec > (highestTps.tokensPerSec ?? 0))
    ) {
      highestTps = r;
    }
    const thinkAmt = r.thinkingTokens ?? 0;
    if (
      thinkAmt > 0 &&
      (!deepestThinking || thinkAmt > (deepestThinking.thinkingTokens ?? 0))
    ) {
      deepestThinking = r;
    }
    if (
      r.wordCount > 0 &&
      (!mostComprehensive || r.wordCount > mostComprehensive.wordCount)
    ) {
      mostComprehensive = r;
    }
  }

  return {
    fastestTotalId: fastestTotal?.slotId,
    fastestTtftId: fastestTtft?.slotId,
    highestTpsId: highestTps?.slotId,
    deepestThinkingId: deepestThinking?.slotId,
    mostComprehensiveId: mostComprehensive?.slotId,
  };
}

/**
 * Build a clean, publication-grade Markdown report comparing all serial models,
 * including telemetry, highlights, AI Judge assessment, and full outputs.
 */
export function buildBenchComparativeMarkdown(run: BenchRun): string {
  const out: string[] = [];
  const highlights = computeBenchHighlights(run.results);
  const doneCount = run.results.filter((r) => r.status === "done").length;

  out.push("# MattChat Multi-Model Serial Comparison Report");
  out.push("");
  out.push(`- **Question / Prompt:** ${run.prompt.trim() || "*(Empty prompt)*"}`);
  out.push(`- **Execution Mode:** Serial (${run.results.length} models queued · ${doneCount} completed)`);
  out.push(`- **Reasoning Mode:** ${run.fastMode ? "Fast" : "Thinking Enabled"}`);
  out.push(`- **Started:** ${run.startedIso}`);
  if (run.finishedIso) out.push(`- **Finished:** ${run.finishedIso}`);
  out.push("");

  out.push("## Comparative Telemetry & Thinking Matrix");
  out.push("");
  out.push(
    "| # | Model | Provider | Status | Total Time | TTFT | Answer TTFT | Speed | Thinking Tok | Output Tok | Words |"
  );
  out.push("|---|---|---|---|---|---|---|---|---|---|---|");

  for (const r of run.results) {
    const modelName = displayModelName(r.model) || r.model || "—";
    const prov = PROVIDER_META[r.provider]?.shortName || r.provider;
    const statusText =
      r.status === "done"
        ? "Done"
        : r.status === "error"
          ? "Error"
          : r.status === "running"
            ? "Running"
            : r.status === "skipped"
              ? "Skipped"
              : "Queued";
    out.push(
      `| ${r.order} | \`${modelName}\` | ${prov} | ${statusText} | ${fmtBenchMs(r.latencyMs)} | ${fmtBenchMs(r.ttftMs)} | ${fmtBenchMs(r.answerTtftMs ?? r.ttftMs)} | ${fmtBenchTps(r.tokensPerSec)} | ${fmtBenchTok(r.thinkingTokens)} | ${fmtBenchTok(r.outTokens)} | ${r.wordCount.toLocaleString()} |`
    );
  }
  out.push("");

  const findName = (slotId?: string) => {
    if (!slotId) return null;
    const hit = run.results.find((r) => r.slotId === slotId);
    return hit ? `\`${displayModelName(hit.model) || hit.model}\` (#${hit.order})` : null;
  };

  const highlightLines: string[] = [];
  if (findName(highlights.fastestTotalId)) {
    const r = run.results.find((x) => x.slotId === highlights.fastestTotalId)!;
    highlightLines.push(`- **Fastest Total Time:** ${findName(highlights.fastestTotalId)} (${fmtBenchMs(r.latencyMs)})`);
  }
  if (findName(highlights.fastestTtftId)) {
    const r = run.results.find((x) => x.slotId === highlights.fastestTtftId)!;
    highlightLines.push(`- **Fastest Answer TTFT:** ${findName(highlights.fastestTtftId)} (${fmtBenchMs(r.answerTtftMs ?? r.ttftMs)})`);
  }
  if (findName(highlights.highestTpsId)) {
    const r = run.results.find((x) => x.slotId === highlights.highestTpsId)!;
    highlightLines.push(`- **Highest Throughput:** ${findName(highlights.highestTpsId)} (${fmtBenchTps(r.tokensPerSec)})`);
  }
  if (findName(highlights.deepestThinkingId)) {
    const r = run.results.find((x) => x.slotId === highlights.deepestThinkingId)!;
    highlightLines.push(`- **Deepest Thinking Trace:** ${findName(highlights.deepestThinkingId)} (${fmtBenchTok(r.thinkingTokens)} thinking tok)`);
  }
  if (findName(highlights.mostComprehensiveId)) {
    const r = run.results.find((x) => x.slotId === highlights.mostComprehensiveId)!;
    highlightLines.push(`- **Longest Output:** ${findName(highlights.mostComprehensiveId)} (${r.wordCount.toLocaleString()} words)`);
  }

  if (highlightLines.length) {
    out.push("### Telemetry Highlights");
    out.push("");
    out.push(...highlightLines);
    out.push("");
  }

  if (run.judge && (run.judge.content.trim() || run.judge.error)) {
    out.push("## AI Quality Judge Assessment");
    out.push("");
    out.push(`- **Judge Model:** \`${displayModelName(run.judge.model) || run.judge.model}\` (${PROVIDER_META[run.judge.provider]?.shortName || run.judge.provider})`);
    if (run.judge.criteria?.trim()) {
      out.push(`- **Custom Judging Focus:** ${run.judge.criteria.trim()}`);
    }
    if (run.judge.timing?.durationMs != null) {
      out.push(`- **Judge Latency:** ${fmtBenchMs(run.judge.timing.durationMs)}`);
    }
    out.push("");
    if (run.judge.error) {
      out.push(`**Judge Error:** ${run.judge.error}`);
      out.push("");
    }
    if (run.judge.thinking?.trim()) {
      out.push("<details><summary>Judge Thinking</summary>");
      out.push("");
      out.push(run.judge.thinking.trim());
      out.push("");
      out.push("</details>");
      out.push("");
    }
    out.push(run.judge.content.trim());
    out.push("");
  }

  out.push("---");
  out.push("");
  out.push("## Individual Model Responses (Serial Order)");
  out.push("");

  for (const r of run.results) {
    const modelName = displayModelName(r.model) || r.model || `Model ${r.order}`;
    const prov = PROVIDER_META[r.provider]?.shortName || r.provider;
    out.push(`### #${r.order} — \`${modelName}\` (${prov})`);
    out.push(
      `*Time: ${fmtBenchMs(r.latencyMs)} · TTFT: ${fmtBenchMs(r.ttftMs)} · Speed: ${fmtBenchTps(r.tokensPerSec)} · Thinking: ${fmtBenchTok(r.thinkingTokens)} tok · Output: ${fmtBenchTok(r.outTokens)} tok (${r.wordCount.toLocaleString()} words)*`
    );
    out.push("");
    if (r.error) {
      out.push(`**Error:** ${r.error}`);
      out.push("");
    }
    if (r.thinking.trim()) {
      out.push("<details><summary>Thinking / Reasoning Trace</summary>");
      out.push("");
      out.push(r.thinking.trim());
      out.push("");
      out.push("</details>");
      out.push("");
    }
    out.push(r.text.trim() || "*(No response text)*");
    out.push("");
  }

  return out.join("\n");
}

/**
 * Build system + user messages for the Quality Judge model to evaluate
 * all serial model responses on time, thinking depth, output quality, and comprehensiveness.
 */
export function buildBenchJudgeMessages(
  run: BenchRun,
  customCriteria?: string
): ChatMessage[] {
  const focus = customCriteria?.trim();
  const completed = run.results.filter((r) => r.status === "done" && r.text.trim());

  const system = [
    "You are an expert, impartial AI Model Quality & Performance Judge.",
    "The user ran the exact same question across multiple AI models in SERIAL (one model at a time on LM Studio / local or cloud providers) to compare them fairly—not as a simultaneous race, but as a serialized evaluation.",
    "You are given the original question, exact timing and token telemetry for every model, each model's reasoning/thinking trace (when present), and each model's full final answer.",
    "",
    "Assess every model rigorously across ALL FOUR core dimensions:",
    "1. **Time & Efficiency (0–10):** Total response time, Answer TTFT, and token throughput (tok/s) relative to what the model delivered.",
    "2. **Level of Thinking (0–10):** Depth, coherence, and rigor of reasoning (considering both explicit thinking traces if present and the implicit analytical depth shown in the answer).",
    "3. **Quality of Output (0–10):** Factual accuracy, clarity, organization, precision, and practical usefulness.",
    "4. **Comprehensiveness (0–10):** Completeness, coverage of nuances/edge cases, and whether anything important was missed or padded with fluff.",
    "",
    "Format your assessment in crisp, highly readable Markdown with these exact sections:",
    "1. **Executive Summary:** 2–3 sentences naming the overall top-performing model, the best time-to-quality value, and the key differentiator.",
    "2. **Comparative Scorecard Table:** A Markdown table with columns: `Model`, `Total Time`, `Speed`, `Time & Eff. (/10)`, `Thinking (/10)`, `Quality (/10)`, `Comprehensiveness (/10)`, `Overall (/40)`.",
    "3. **Time vs. Quality Analysis:** Explain whether the slower / deeper-thinking models justified their extra latency or if a faster model matched or beat them.",
    "4. **Model-by-Model Breakdown:** Concise bulleted strengths, weaknesses, and thinking/comprehensiveness notes for each model by exact name.",
    "5. **Key Divergences & Blind Spots:** Where models disagreed, unique insights only one model caught, or hallucinations/omissions.",
    "6. **Final Recommendation:** Clear guidance on which model to pick for (a) highest quality & depth, (b) fastest reliable answer, and (c) best overall balance.",
    focus ? `\nAdditional judging criteria from the user: ${focus}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const payloadParts: string[] = [];
  payloadParts.push(`## Original Question\n\n${run.prompt.trim()}\n`);
  payloadParts.push(`## Serial Run Telemetry (${completed.length} completed models)\n`);
  payloadParts.push(
    "| # | Model | Provider | Total Time | TTFT | Answer TTFT | Speed | Thinking Tok | Output Tok | Words |"
  );
  payloadParts.push("|---|---|---|---|---|---|---|---|---|---|");
  for (const r of completed) {
    const name = displayModelName(r.model) || r.model;
    const prov = PROVIDER_META[r.provider]?.shortName || r.provider;
    payloadParts.push(
      `| ${r.order} | ${name} | ${prov} | ${fmtBenchMs(r.latencyMs)} | ${fmtBenchMs(r.ttftMs)} | ${fmtBenchMs(r.answerTtftMs ?? r.ttftMs)} | ${fmtBenchTps(r.tokensPerSec)} | ${fmtBenchTok(r.thinkingTokens)} | ${fmtBenchTok(r.outTokens)} | ${r.wordCount} |`
    );
  }
  payloadParts.push("");

  for (const r of completed) {
    const name = displayModelName(r.model) || r.model;
    payloadParts.push(`---\n### Model #${r.order}: ${name} (${r.provider})`);
    payloadParts.push(
      `Metrics: Total ${fmtBenchMs(r.latencyMs)}, TTFT ${fmtBenchMs(r.ttftMs)}, Speed ${fmtBenchTps(r.tokensPerSec)}, Thinking ${fmtBenchTok(r.thinkingTokens)} tok, Output ${fmtBenchTok(r.outTokens)} tok (${r.wordCount} words).`
    );
    if (r.thinking.trim()) {
      // Cap very long thinking traces so we don't blow the judge's context window
      const trimmedThink =
        r.thinking.length > 3500
          ? `${r.thinking.slice(0, 3500)}\n…[thinking trace truncated for judge context; total ${r.thinking.length} chars]`
          : r.thinking;
      payloadParts.push(`\n**Thinking Trace:**\n${trimmedThink}`);
    }
    payloadParts.push(`\n**Final Answer:**\n${r.text.trim()}\n`);
  }

  const user = [
    "Please evaluate and compare the following serialized model responses and produce your structured judgment:",
    focus ? `\nUser Judging Focus: ${focus}\n` : "",
    payloadParts.join("\n"),
  ]
    .filter(Boolean)
    .join("\n");

  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}
