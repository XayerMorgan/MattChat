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

export const BENCH_STORAGE_KEY = "mattchat-bench-v1";
export const MAX_PERSISTED_BENCH_RUNS = 8;
const MAX_PERSISTED_TEXT_CHARS = 32_000;

export type PersistedBenchState = {
  slots: BenchSlot[];
  judgeSource?: {
    provider: ProviderId;
    model: string;
    baseUrl?: string;
  };
  judgeCriteria: string;
  autoJudge: boolean;
  runs: BenchRun[];
};

const VALID_PROVIDERS = new Set<string>([
  "lmstudio",
  "xai",
  "openai",
  "gemini",
  "custom",
]);

function isValidProvider(v: unknown): v is ProviderId {
  return typeof v === "string" && VALID_PROVIDERS.has(v);
}

function clampText(s: unknown, max = MAX_PERSISTED_TEXT_CHARS): string {
  if (typeof s !== "string") return "";
  if (s.length <= max) return s;
  return `${s.slice(0, max)}\n…[truncated in local history]`;
}

/**
 * Safely serialize Multi-Model queue + runs for localStorage (capped to avoid QuotaExceededError).
 */
export function serializeBenchState(state: PersistedBenchState): string {
  const safeRuns: BenchRun[] = state.runs
    .slice(-MAX_PERSISTED_BENCH_RUNS)
    .map((run) => ({
      ...run,
      prompt: clampText(run.prompt, 8000),
      results: run.results.map((r) => ({
        ...r,
        text: clampText(r.text),
        thinking: clampText(r.thinking, 16_000),
        thinkingActive: false,
      })),
      judge: run.judge
        ? {
            ...run.judge,
            content: clampText(run.judge.content),
            thinking: clampText(run.judge.thinking, 12_000),
            thinkingActive: false,
          }
        : undefined,
    }));

  return JSON.stringify({
    slots: state.slots.slice(0, 6),
    judgeSource: state.judgeSource,
    judgeCriteria: clampText(state.judgeCriteria, 1000),
    autoJudge: Boolean(state.autoJudge),
    runs: safeRuns,
  });
}

/**
 * Safely parse persisted Multi-Model state from localStorage.
 * Recovers gracefully from corrupt JSON, invalid providers, or mid-run page reloads.
 */
export function deserializeBenchState(
  raw: string | null | undefined
): PersistedBenchState | null {
  if (!raw || typeof raw !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const obj = parsed as Record<string, unknown>;

  const rawSlots = Array.isArray(obj.slots) ? obj.slots : [];
  const slots: BenchSlot[] = rawSlots
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
    .slice(0, 6)
    .map((s, idx) => ({
      id: typeof s.id === "string" && s.id ? s.id : `bench-${idx + 1}`,
      provider: isValidProvider(s.provider) ? s.provider : "lmstudio",
      model: typeof s.model === "string" ? s.model : "",
      baseUrl: typeof s.baseUrl === "string" ? s.baseUrl : "",
    }));

  const rawJudge =
    obj.judgeSource && typeof obj.judgeSource === "object"
      ? (obj.judgeSource as Record<string, unknown>)
      : null;
  const judgeSource = rawJudge
    ? {
        provider: isValidProvider(rawJudge.provider)
          ? rawJudge.provider
          : ("lmstudio" as ProviderId),
        model: typeof rawJudge.model === "string" ? rawJudge.model : "",
        baseUrl: typeof rawJudge.baseUrl === "string" ? rawJudge.baseUrl : "",
      }
    : undefined;

  const rawRuns = Array.isArray(obj.runs) ? obj.runs : [];
  const runs: BenchRun[] = rawRuns
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === "object"))
    .slice(-MAX_PERSISTED_BENCH_RUNS)
    .map((r, rIdx) => {
      const rawResults = Array.isArray(r.results) ? r.results : [];
      const results: BenchSlotResult[] = rawResults
        .filter((item): item is Record<string, unknown> =>
          Boolean(item && typeof item === "object")
        )
        .map((item, idx) => {
          const rawStatus = String(item.status || "error");
          const wasRunning = rawStatus === "running" || rawStatus === "queued";
          const status: BenchSlotStatus = wasRunning
            ? "error"
            : rawStatus === "done" || rawStatus === "skipped" || rawStatus === "error"
              ? rawStatus
              : "error";
          const text = typeof item.text === "string" ? item.text : "";
          const thinking = typeof item.thinking === "string" ? item.thinking : "";
          return {
            slotId:
              typeof item.slotId === "string" && item.slotId
                ? item.slotId
                : `slot-${idx + 1}`,
            order: typeof item.order === "number" ? item.order : idx + 1,
            provider: isValidProvider(item.provider) ? item.provider : "lmstudio",
            model: typeof item.model === "string" ? item.model : "",
            label: typeof item.label === "string" ? item.label : "",
            status,
            text,
            thinking,
            thinkingActive: false,
            error: wasRunning
              ? "Interrupted by page reload — click Retry to re-run this model."
              : typeof item.error === "string"
                ? item.error
                : undefined,
            latencyMs: typeof item.latencyMs === "number" ? item.latencyMs : undefined,
            ttftMs: typeof item.ttftMs === "number" ? item.ttftMs : null,
            answerTtftMs:
              typeof item.answerTtftMs === "number" ? item.answerTtftMs : null,
            outTokens: typeof item.outTokens === "number" ? item.outTokens : null,
            thinkingTokens:
              typeof item.thinkingTokens === "number" ? item.thinkingTokens : null,
            promptTokens:
              typeof item.promptTokens === "number" ? item.promptTokens : null,
            totalTokens: typeof item.totalTokens === "number" ? item.totalTokens : null,
            tokensPerSec:
              typeof item.tokensPerSec === "number" ? item.tokensPerSec : null,
            exactUsage: Boolean(item.exactUsage),
            wordCount:
              typeof item.wordCount === "number" ? item.wordCount : countWords(text),
            charCount:
              typeof item.charCount === "number" ? item.charCount : text.length,
            timing:
              item.timing && typeof item.timing === "object"
                ? (item.timing as TimingStamp)
                : undefined,
          };
        });

      const rawJ =
        r.judge && typeof r.judge === "object"
          ? (r.judge as Record<string, unknown>)
          : null;
      const judge: BenchJudgeState | undefined = rawJ
        ? {
            provider: isValidProvider(rawJ.provider) ? rawJ.provider : "lmstudio",
            model: typeof rawJ.model === "string" ? rawJ.model : "",
            label: typeof rawJ.label === "string" ? rawJ.label : "",
            criteria: typeof rawJ.criteria === "string" ? rawJ.criteria : undefined,
            status:
              rawJ.status === "done"
                ? "done"
                : rawJ.status === "running"
                  ? "error"
                  : rawJ.status === "error"
                    ? "error"
                    : "idle",
            content: typeof rawJ.content === "string" ? rawJ.content : "",
            thinking: typeof rawJ.thinking === "string" ? rawJ.thinking : "",
            thinkingActive: false,
            error:
              rawJ.status === "running"
                ? "Judge interrupted by reload — click Re-run Quality Judge."
                : typeof rawJ.error === "string"
                  ? rawJ.error
                  : undefined,
            timing:
              rawJ.timing && typeof rawJ.timing === "object"
                ? (rawJ.timing as TimingStamp)
                : undefined,
          }
        : undefined;

      return {
        id: typeof r.id === "string" && r.id ? r.id : `bench-restored-${rIdx}`,
        prompt: typeof r.prompt === "string" ? r.prompt : "",
        startedIso:
          typeof r.startedIso === "string" ? r.startedIso : new Date().toISOString(),
        finishedIso: typeof r.finishedIso === "string" ? r.finishedIso : undefined,
        fastMode: Boolean(r.fastMode),
        results,
        judge,
      };
    });

  return {
    slots,
    judgeSource,
    judgeCriteria: typeof obj.judgeCriteria === "string" ? obj.judgeCriteria : "",
    autoJudge: typeof obj.autoJudge === "boolean" ? obj.autoJudge : true,
    runs,
  };
}

export type ParsedJudgeScoreRow = {
  model: string;
  overall: number;
  maxScore: number;
};

export type ParsedJudgeSummary = {
  topModel: string;
  topScore: number;
  maxScore: number;
  rows: ParsedJudgeScoreRow[];
};

/**
 * Extract model overall scores (e.g. `34/40` or `34.5`) from the Judge's Markdown scorecard table.
 */
export function parseBenchJudgeSummary(
  markdown: string | null | undefined
): ParsedJudgeSummary | null {
  if (!markdown || typeof markdown !== "string") return null;
  const lines = markdown.split(/\r?\n/);
  const rows: ParsedJudgeScoreRow[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line.startsWith("|") || !line.endsWith("|")) continue;
    if (/^\|\s*[-:]+/.test(line)) continue; // separator row

    const cells = line
      .slice(1, -1)
      .split("|")
      .map((c) => c.trim().replace(/\*\*/g, "").replace(/`/g, ""));

    if (cells.length < 4) continue;
    const first = cells[0];
    if (!first || /^model$/i.test(first) || /^metric$/i.test(first)) continue;

    // Look at the last cell for overall score like "35/40" or "35.5 / 40" or "35"
    const last = cells[cells.length - 1];
    const ratioMatch = last.match(/(\d+(?:\.\d+)?)\s*\/\s*(\d+)/);
    const plainMatch = !ratioMatch ? last.match(/^(\d+(?:\.\d+)?)$/) : null;

    if (ratioMatch) {
      const score = Number(ratioMatch[1]);
      const maxScore = Number(ratioMatch[2]) || 40;
      if (Number.isFinite(score) && score >= 0 && score <= maxScore) {
        rows.push({ model: first, overall: score, maxScore });
      }
    } else if (plainMatch) {
      const score = Number(plainMatch[1]);
      if (Number.isFinite(score) && score >= 0 && score <= 40) {
        rows.push({ model: first, overall: score, maxScore: 40 });
      }
    }
  }

  if (!rows.length) return null;
  const sorted = [...rows].sort((a, b) => b.overall - a.overall);
  return {
    topModel: sorted[0].model,
    topScore: sorted[0].overall,
    maxScore: sorted[0].maxScore,
    rows: sorted,
  };
}

function csvCell(v: string | number | null | undefined): string {
  const s = v == null ? "" : String(v);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Build an RFC-4180 CSV telemetry table for a Multi-Model serial benchmark run.
 */
export function buildBenchTelemetryCsv(run: BenchRun): string {
  const headers = [
    "run_id",
    "started_iso",
    "order",
    "provider",
    "model",
    "status",
    "fast_mode",
    "latency_ms",
    "ttft_ms",
    "answer_ttft_ms",
    "tokens_per_sec",
    "thinking_tokens",
    "output_tokens",
    "total_tokens",
    "word_count",
    "char_count",
    "error",
    "prompt",
  ];
  const lines = [headers.join(",")];
  for (const r of run.results) {
    lines.push(
      [
        csvCell(run.id),
        csvCell(run.startedIso),
        csvCell(r.order),
        csvCell(r.provider),
        csvCell(r.model),
        csvCell(r.status),
        csvCell(run.fastMode ? "fast" : "thinking"),
        csvCell(r.latencyMs ?? ""),
        csvCell(r.ttftMs ?? ""),
        csvCell(r.answerTtftMs ?? r.ttftMs ?? ""),
        csvCell(r.tokensPerSec != null ? r.tokensPerSec.toFixed(2) : ""),
        csvCell(r.thinkingTokens ?? ""),
        csvCell(r.outTokens ?? ""),
        csvCell(r.totalTokens ?? ""),
        csvCell(r.wordCount),
        csvCell(r.charCount),
        csvCell(r.error ?? ""),
        csvCell(run.prompt),
      ].join(",")
    );
  }
  return lines.join("\r\n") + "\r\n";
}

/**
 * Return display names of models that appear more than once in the serial queue.
 */
export function findDuplicateBenchSlots(slots: BenchSlot[]): string[] {
  const seen = new Set<string>();
  const dupes = new Set<string>();
  for (const s of slots) {
    const model = (s.model || "").trim();
    if (!model) continue;
    const key = `${s.provider}::${model}`;
    if (seen.has(key)) {
      dupes.add(displayModelName(model) || model);
    } else {
      seen.add(key);
    }
  }
  return Array.from(dupes);
}

export type BenchLeaderboardRow = {
  key: string;
  provider: ProviderId;
  model: string;
  displayName: string;
  runs: number;
  completed: number;
  passRate: number;
  avgLatencyMs: number | null;
  avgTtftMs: number | null;
  avgTps: number | null;
  avgWords: number | null;
  judgeWins: number;
  judgeScoresCount: number;
  avgJudgePct: number | null;
};

function normalizeModelMatchKey(name: string): string {
  return (displayModelName(name) || name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

/**
 * Aggregate telemetry and AI Quality Judge scores across multiple Multi-Model runs
 * into a ranked cross-run leaderboard.
 */
export function computeBenchLeaderboard(runs: BenchRun[]): BenchLeaderboardRow[] {
  if (!Array.isArray(runs) || !runs.length) return [];

  type Acc = {
    key: string;
    provider: ProviderId;
    model: string;
    displayName: string;
    runs: number;
    completed: number;
    latencySum: number;
    latencyCount: number;
    ttftSum: number;
    ttftCount: number;
    tpsSum: number;
    tpsCount: number;
    wordsSum: number;
    wordsCount: number;
    judgeWins: number;
    judgePctSum: number;
    judgeScoresCount: number;
  };

  const map = new Map<string, Acc>();

  for (const run of runs) {
    if (!run || !Array.isArray(run.results)) continue;
    const judgeSummary =
      run.judge?.status === "done" ? parseBenchJudgeSummary(run.judge.content) : null;
    const topNorm = judgeSummary ? normalizeModelMatchKey(judgeSummary.topModel) : "";

    for (const r of run.results) {
      const modelId = (r.model || "").trim();
      if (!modelId) continue;
      const key = `${r.provider}::${modelId}`;
      let acc = map.get(key);
      if (!acc) {
        acc = {
          key,
          provider: r.provider,
          model: modelId,
          displayName: displayModelName(modelId) || modelId,
          runs: 0,
          completed: 0,
          latencySum: 0,
          latencyCount: 0,
          ttftSum: 0,
          ttftCount: 0,
          tpsSum: 0,
          tpsCount: 0,
          wordsSum: 0,
          wordsCount: 0,
          judgeWins: 0,
          judgePctSum: 0,
          judgeScoresCount: 0,
        };
        map.set(key, acc);
      }

      acc.runs += 1;
      if (r.status === "done" && !r.error) {
        acc.completed += 1;
        if (r.latencyMs != null && Number.isFinite(r.latencyMs) && r.latencyMs > 0) {
          acc.latencySum += r.latencyMs;
          acc.latencyCount += 1;
        }
        const ttft = r.answerTtftMs ?? r.ttftMs;
        if (ttft != null && Number.isFinite(ttft) && ttft > 0) {
          acc.ttftSum += ttft;
          acc.ttftCount += 1;
        }
        if (r.tokensPerSec != null && Number.isFinite(r.tokensPerSec) && r.tokensPerSec > 0) {
          acc.tpsSum += r.tokensPerSec;
          acc.tpsCount += 1;
        }
        if (r.wordCount > 0) {
          acc.wordsSum += r.wordCount;
          acc.wordsCount += 1;
        }
      }

      if (judgeSummary) {
        const myNorm = normalizeModelMatchKey(modelId);
        if (myNorm) {
          const matchedRow = judgeSummary.rows.find((row) => {
            const rowNorm = normalizeModelMatchKey(row.model);
            return rowNorm === myNorm || rowNorm.includes(myNorm) || myNorm.includes(rowNorm);
          });
          if (matchedRow && matchedRow.maxScore > 0) {
            acc.judgePctSum += (matchedRow.overall / matchedRow.maxScore) * 100;
            acc.judgeScoresCount += 1;
          }
          if (topNorm && (topNorm === myNorm || topNorm.includes(myNorm) || myNorm.includes(topNorm))) {
            acc.judgeWins += 1;
          }
        }
      }
    }
  }

  const rows: BenchLeaderboardRow[] = Array.from(map.values()).map((a) => ({
    key: a.key,
    provider: a.provider,
    model: a.model,
    displayName: a.displayName,
    runs: a.runs,
    completed: a.completed,
    passRate: a.runs > 0 ? Math.round((a.completed / a.runs) * 100) : 0,
    avgLatencyMs: a.latencyCount > 0 ? a.latencySum / a.latencyCount : null,
    avgTtftMs: a.ttftCount > 0 ? a.ttftSum / a.ttftCount : null,
    avgTps: a.tpsCount > 0 ? a.tpsSum / a.tpsCount : null,
    avgWords: a.wordsCount > 0 ? Math.round(a.wordsSum / a.wordsCount) : null,
    judgeWins: a.judgeWins,
    judgeScoresCount: a.judgeScoresCount,
    avgJudgePct:
      a.judgeScoresCount > 0 ? Math.round((a.judgePctSum / a.judgeScoresCount) * 10) / 10 : null,
  }));

  // Rank: avg Judge % desc → Judge wins desc → pass rate desc → avg tok/s desc → avg latency asc
  return rows.sort((a, b) => {
    const aJudge = a.avgJudgePct ?? -1;
    const bJudge = b.avgJudgePct ?? -1;
    if (bJudge !== aJudge) return bJudge - aJudge;
    if (b.judgeWins !== a.judgeWins) return b.judgeWins - a.judgeWins;
    if (b.passRate !== a.passRate) return b.passRate - a.passRate;
    const aTps = a.avgTps ?? -1;
    const bTps = b.avgTps ?? -1;
    if (bTps !== aTps) return bTps - aTps;
    const aLat = a.avgLatencyMs ?? Infinity;
    const bLat = b.avgLatencyMs ?? Infinity;
    return aLat - bLat;
  });
}

/**
 * Combine multiple benchmark runs into a single RFC-4180 CSV export.
 */
export function buildAllBenchRunsCsv(runs: BenchRun[]): string {
  if (!Array.isArray(runs) || !runs.length) return "";
  const chunks: string[] = [];
  for (let i = 0; i < runs.length; i++) {
    const csv = buildBenchTelemetryCsv(runs[i]);
    const lines = csv.trimEnd().split("\r\n");
    if (i === 0) {
      chunks.push(...lines);
    } else {
      chunks.push(...lines.slice(1));
    }
  }
  return chunks.join("\r\n") + "\r\n";
}

export type BenchSortKey =
  | "order"
  | "latencyMs"
  | "ttftMs"
  | "tokensPerSec"
  | "thinkingTokens"
  | "outTokens"
  | "wordCount";

export type BenchSortDir = "asc" | "desc";

/**
 * Sort a benchmark run's telemetry rows by any metric column, always pinning
 * missing/null values to the bottom regardless of sort direction.
 */
export function sortBenchResults(
  results: BenchSlotResult[],
  key: BenchSortKey,
  dir: BenchSortDir
): BenchSlotResult[] {
  if (!Array.isArray(results) || results.length <= 1) return [...(results || [])];
  const metricOf = (r: BenchSlotResult): number | null => {
    switch (key) {
      case "order":
        return r.order;
      case "latencyMs":
        return r.latencyMs != null && Number.isFinite(r.latencyMs) && r.latencyMs > 0
          ? r.latencyMs
          : null;
      case "ttftMs": {
        const v = r.answerTtftMs ?? r.ttftMs;
        return v != null && Number.isFinite(v) && v > 0 ? v : null;
      }
      case "tokensPerSec":
        return r.tokensPerSec != null && Number.isFinite(r.tokensPerSec) && r.tokensPerSec > 0
          ? r.tokensPerSec
          : null;
      case "thinkingTokens":
        return r.thinkingTokens != null && Number.isFinite(r.thinkingTokens) && r.thinkingTokens > 0
          ? r.thinkingTokens
          : null;
      case "outTokens":
        return r.outTokens != null && Number.isFinite(r.outTokens) && r.outTokens > 0
          ? r.outTokens
          : null;
      case "wordCount":
        return r.wordCount > 0 ? r.wordCount : null;
    }
  };

  return [...results].sort((a, b) => {
    const av = metricOf(a);
    const bv = metricOf(b);
    if (av == null && bv == null) return a.order - b.order;
    if (av == null) return 1;
    if (bv == null) return -1;
    if (av !== bv) return dir === "asc" ? av - bv : bv - av;
    return a.order - b.order;
  });
}

export const BENCH_PRESETS_STORAGE_KEY = "mattchat.multiBench.presets.v1";
export const MAX_BENCH_PRESETS = 12;

export type BenchQueuePreset = {
  id: string;
  name: string;
  slots: BenchSlot[];
  savedIso: string;
};

export function serializeBenchPresets(presets: BenchQueuePreset[]): string {
  const safe = (Array.isArray(presets) ? presets : [])
    .slice(0, MAX_BENCH_PRESETS)
    .map((p, idx) => ({
      id: typeof p.id === "string" && p.id ? p.id : `preset-${idx + 1}`,
      name: (p.name || "").trim().slice(0, 48) || `Lineup ${idx + 1}`,
      savedIso: typeof p.savedIso === "string" ? p.savedIso : new Date().toISOString(),
      slots: (Array.isArray(p.slots) ? p.slots : []).slice(0, 6).map((s, sIdx) => ({
        id: s.id || `slot-${sIdx + 1}`,
        provider: isValidProvider(s.provider) ? s.provider : ("lmstudio" as ProviderId),
        model: typeof s.model === "string" ? s.model : "",
        baseUrl: typeof s.baseUrl === "string" ? s.baseUrl : "",
      })),
    }))
    .filter((p) => p.slots.length >= 2);
  return JSON.stringify(safe);
}

export function deserializeBenchPresets(raw: string | null | undefined): BenchQueuePreset[] {
  if (!raw || typeof raw !== "string") return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: BenchQueuePreset[] = [];
  for (let i = 0; i < parsed.length && out.length < MAX_BENCH_PRESETS; i++) {
    const item = parsed[i];
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const rawSlots = Array.isArray(obj.slots) ? obj.slots : [];
    const slots: BenchSlot[] = rawSlots
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === "object"))
      .slice(0, 6)
      .map((s, sIdx) => ({
        id: typeof s.id === "string" && s.id ? s.id : `slot-${sIdx + 1}`,
        provider: isValidProvider(s.provider) ? s.provider : "lmstudio",
        model: typeof s.model === "string" ? s.model : "",
        baseUrl: typeof s.baseUrl === "string" ? s.baseUrl : "",
      }));
    if (slots.length < 2) continue;
    out.push({
      id: typeof obj.id === "string" && obj.id ? obj.id : `preset-${i + 1}`,
      name:
        typeof obj.name === "string" && obj.name.trim()
          ? obj.name.trim().slice(0, 48)
          : `Lineup ${out.length + 1}`,
      savedIso:
        typeof obj.savedIso === "string" && obj.savedIso
          ? obj.savedIso
          : new Date().toISOString(),
      slots,
    });
  }
  return out;
}

export const MAX_BENCH_SUITE_PROMPTS = 20;

export type BenchEvalSuite = {
  id: string;
  name: string;
  description: string;
  prompts: string[];
};

export const BUILTIN_BENCH_SUITES: BenchEvalSuite[] = [
  {
    id: "reasoning-3",
    name: "Reasoning & Logic (3)",
    description: "Multi-step deduction, trade-off analysis, and edge-case reasoning.",
    prompts: [
      "A local server has 64 GB unified memory. Compare running one 70B Q4 model vs. two 14B Q8 models concurrently for a 10-person team. Give concrete latency, throughput, and failure-mode trade-offs.",
      "Three engineers each make one statement about a production outage: Alice says 'Bob deployed the bad config'; Bob says 'Charlie broke the cache'; Charlie says 'Bob is lying'. Exactly one engineer is telling the truth. Who caused the outage, and show your step-by-step proof.",
      "Design a concise rubric to evaluate whether an LLM answer is genuinely well-reasoned vs. confidently hallucinating. Include 3 concrete red flags.",
    ],
  },
  {
    id: "systems-code-3",
    name: "Systems & Code (3)",
    description: "SQLite/DuckDB architecture, TypeScript streaming, and debugging.",
    prompts: [
      "Compare PostgreSQL, SQLite, and DuckDB for a local-first analytics app. Give concrete trade-offs, failure modes, and a clear recommendation.",
      "Write a minimal, zero-dependency TypeScript function that parses an NDJSON stream chunk-by-chunk across arbitrary UTF-8 boundaries, handling malformed lines safely without crashing.",
      "Explain how KV-cache quantization affects reasoning quality vs. throughput in local LLMs, and when to turn it off.",
    ],
  },
  {
    id: "strategy-3",
    name: "Executive Strategy (3)",
    description: "Privacy-first AI rollout, risk matrix, and ROI framing.",
    prompts: [
      "Design a 30-day rollout plan for an organization adopting local open-weights AI while maintaining strict data privacy.",
      "Draft a crisp 1-page executive memo weighing local on-prem LLM inference vs. cloud APIs for sensitive customer support transcripts. Include a 4-row risk matrix.",
      "Create a 5-point checklist for auditing whether a team's AI workflow leaks proprietary data or credentials.",
    ],
  },
];

/**
 * Parse a raw multi-prompt suite string into clean prompts.
 * - If `---` separator lines exist, splits on `---` (preserving multi-line prompts).
 * - Otherwise splits on non-empty lines.
 * - Caps at MAX_BENCH_SUITE_PROMPTS (20) to prevent runaway overnight queues.
 */
export function parseBenchSuitePrompts(raw: string | null | undefined): string[] {
  if (!raw || typeof raw !== "string") return [];
  const normalized = raw.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const hasSeparator = /^\s*---+\s*$/m.test(normalized);
  const parts = hasSeparator
    ? normalized.split(/^\s*---+\s*$/m)
    : normalized.split("\n");

  return parts
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    .slice(0, MAX_BENCH_SUITE_PROMPTS);
}

/**
 * Filter saved benchmark runs by prompt text, model id/display name, or provider.
 */
export function filterBenchRuns(runs: BenchRun[], query: string): BenchRun[] {
  const q = (query || "").trim().toLowerCase();
  if (!q) return runs;
  return runs.filter((run) => {
    if ((run.prompt || "").toLowerCase().includes(q)) return true;
    for (const r of run.results) {
      if ((r.model || "").toLowerCase().includes(q)) return true;
      if ((displayModelName(r.model) || "").toLowerCase().includes(q)) return true;
      if ((r.provider || "").toLowerCase().includes(q)) return true;
      if ((PROVIDER_META[r.provider]?.shortName || "").toLowerCase().includes(q)) return true;
    }
    if (run.judge?.model && run.judge.model.toLowerCase().includes(q)) return true;
    return false;
  });
}

/**
 * Export full benchmark runs as a portable JSON bundle for team sharing / backup.
 */
export function serializeBenchRunsBundle(runs: BenchRun[], appVersion: string): string {
  return JSON.stringify(
    {
      format: "mattchat-bench-bundle",
      schemaVersion: 1,
      appVersion,
      exportedIso: new Date().toISOString(),
      runs: Array.isArray(runs) ? runs : [],
    },
    null,
    2
  );
}

/**
 * Safely parse and sanitize an imported JSON benchmark bundle (or raw BenchRun[]).
 * Reuses deserializeBenchState so interrupted/malformed records are recovered cleanly.
 */
export function parseBenchRunsBundle(raw: string | null | undefined): BenchRun[] {
  if (!raw || typeof raw !== "string") return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const candidateRuns = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as { runs?: unknown }).runs)
      ? (parsed as { runs: unknown[] }).runs
      : null;
  if (!candidateRuns || !candidateRuns.length) return [];

  const sanitized = deserializeBenchState(
    JSON.stringify({ slots: [], judgeCriteria: "", autoJudge: true, runs: candidateRuns })
  );
  return sanitized?.runs || [];
}

/**
 * Merge imported runs into existing runs, deduplicating by run.id and capping cleanly.
 */
export function mergeBenchRuns(existing: BenchRun[], incoming: BenchRun[]): BenchRun[] {
  const byId = new Map<string, BenchRun>();
  for (const r of existing) byId.set(r.id, r);
  for (const r of incoming) byId.set(r.id, r);
  return Array.from(byId.values()).slice(-MAX_PERSISTED_BENCH_RUNS);
}

/**
 * Non-destructively restore a deleted benchmark run at its original index
 * (deduplicating if already present).
 */
export function restoreBenchRunAt(
  runs: BenchRun[],
  run: BenchRun,
  index: number
): BenchRun[] {
  if (runs.some((r) => r.id === run.id)) return runs;
  const clamped = Math.max(0, Math.min(index, runs.length));
  const next = [...runs];
  next.splice(clamped, 0, run);
  return next.slice(-MAX_PERSISTED_BENCH_RUNS);
}

/**
 * Build a clean GitHub-Flavored Markdown table for the Cross-Run Model Leaderboard
 * so users can paste multi-prompt results into Slack, Notion, or PRs in 1 click.
 */
export function buildBenchLeaderboardMarkdown(runs: BenchRun[]): string {
  const board = computeBenchLeaderboard(runs);
  if (!board.length) return "";
  const lines = [
    `## MattChat Cross-Run Model Leaderboard (${runs.length} Runs)`,
    "",
    "| Rank | Model | Provider | Runs | Judge Avg | Wins | Pass Rate | Avg Time | Avg TTFT | Avg Speed |",
    "|---|---|---|---|---|---|---|---|---|---|",
  ];
  board.forEach((row, idx) => {
    const prov = PROVIDER_META[row.provider]?.shortName || row.provider;
    const judgeStr = row.avgJudgePct != null ? `${row.avgJudgePct.toFixed(1)}%` : "—";
    const winsStr = row.judgeWins > 0 ? String(row.judgeWins) : "—";
    lines.push(
      `| ${idx === 0 ? "★ #1" : `#${idx + 1}`} | \`${row.displayName}\` | ${prov} | ${row.completed}/${row.runs} | ${judgeStr} | ${winsStr} | ${row.passRate}% | ${fmtBenchMs(row.avgLatencyMs)} | ${fmtBenchMs(row.avgTtftMs)} | ${fmtBenchTps(row.avgTps)} |`
    );
  });
  return lines.join("\n") + "\n";
}

export type BenchParetoPoint = {
  key: string;
  displayName: string;
  tps: number;
  qualityPct: number;
  /** Normalized 0..100 coordinates inside the plot area */
  xPct: number;
  yPct: number;
  isPareto: boolean;
};

export type BenchParetoPlot = {
  points: BenchParetoPoint[];
  frontier: BenchParetoPoint[];
  minTps: number;
  maxTps: number;
  yAxisLabel: "Judge Avg %" | "Pass Rate %";
};

/**
 * Compute Speed (tok/s) vs. Quality (Judge Avg % when available, else Pass Rate %)
 * scatter coordinates and the Pareto-optimal frontier (models not dominated in both).
 */
export function computeBenchParetoPlot(
  rows: BenchLeaderboardRow[]
): BenchParetoPlot | null {
  if (!Array.isArray(rows) || rows.length < 2) return null;

  const hasJudge = rows.some((r) => r.avgJudgePct != null);
  const yAxisLabel = hasJudge ? "Judge Avg %" : "Pass Rate %";

  const valid = rows
    .filter((r) => r.avgTps != null && Number.isFinite(r.avgTps) && r.avgTps > 0)
    .map((r) => ({
      key: r.key,
      displayName: r.displayName,
      tps: r.avgTps as number,
      qualityPct: hasJudge ? (r.avgJudgePct ?? r.passRate) : r.passRate,
    }));

  if (valid.length < 2) return null;

  const minTps = Math.min(...valid.map((v) => v.tps));
  const maxTps = Math.max(...valid.map((v) => v.tps));
  const tpsSpan = Math.max(maxTps - minTps, 1);

  const points: BenchParetoPoint[] = valid.map((p) => {
    const dominated = valid.some(
      (other) =>
        other.key !== p.key &&
        other.tps >= p.tps &&
        other.qualityPct >= p.qualityPct &&
        (other.tps > p.tps || other.qualityPct > p.qualityPct)
    );
    return {
      ...p,
      xPct: maxTps === minTps ? 50 : Math.round(((p.tps - minTps) / tpsSpan) * 1000) / 10,
      yPct: Math.max(0, Math.min(100, Math.round(p.qualityPct * 10) / 10)),
      isPareto: !dominated,
    };
  });

  const frontier = points
    .filter((p) => p.isPareto)
    .sort((a, b) => a.tps - b.tps);

  return {
    points,
    frontier,
    minTps,
    maxTps,
    yAxisLabel,
  };
}

export const BENCH_CUSTOM_SUITE_STORAGE_KEY = "mattchat.multiBench.customSuite.v1";

function escHtml(s: string): string {
  return (s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Generate a self-contained, offline-ready dark-mode HTML executive report
 * containing the Cross-Run Model Leaderboard table and inline SVG Pareto chart.
 */
export function buildBenchLeaderboardHtml(
  runs: BenchRun[],
  appVersion: string
): string {
  const board = computeBenchLeaderboard(runs);
  if (!board.length) return "";
  const pareto = computeBenchParetoPlot(board);

  const tableRows = board
    .map((r, idx) => {
      const prov = PROVIDER_META[r.provider]?.shortName || r.provider;
      const judge = r.avgJudgePct != null ? `${r.avgJudgePct.toFixed(1)}%` : "—";
      const wins = r.judgeWins > 0 ? String(r.judgeWins) : "—";
      return `<tr><td><strong>${idx === 0 ? "★ #1" : `#${idx + 1}`}</strong></td><td><code>${escHtml(r.displayName)}</code></td><td>${escHtml(prov)}</td><td>${r.completed}/${r.runs}</td><td>${judge}</td><td>${wins}</td><td>${r.passRate}%</td><td>${escHtml(fmtBenchMs(r.avgLatencyMs))}</td><td>${escHtml(fmtBenchMs(r.avgTtftMs))}</td><td>${escHtml(fmtBenchTps(r.avgTps))}</td></tr>`;
    })
    .join("\n");

  const svgSection = pareto
    ? `<section class="card"><h2>Pareto Frontier · Speed (tok/s) vs. ${escHtml(pareto.yAxisLabel)}</h2><svg viewBox="0 0 640 190" style="width:100%;height:auto;max-height:220px;display:block">${
        pareto.frontier.length >= 2
          ? `<polyline fill="none" stroke="#4ade80" stroke-width="2" stroke-dasharray="5 3" points="${pareto.frontier
              .map((p) => `${(62 + (p.xPct / 100) * 535).toFixed(1)},${(155 - (p.yPct / 100) * 130).toFixed(1)}`)
              .join(" ")}" />`
          : ""
      }${pareto.points
        .map((p) => {
          const cx = 62 + (p.xPct / 100) * 535;
          const cy = 155 - (p.yPct / 100) * 130;
          return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${p.isPareto ? 6 : 4.5}" fill="${p.isPareto ? "#4ade80" : "#60a5fa"}" /><text x="${(cx + (cx > 500 ? -8 : 8)).toFixed(1)}" y="${(cy + 3).toFixed(1)}" text-anchor="${cx > 500 ? "end" : "start"}" font-size="11" fill="#e5e5e5">${escHtml(p.isPareto ? `★ ${p.displayName}` : p.displayName)}</text>`;
        })
        .join("")}</svg></section>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>MattChat v${escHtml(appVersion)} — Cross-Run Model Leaderboard</title>
<style>
  body { margin:0; padding:28px; background:#141312; color:#f4efe6; font-family:system-ui,-apple-system,sans-serif; }
  .wrap { max-width:1040px; margin:0 auto; display:flex; flex-direction:column; gap:18px; }
  h1 { margin:0; font-size:22px; }
  h2 { margin:0 0 10px; font-size:14px; color:#c8bfb3; text-transform:uppercase; letter-spacing:.05em; }
  .meta { color:#a89f93; font-size:13px; }
  .card { background:#1d1c1b; border:1px solid #35312c; border-radius:14px; padding:16px 18px; }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th, td { text-align:left; padding:8px 10px; border-bottom:1px solid #2c2824; }
  th { color:#a89f93; font-size:11px; text-transform:uppercase; letter-spacing:.05em; }
  code { font-family:ui-monospace,monospace; background:#262422; padding:2px 6px; border-radius:6px; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>MattChat Cross-Run Model Leaderboard</h1>
    <div class="meta">Version v${escHtml(appVersion)} · ${runs.length} Benchmark Runs · Exported ${escHtml(new Date().toISOString())}</div>
  </header>
  <section class="card">
    <h2>Ranked Model Telemetry</h2>
    <table>
      <thead><tr><th>Rank</th><th>Model</th><th>Provider</th><th>Runs</th><th>Judge Avg</th><th>Wins</th><th>Pass Rate</th><th>Avg Time</th><th>Avg TTFT</th><th>Avg Speed</th></tr></thead>
      <tbody>${tableRows}</tbody>
    </table>
  </section>
  ${svgSection}
</div>
</body>
</html>
`;
}



