import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { APP_VERSION } from "../src/lib/appMeta";
import {
  dataUrlToBase64,
  formatBytes,
  truncateText,
} from "../src/lib/attachments";
import {
  PERSONALITIES,
  composeSystemPrompt,
  resolvePersonalitySystem,
} from "../src/lib/personalities";
import {
  BUILTIN_BENCH_SUITES,
  MAX_BENCH_PRESETS,
  MAX_BENCH_SUITE_PROMPTS,
  MAX_PERSISTED_BENCH_RUNS,
  buildAllBenchRunsCsv,
  buildBenchComparativeMarkdown,
  buildBenchJudgeMessages,
  buildBenchLeaderboardHtml,
  buildBenchLeaderboardMarkdown,
  buildBenchTelemetryCsv,
  computeBenchHighlights,
  computeBenchLeaderboard,
  computeBenchParetoPlot,
  countWords,
  deserializeBenchPresets,
  deserializeBenchState,
  filterBenchRuns,
  findDuplicateBenchSlots,
  mergeBenchRuns,
  parseBenchJudgeSummary,
  parseBenchRunsBundle,
  parseBenchSuitePrompts,
  restoreBenchRunAt,
  serializeBenchPresets,
  serializeBenchRunsBundle,
  serializeBenchState,
  sortBenchResults,
  type BenchQueuePreset,
  type BenchRun,
  type BenchSlotResult,
} from "../src/lib/multiBench";
import {
  normalizeOpenAIBaseUrl,
  pickBestModel,
} from "../src/lib/providers";
import { markdownToHtml, sanitizeHtml } from "../src/lib/simpleMarkdown";
import {
  messagesToMarkdown,
  metricsToCsv,
  promptPreview,
  type QueryMetric,
} from "../src/lib/sessionMetrics";
import {
  contextCapNote,
  prepareMessagesForSpeed,
  resolveMaxTokens,
} from "../src/lib/speed";
import { getClientId, mattchatHeaders } from "../src/lib/clientId";
import { looksIncompleteStructuredAnswer } from "../src/lib/streamClient";
import { ThinkingSplitter } from "../src/lib/thinking";
import { computeTextDiff } from "../src/lib/textDiff";
import { durationBetween, formatDurationMs } from "../src/lib/time";
import {
  estimateTokens,
  formatTokPerSec,
  formatTokenCount,
  tokensPerSecond,
} from "../src/lib/tokens";
import {
  buildDebateArticleHtml,
  buildDebateArticleMarkdown,
  buildDebateTurnSystemPrompt,
  computeSpeedBasis,
  parseRefereeWinner,
} from "../src/lib/debate";

function makeResult(overrides: Partial<BenchSlotResult> = {}): BenchSlotResult {
  return {
    slotId: "s1",
    order: 1,
    provider: "lmstudio",
    model: "gemma-3-27b",
    label: "gemma-3-27b · LM Studio",
    status: "done",
    text: "Tacos win because of flavor versatility and portability.",
    thinking: "Comparing tacos vs burgers across flavor, texture, and variety.",
    latencyMs: 3200,
    ttftMs: 420,
    answerTtftMs: 900,
    outTokens: 120,
    thinkingTokens: 80,
    promptTokens: 40,
    totalTokens: 240,
    tokensPerSec: 62.5,
    wordCount: 9,
    charCount: 55,
    ...overrides,
  };
}

describe("multiBench persistence & hostile inputs", () => {
  it("recovers gracefully from null, empty, and corrupt JSON", () => {
    assert.equal(deserializeBenchState(null), null);
    assert.equal(deserializeBenchState(""), null);
    assert.equal(deserializeBenchState("{corrupt json!!!"), null);
    assert.equal(deserializeBenchState("12345"), null);
  });

  it("recovers interrupted running/queued slots after a page reload", () => {
    const run: BenchRun = {
      id: "run-1",
      prompt: "Compare SQLite vs DuckDB",
      startedIso: "2026-12-20T12:00:00.000Z",
      fastMode: false,
      results: [
        makeResult({ slotId: "s1", order: 1, status: "done" }),
        makeResult({ slotId: "s2", order: 2, status: "running", text: "" }),
        makeResult({ slotId: "s3", order: 3, status: "queued", text: "" }),
      ],
      judge: {
        provider: "lmstudio",
        model: "gemma-3-27b",
        label: "gemma-3-27b",
        status: "running",
        content: "",
        thinking: "",
      },
    };

    const raw = serializeBenchState({
      slots: [
        { id: "s1", provider: "lmstudio", model: "gemma-3-27b" },
        { id: "s2", provider: "lmstudio", model: "qwen2.5-32b" },
      ],
      judgeSource: { provider: "lmstudio", model: "gemma-3-27b" },
      judgeCriteria: "accuracy",
      autoJudge: true,
      runs: [run],
    });

    const restored = deserializeBenchState(raw);
    assert.ok(restored);
    assert.equal(restored.runs.length, 1);
    assert.equal(restored.runs[0].results[0].status, "done");
    assert.equal(restored.runs[0].results[1].status, "error");
    assert.match(restored.runs[0].results[1].error || "", /Interrupted/i);
    assert.equal(restored.runs[0].results[2].status, "error");
    assert.equal(restored.runs[0].judge?.status, "error");
  });

  it("caps persisted run count and clamps huge 100k-char responses", () => {
    const hugeText = "word ".repeat(25_000); // 125,000 chars
    const runs: BenchRun[] = Array.from({ length: 15 }, (_, i) => ({
      id: `run-${i}`,
      prompt: `Prompt ${i}`,
      startedIso: "2026-12-20T12:00:00.000Z",
      fastMode: true,
      results: [makeResult({ text: hugeText, thinking: hugeText })],
    }));

    const raw = serializeBenchState({
      slots: [],
      judgeCriteria: "",
      autoJudge: false,
      runs,
    });
    const restored = deserializeBenchState(raw);
    assert.ok(restored);
    assert.equal(restored.runs.length, MAX_PERSISTED_BENCH_RUNS);
    assert.ok(restored.runs[0].results[0].text.length < 33_000);
    assert.ok(restored.runs[0].results[0].thinking.length < 17_000);
  });
});

describe("multiBench highlights, markdown report & judge parser", () => {
  it("computes accurate standout highlights across 4 models", () => {
    const results = [
      makeResult({ slotId: "s1", order: 1, latencyMs: 1800, answerTtftMs: 250, tokensPerSec: 90, thinkingTokens: 20, wordCount: 120 }),
      makeResult({ slotId: "s2", order: 2, latencyMs: 6500, answerTtftMs: 1200, tokensPerSec: 45, thinkingTokens: 600, wordCount: 410 }),
      makeResult({ slotId: "s3", order: 3, latencyMs: 4200, answerTtftMs: 400, tokensPerSec: 70, thinkingTokens: 150, wordCount: 520 }),
      makeResult({ slotId: "s4", order: 4, status: "error", error: "Timeout", latencyMs: 100, wordCount: 0 }),
    ];

    const hl = computeBenchHighlights(results);
    assert.equal(hl.fastestTotalId, "s1");
    assert.equal(hl.fastestTtftId, "s1");
    assert.equal(hl.highestTpsId, "s1");
    assert.equal(hl.deepestThinkingId, "s2");
    assert.equal(hl.mostComprehensiveId, "s3");
  });

  it("parses Quality Judge Markdown scorecard table and ranks top model", () => {
    const md = [
      "## Executive Summary",
      "Qwen 3.8 led overall.",
      "",
      "| Model | Total Time | Speed | Time & Eff. (/10) | Thinking (/10) | Quality (/10) | Comprehensiveness (/10) | Overall (/40) |",
      "|---|---|---|---|---|---|---|---|",
      "| `gemma-3-27b` | 2.1s | 85 tok/s | 9 | 7 | 8 | 7 | **31/40** |",
      "| `qwen3.8-27b` | 4.8s | 55 tok/s | 8 | 9.5 | 9.5 | 9 | **36/40** |",
      "| `qwen2.5-32b` | 3.4s | 62 tok/s | 8 | 8 | 8.5 | 8.5 | 33/40 |",
    ].join("\n");

    const parsed = parseBenchJudgeSummary(md);
    assert.ok(parsed);
    assert.equal(parsed.topModel, "qwen3.8-27b");
    assert.equal(parsed.topScore, 36);
    assert.equal(parsed.maxScore, 40);
    assert.equal(parsed.rows.length, 3);
    assert.equal(parsed.rows[2].model, "gemma-3-27b");
  });

  it("returns null when judge output has no scorecard table", () => {
    assert.equal(parseBenchJudgeSummary("Just plain text verdict."), null);
    assert.equal(parseBenchJudgeSummary(""), null);
  });

  it("builds comparative markdown and truncates huge thinking traces for judge messages", () => {
    const run: BenchRun = {
      id: "r1",
      prompt: "Explain KV cache",
      startedIso: "2026-12-20T12:00:00.000Z",
      fastMode: false,
      results: [
        makeResult({ slotId: "s1", order: 1, thinking: "x".repeat(6000) }),
        makeResult({ slotId: "s2", order: 2, model: "qwen3.8-27b" }),
      ],
    };

    const md = buildBenchComparativeMarkdown(run);
    assert.match(md, /MattChat Multi-Model Serial Comparison Report/);
    assert.match(md, /qwen3\.8-27b/);

    const msgs = buildBenchJudgeMessages(run, "Focus on clarity");
    assert.equal(msgs.length, 2);
    assert.equal(msgs[0].role, "system");
    assert.match(String(msgs[1].content), /thinking trace truncated/);
    assert.equal(countWords("one two   three\nfour"), 4);
  });

  it("exports RFC-4180 CSV escaping commas, quotes, and newlines safely", () => {
    const run: BenchRun = {
      id: "r-csv",
      prompt: 'Compare "Tacos", Burgers\nand Pizza',
      startedIso: "2026-12-20T12:00:00.000Z",
      fastMode: false,
      results: [
        makeResult({ slotId: "s1", order: 1, error: 'Failed: "timeout", retry' }),
      ],
    };
    const csv = buildBenchTelemetryCsv(run);
    const lines = csv.trim().split("\r\n");
    assert.ok(lines[0].startsWith("run_id,started_iso,order,provider,model"));
    assert.match(csv, /"Failed: ""timeout"", retry"/);
    assert.match(csv, /"Compare ""Tacos"", Burgers\nand Pizza"/);
  });
});

describe("providers URL normalization & model selection", () => {
  it("normalizes bare host:port, collapses /v1/v1, and preserves Gemini path", () => {
    assert.equal(
      normalizeOpenAIBaseUrl("192.168.4.152:1234"),
      "http://192.168.4.152:1234/v1"
    );
    assert.equal(
      normalizeOpenAIBaseUrl("http://192.168.4.152:1234/v1/v1/"),
      "http://192.168.4.152:1234/v1"
    );
    assert.equal(
      normalizeOpenAIBaseUrl("https://generativelanguage.googleapis.com/v1beta/openai/"),
      "https://generativelanguage.googleapis.com/v1beta/openai"
    );
  });

  it("pins LM Studio to loaded model when load state is known", () => {
    const picked = pickBestModel({
      provider: "lmstudio",
      models: ["gemma-3-27b", "qwen3.8-27b"],
      loadedModels: ["qwen3.8-27b"],
      current: "gemma-3-27b",
    });
    assert.equal(picked, "qwen3.8-27b");
  });
});

describe("ThinkingSplitter streaming parser", () => {
  it("splits <think> tags cleanly across arbitrary chunk boundaries", () => {
    const splitter = new ThinkingSplitter();
    let thinking = "";
    let content = "";
    const chunks = ["<thi", "nk>step 1 ", "step 2</th", "ink>Final ", "answer."];
    for (const c of chunks) {
      const res = splitter.push(c);
      thinking += res.thinking;
      content += res.content;
    }
    const tail = splitter.flush();
    thinking += tail.thinking;
    content += tail.content;

    assert.equal(thinking.trim(), "step 1 step 2");
    assert.equal(content.trim(), "Final answer.");
  });
});

describe("multiBench duplicate detection & debate helpers", () => {
  it("detects duplicate provider+model pairs without flagging empty or distinct slots", () => {
    const dupes = findDuplicateBenchSlots([
      { id: "1", provider: "lmstudio", model: "org/gemma-3-27b" },
      { id: "2", provider: "lmstudio", model: "org/qwen3.8-27b" },
      { id: "3", provider: "lmstudio", model: "org/gemma-3-27b" },
      { id: "4", provider: "lmstudio", model: "" },
    ]);
    assert.deepEqual(dupes, ["gemma-3-27b"]);
  });

  it("computes objective speed winner between Side A and Side B", () => {
    const res = computeSpeedBasis(
      { label: "FastModel", durationMs: 1200, answerTtftMs: 200, tokensPerSec: 95 },
      { label: "SlowModel", durationMs: 4800, answerTtftMs: 900, tokensPerSec: 30 }
    );
    assert.equal(res.overallSpeedWinner, "a");
    assert.equal(res.durationWinner, "a");
    assert.equal(res.throughputWinner, "a");
  });

  it("parses AI Referee winner strings accurately", () => {
    assert.equal(parseRefereeWinner("Winner: Session A (gemma-3-27b)"), "a");
    assert.equal(parseRefereeWinner("**Winner:** Session B (`qwen3.8`)"), "b");
    assert.equal(parseRefereeWinner("Winner: Tie"), "tie");
    assert.equal(parseRefereeWinner("No verdict yet"), undefined);
  });
});

describe("simpleMarkdown & XSS sanitization", () => {
  it("renders non-alphanumeric fenced code blocks (c++, shell-script) and strikethrough", () => {
    const md = [
      "Check ~~old~~ **new** code:",
      "```c++ title=\"demo.cpp\"",
      "int main() { return 0; }",
      "```",
    ].join("\n");
    const html = markdownToHtml(md);
    assert.match(html, /<del>old<\/del>/);
    assert.match(html, /<pre class="md-code"><code class="language-c\+\+">/);
    assert.match(html, /int main\(\)/);
  });

  it("strips svg, math, srcdoc, vbscript, and slash-separated event handlers", () => {
    const hostile =
      '<svg/onload="alert(1)"><script>evil()</script><img src=x/onerror=alert(2)><a href="vbscript:msgbox(1)">bad</a><div srcdoc="<b>x</b>">ok</div>';
    const clean = sanitizeHtml(hostile);
    assert.doesNotMatch(clean, /<svg/i);
    assert.doesNotMatch(clean, /<script/i);
    assert.doesNotMatch(clean, /onerror/i);
    assert.doesNotMatch(clean, /onload/i);
    assert.doesNotMatch(clean, /vbscript:/i);
    assert.doesNotMatch(clean, /srcdoc/i);
    assert.match(clean, />ok</);
  });
});

describe("cross-run leaderboard, all-runs CSV, and version QC", () => {
  it("aggregates multiple runs into a ranked leaderboard and exports combined CSV", () => {
    const run1: BenchRun = {
      id: "r1",
      prompt: "Prompt 1",
      startedIso: "2026-12-20T12:00:00.000Z",
      fastMode: false,
      results: [
        makeResult({ slotId: "s1", model: "gemma-3-27b", latencyMs: 2000, tokensPerSec: 80 }),
        makeResult({ slotId: "s2", model: "qwen3.8-27b", latencyMs: 4000, tokensPerSec: 55 }),
      ],
      judge: {
        provider: "lmstudio",
        model: "judge-1",
        label: "judge-1",
        status: "done",
        content: [
          "| Model | Total Time | Speed | Overall |",
          "|---|---|---|---|",
          "| `gemma-3-27b` | 2s | 80 | 32/40 |",
          "| `qwen3.8-27b` | 4s | 55 | 38/40 |",
        ].join("\n"),
        thinking: "",
      },
    };
    const run2: BenchRun = {
      id: "r2",
      prompt: "Prompt 2",
      startedIso: "2026-12-20T12:05:00.000Z",
      fastMode: true,
      results: [
        makeResult({ slotId: "s1", model: "gemma-3-27b", latencyMs: 3000, tokensPerSec: 70 }),
        makeResult({ slotId: "s2", model: "qwen3.8-27b", status: "error", error: "Timeout", latencyMs: 0, tokensPerSec: null }),
      ],
    };

    assert.deepEqual(computeBenchLeaderboard([]), []);
    const board = computeBenchLeaderboard([run1, run2]);
    assert.equal(board.length, 2);
    assert.equal(board[0].model, "qwen3.8-27b");
    assert.equal(board[0].judgeWins, 1);
    assert.equal(board[0].avgJudgePct, 95);
    assert.equal(board[0].passRate, 50);
    assert.equal(board[1].model, "gemma-3-27b");
    assert.equal(board[1].passRate, 100);
    assert.equal(board[1].avgLatencyMs, 2500);

    const allCsv = buildAllBenchRunsCsv([run1, run2]);
    const lines = allCsv.trim().split("\r\n");
    assert.equal(lines.length, 5); // 1 header + 4 rows across 2 runs
    assert.equal(buildAllBenchRunsCsv([]), "");
  });

  it("keeps APP_VERSION in sync with package.json for Git/build QC", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
    assert.equal(APP_VERSION, pkg.version);
    assert.match(APP_VERSION, /^\d+\.\d+\.\d+$/);
  });
});

describe("sortable telemetry & saved queue presets", () => {
  it("sorts telemetry columns and always pins null/error rows to the bottom", () => {
    const rows = [
      makeResult({ slotId: "s1", order: 1, latencyMs: 4200, tokensPerSec: 40 }),
      makeResult({ slotId: "s2", order: 2, status: "error", latencyMs: undefined, tokensPerSec: null }),
      makeResult({ slotId: "s3", order: 3, latencyMs: 1500, tokensPerSec: 95 }),
    ];

    const byTimeAsc = sortBenchResults(rows, "latencyMs", "asc");
    assert.deepEqual(
      byTimeAsc.map((r) => r.slotId),
      ["s3", "s1", "s2"]
    );

    const bySpeedDesc = sortBenchResults(rows, "tokensPerSec", "desc");
    assert.deepEqual(
      bySpeedDesc.map((r) => r.slotId),
      ["s3", "s1", "s2"]
    );
  });

  it("serializes/deserializes queue presets safely with cap & corrupt JSON recovery", () => {
    assert.deepEqual(deserializeBenchPresets(null), []);
    assert.deepEqual(deserializeBenchPresets("{broken"), []);

    const presets: BenchQueuePreset[] = Array.from({ length: 20 }, (_, i) => ({
      id: `p-${i}`,
      name: `  Lineup ${i}  `,
      savedIso: "2026-12-20T12:00:00.000Z",
      slots: [
        { id: "a", provider: "lmstudio", model: "gemma-3-27b" },
        { id: "b", provider: "lmstudio", model: "qwen3.8-27b" },
      ],
    }));

    const restored = deserializeBenchPresets(serializeBenchPresets(presets));
    assert.equal(restored.length, MAX_BENCH_PRESETS);
    assert.equal(restored[0].name, "Lineup 0");
    assert.equal(restored[0].slots.length, 2);
  });
});

describe("sessionMetrics export & 10k-row stress torture tests", () => {
  it("escapes CSV cells and trailing notes cleanly in metricsToCsv", () => {
    const row: QueryMetric = {
      sessionId: "sess-1",
      queryId: "q-1",
      timestampIso: "2026-12-20T12:00:00.000Z",
      mode: "single",
      pane: "a",
      provider: "lmstudio",
      model: "gemma-3-27b",
      label: "Source A",
      personality: "default",
      promptPreview: 'Say "hi", world\nnow',
      promptChars: 18,
      responseChars: 42,
      thinkingChars: 10,
      latencyMs: 1200,
      ttftMs: 150,
      answerTtftMs: 220,
      promptTokens: 12,
      completionTokens: 25,
      totalTokens: 37,
      reasoningTokens: 5,
      error: "",
    };
    const csv = metricsToCsv([row], {
      sessionNote: 'Note with, "quotes"',
      abQualityNote: "Side A faster",
    });
    assert.match(csv, /"Say ""hi"", world\nnow"/);
    assert.match(csv, /session_comment,"Note with, ""quotes"""/);
    assert.match(csv, /ab_quality,Side A faster/);
  });

  it("renders transcript markdown across user, assistant, ab, and promptPreview truncation", () => {
    const md = messagesToMarkdown([
      { kind: "user", content: "Hello", attachmentNames: ["spec.pdf"] },
      { kind: "assistant", content: "Hi!", sourceLabel: "Gemma", thinking: "plan" },
      {
        kind: "ab",
        prompt: "Compare",
        winner: "a",
        a: { label: "A", text: "Answer A", latencyMs: 500 },
        b: { label: "B", text: "Answer B", latencyMs: 900 },
      },
    ]);
    assert.match(md, /Attachments: spec\.pdf/);
    assert.match(md, /<details><summary>Thinking<\/summary>/);
    assert.match(md, /\*\*Winner:\*\* Side A/);
    assert.equal(promptPreview("a".repeat(200), 10), "aaaaaaaaaa…");
  });

  it("handles 10,000 benchmark results in computeBenchLeaderboard quickly without throwing", () => {
    const bigRuns: BenchRun[] = Array.from({ length: 2500 }, (_, i) => ({
      id: `stress-${i}`,
      prompt: `Stress prompt ${i}`,
      startedIso: "2026-12-20T12:00:00.000Z",
      fastMode: true,
      results: [
        makeResult({ slotId: "s1", model: "model-1", latencyMs: 1000 + (i % 50), tokensPerSec: 80 }),
        makeResult({ slotId: "s2", model: "model-2", latencyMs: 2000 + (i % 50), tokensPerSec: 60 }),
        makeResult({ slotId: "s3", model: "model-3", latencyMs: 3000 + (i % 50), tokensPerSec: 40 }),
        makeResult({ slotId: "s4", model: "model-4", latencyMs: 4000 + (i % 50), tokensPerSec: 20 }),
      ],
    }));
    const t0 = performance.now();
    const board = computeBenchLeaderboard(bigRuns);
    const elapsedMs = performance.now() - t0;
    assert.equal(board.length, 4);
    assert.equal(board[0].runs, 2500);
    assert.ok(elapsedMs < 500, `Expected <500ms, got ${elapsedMs}ms`);
  });
});

describe("multi-prompt eval suites parser", () => {
  it("parses newline-delimited and --- block-delimited prompts with cap & empty safety", () => {
    assert.deepEqual(parseBenchSuitePrompts(""), []);
    assert.deepEqual(parseBenchSuitePrompts("   \n\n  "), []);

    const byLine = parseBenchSuitePrompts("Prompt 1\n\nPrompt 2\n  Prompt 3  ");
    assert.deepEqual(byLine, ["Prompt 1", "Prompt 2", "Prompt 3"]);

    const byDash = parseBenchSuitePrompts("Line 1A\nLine 1B\n---\nPrompt 2\n---\n\nPrompt 3");
    assert.deepEqual(byDash, ["Line 1A\nLine 1B", "Prompt 2", "Prompt 3"]);

    const huge = Array.from({ length: 40 }, (_, i) => `P${i}`).join("\n");
    assert.equal(parseBenchSuitePrompts(huge).length, MAX_BENCH_SUITE_PROMPTS);
    assert.ok(BUILTIN_BENCH_SUITES.length >= 3);
    for (const s of BUILTIN_BENCH_SUITES) {
      assert.ok(s.prompts.length >= 3);
    }
  });
});

describe("benchmark run filtering & JSON bundle import/export", () => {
  it("filters runs by prompt, model name, or provider case-insensitively", () => {
    const r1: BenchRun = {
      id: "f1",
      prompt: "Compare DuckDB vs SQLite",
      startedIso: "2026-12-20T12:00:00.000Z",
      fastMode: true,
      results: [makeResult({ model: "org/gemma-3-27b", provider: "lmstudio" })],
    };
    const r2: BenchRun = {
      id: "f2",
      prompt: "Write a Python scraper",
      startedIso: "2026-12-20T12:05:00.000Z",
      fastMode: false,
      results: [makeResult({ model: "gpt-4o", provider: "openai" })],
    };

    assert.equal(filterBenchRuns([r1, r2], "").length, 2);
    assert.deepEqual(filterBenchRuns([r1, r2], "duckdb").map((r) => r.id), ["f1"]);
    assert.deepEqual(filterBenchRuns([r1, r2], "OpenAI").map((r) => r.id), ["f2"]);
    assert.deepEqual(filterBenchRuns([r1, r2], "nonexistent-xyz"), []);
  });

  it("round-trips JSON bundles, rejects corrupt payloads, and deduplicates merges", () => {
    assert.deepEqual(parseBenchRunsBundle("{not json"), []);
    assert.deepEqual(parseBenchRunsBundle('{"runs":[]}'), []);

    const r1: BenchRun = {
      id: "b1",
      prompt: "Prompt 1",
      startedIso: "2026-12-20T12:00:00.000Z",
      fastMode: true,
      results: [makeResult({ model: "gemma-3-27b" })],
    };
    const r2: BenchRun = {
      id: "b2",
      prompt: "Prompt 2",
      startedIso: "2026-12-20T12:05:00.000Z",
      fastMode: false,
      results: [makeResult({ model: "qwen3.8-27b" })],
    };

    const raw = serializeBenchRunsBundle([r1, r2], APP_VERSION);
    const parsed = parseBenchRunsBundle(raw);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].id, "b1");

    const merged = mergeBenchRuns([r1], [r1, r2]);
    assert.deepEqual(merged.map((r) => r.id), ["b1", "b2"]);
  });
});

describe("speed token budgets, clinical time & token telemetry", () => {
  it("injects /no_think for Qwen in fast mode and preserves messages in thinking mode", () => {
    const fastMsgs = prepareMessagesForSpeed(
      [{ role: "user", content: "Explain Raft" }],
      { provider: "lmstudio", model: "qwen3.5-27b", enableThinking: false }
    );
    assert.equal(fastMsgs[0].role, "system");
    assert.match(String(fastMsgs[1].content), /\/no_think/);

    const thinkMsgs = prepareMessagesForSpeed(
      [{ role: "user", content: "Explain Raft" }],
      { provider: "lmstudio", model: "qwen3.5-27b", enableThinking: true }
    );
    assert.equal(thinkMsgs.length, 1);
    assert.equal(thinkMsgs[0].content, "Explain Raft");
  });

  it("upgrades stale 1024 maxTokens floor and clamps to LM Studio loaded context", () => {
    const upgraded = resolveMaxTokens({
      provider: "lmstudio",
      model: "gemma-3-27b",
      maxTokens: 1024,
      enableThinking: false,
    });
    assert.equal(upgraded, 8192);

    const capped = resolveMaxTokens(
      { provider: "lmstudio", model: "gemma-3-27b", maxTokens: 16384 },
      { loadedContextLength: 8192 }
    );
    assert.ok(capped < 8192 && capped >= 256);
    assert.match(contextCapNote(16384, capped, 8192) || "", /Capped max_tokens/);
    assert.equal(contextCapNote(4096, 4096, 8192), undefined);
  });

  it("formats clinical durations, token counts, and throughput safely on edge inputs", () => {
    assert.equal(formatDurationMs(null), "—");
    assert.equal(formatDurationMs(450), "450 ms");
    assert.equal(formatDurationMs(1250), "1.250 s");
    assert.equal(durationBetween("2026-12-20T00:00:00.000Z", "2026-12-20T00:00:02.500Z"), 2500);
    assert.equal(durationBetween("bad-iso", "2026-12-20T00:00:02.500Z"), null);

    assert.equal(estimateTokens(""), 0);
    assert.ok(estimateTokens("Hello world from MattChat") >= 5);
    assert.equal(formatTokenCount(950), "950");
    assert.equal(formatTokenCount(1460), "1.5k");
    assert.equal(formatTokenCount(1_250_000), "1.25M");
    assert.equal(formatTokPerSec(0), "—");
    assert.equal(formatTokPerSec(84.2), "84 tok/s");
    assert.equal(tokensPerSecond(100, 2000), 50);
  });
});

describe("textDiff response comparison engine", () => {
  it("computes exact LCS line diff and similarity % across empty, identical, and diverged outputs", () => {
    const empty = computeTextDiff("", "");
    assert.equal(empty.similarityPct, 100);
    assert.equal(empty.lines.length, 0);

    const same = computeTextDiff("line 1\nline 2", "line 1\nline 2");
    assert.equal(same.similarityPct, 100);
    assert.equal(same.addedCount, 0);
    assert.equal(same.removedCount, 0);

    const diff = computeTextDiff("alpha\nbeta\ngamma", "alpha\nbeta2\ngamma\ndelta");
    assert.equal(diff.sameCount, 2);
    assert.equal(diff.removedCount, 1);
    assert.equal(diff.addedCount, 2);
    assert.equal(diff.similarityPct, 40);
  });

  it("handles huge 5,000-line payloads via O(N) fallback without stalling", () => {
    const a = Array.from({ length: 5000 }, (_, i) => `row-${i}`).join("\n");
    const b = Array.from({ length: 5000 }, (_, i) => (i % 10 === 0 ? `changed-${i}` : `row-${i}`)).join("\n");
    const t0 = performance.now();
    const res = computeTextDiff(a, b);
    const ms = performance.now() - t0;
    assert.equal(res.sameCount, 4500);
    assert.equal(res.addedCount, 500);
    assert.equal(res.removedCount, 500);
    assert.ok(ms < 250, `Expected <250ms, got ${ms}ms`);
  });
});

describe("undo delete restore & leaderboard markdown export", () => {
  it("restores a deleted run at its exact original index without duplicating", () => {
    const r1: BenchRun = { id: "u1", prompt: "P1", startedIso: "2026-12-20T12:00:00Z", fastMode: true, results: [makeResult()] };
    const r2: BenchRun = { id: "u2", prompt: "P2", startedIso: "2026-12-20T12:01:00Z", fastMode: true, results: [makeResult()] };
    const r3: BenchRun = { id: "u3", prompt: "P3", startedIso: "2026-12-20T12:02:00Z", fastMode: true, results: [makeResult()] };

    const afterDelete = [r1, r3];
    const restored = restoreBenchRunAt(afterDelete, r2, 1);
    assert.deepEqual(restored.map((r) => r.id), ["u1", "u2", "u3"]);
    // Calling restore again should be idempotent (no duplicates)
    assert.deepEqual(restoreBenchRunAt(restored, r2, 1).map((r) => r.id), ["u1", "u2", "u3"]);
  });

  it("builds a GFM Markdown table for the Cross-Run Leaderboard", () => {
    assert.equal(buildBenchLeaderboardMarkdown([]), "");
    const r1: BenchRun = {
      id: "m1",
      prompt: "P1",
      startedIso: "2026-12-20T12:00:00Z",
      fastMode: true,
      results: [makeResult({ model: "gemma-3-27b", latencyMs: 1800, tokensPerSec: 88 })],
    };
    const md = buildBenchLeaderboardMarkdown([r1]);
    assert.match(md, /## MattChat Cross-Run Model Leaderboard \(1 Runs\)/);
    assert.match(md, /\| ★ #1 \| `gemma-3-27b` \|/);
  });
});

describe("personalities & attachments pure helpers", () => {
  it("resolves none, custom, random_each, and fixed personalities cleanly", () => {
    assert.ok(PERSONALITIES.length >= 10);
    assert.equal(resolvePersonalitySystem("none").system, "");
    const custom = resolvePersonalitySystem("custom", "Donald Trump");
    assert.equal(custom.id, "custom");
    assert.equal(custom.name, "Donald Trump");
    assert.match(custom.system, /Fully embody "Donald Trump"/);
    assert.match(custom.system, /Never break character/);

    const rand = resolvePersonalitySystem("random_each");
    assert.ok(rand.system.length > 10);

    const composed = composeSystemPrompt("Base rule.", "engineer");
    assert.match(composed.system, /Base rule\./);
    assert.match(composed.system, /Senior engineer/);
  });

  it("formats attachment byte sizes, truncates long text, and strips dataUrl prefixes", () => {
    assert.equal(formatBytes(512), "512 B");
    assert.equal(formatBytes(2048), "2.0 KB");
    assert.equal(formatBytes(3 * 1024 * 1024), "3.0 MB");

    const short = truncateText("hello", 10);
    assert.equal(short.truncated, false);
    assert.equal(short.text, "hello");

    const long = truncateText("x".repeat(50), 10);
    assert.equal(long.truncated, true);
    assert.match(long.text, /40 characters omitted/);

    assert.equal(dataUrlToBase64("data:audio/wav;base64,QUJD"), "QUJD");
    assert.equal(dataUrlToBase64("RAWBASE64"), "RAWBASE64");
  });
});

describe("Pareto Speed-vs-Quality frontier plot", () => {
  it("identifies Pareto-optimal models and excludes dominated models from frontier", () => {
    assert.equal(computeBenchParetoPlot([]), null);

    const plot = computeBenchParetoPlot([
      {
        key: "lmstudio::fast",
        provider: "lmstudio",
        model: "fast",
        displayName: "fast",
        runs: 2,
        completed: 2,
        passRate: 100,
        avgLatencyMs: 1200,
        avgTtftMs: 150,
        avgTps: 110,
        avgWords: 120,
        judgeWins: 0,
        judgeScoresCount: 2,
        avgJudgePct: 80,
      },
      {
        key: "lmstudio::smart",
        provider: "lmstudio",
        model: "smart",
        displayName: "smart",
        runs: 2,
        completed: 2,
        passRate: 100,
        avgLatencyMs: 3200,
        avgTtftMs: 400,
        avgTps: 55,
        avgWords: 280,
        judgeWins: 2,
        judgeScoresCount: 2,
        avgJudgePct: 95,
      },
      {
        key: "lmstudio::dominated",
        provider: "lmstudio",
        model: "dominated",
        displayName: "dominated",
        runs: 2,
        completed: 2,
        passRate: 100,
        avgLatencyMs: 4500,
        avgTtftMs: 600,
        avgTps: 40,
        avgWords: 200,
        judgeWins: 0,
        judgeScoresCount: 2,
        avgJudgePct: 75,
      },
    ]);

    assert.ok(plot);
    assert.equal(plot.yAxisLabel, "Judge Avg %");
    assert.deepEqual(
      plot.frontier.map((p) => p.displayName),
      ["smart", "fast"]
    );
    assert.equal(plot.points.find((p) => p.displayName === "dominated")?.isPareto, false);
  });

  it("generates a self-contained HTML Leaderboard report with XSS escaping", () => {
    assert.equal(buildBenchLeaderboardHtml([], APP_VERSION), "");
    const r1: BenchRun = {
      id: "h1",
      prompt: "Test",
      startedIso: "2026-12-20T12:00:00Z",
      fastMode: true,
      results: [
        makeResult({ model: "<img onerror=alert(1)>", tokensPerSec: 90 }),
        makeResult({ slotId: "s2", model: "qwen3.8-27b", tokensPerSec: 60 }),
      ],
    };
    const html = buildBenchLeaderboardHtml([r1], APP_VERSION);
    assert.match(html, /<!doctype html>/i);
    assert.match(html, new RegExp(`v${APP_VERSION.replace(/\./g, "\\.")}`));
    assert.doesNotMatch(html, /<img onerror=/);
    assert.match(html, /&lt;img onerror=alert\(1\)&gt;/);
    assert.match(html, /<svg viewBox="0 0 640 190"/);
  });
});

describe("streamClient truncation detector & clientId headers", () => {
  it("detects missing high-numbered sections and mid-sentence cutoffs in multi-part answers", () => {
    const prompt = [
      "1. Summarize architecture",
      "2. List failure modes",
      "3. Provide migration plan",
      "4. Give final recommendation",
    ].join("\n");

    const truncated =
      "1. Architecture summary: " +
      "detail ".repeat(80) +
      "\n2. Failure modes: " +
      "risk ".repeat(40);
    assert.equal(looksIncompleteStructuredAnswer(prompt, truncated), true);

    const complete =
      "1. Architecture summary: " +
      "detail ".repeat(80) +
      "\n2. Failure modes: none critical.\n3. Migration plan: phased rollout.\n4. Recommendation: proceed with local LM Studio.";
    assert.equal(looksIncompleteStructuredAnswer(prompt, complete), false);

    // Short responses are never flagged
    assert.equal(looksIncompleteStructuredAnswer(prompt, "Short answer."), false);
  });

  it("returns stable SSR fallback client id and merges custom request headers", () => {
    assert.equal(getClientId(), "ssr");
    const headers = mattchatHeaders({ "Content-Type": "application/json" });
    assert.equal(headers["X-MattChat-Client-Id"], "ssr");
    assert.equal(headers["Content-Type"], "application/json");
  });
});

describe("debate custom personas, inviolable stances & 10-round pacing", () => {
  it("enforces anti-consensus inviolable conviction and round progression across 10 rounds", () => {
    const r1 = buildDebateTurnSystemPrompt({
      speaker: "a",
      selfPersonaName: "Donald Trump",
      opponentPersonaName: "Kamala Harris",
      baseSystem: 'ROLE & IDENTITY: Fully embody "Donald Trump".',
      topic: "Capitalism vs. Communism",
      selfStance: "Uncompromising free-market capitalist — private enterprise is non-negotiable",
      opponentStance: "Committed socialist — collective ownership first",
      conviction: "inviolable",
      roundNumber: 1,
      totalRounds: 10,
    });
    assert.match(r1, /Donald Trump \(Side A\)/);
    assert.match(r1, /against Kamala Harris \(Side B\)/);
    assert.match(r1, /INVIOLABLE — NO CONSENSUS/);
    assert.match(r1, /NEVER fold into polite consensus/);
    assert.match(r1, /Round 1 of 10/);
    assert.match(r1, /OPENING ROUND/);

    const r5 = buildDebateTurnSystemPrompt({
      speaker: "b",
      selfPersonaName: "Kamala Harris",
      opponentPersonaName: "Donald Trump",
      baseSystem: "",
      topic: "Capitalism vs. Communism",
      selfStance: "Uncompromising socialist",
      conviction: "inviolable",
      roundNumber: 5,
      totalRounds: 10,
    });
    assert.match(r5, /MID-DEBATE ESCALATION \(Round 5\/10\)/);
    assert.match(r5, /FRESH angle/);

    const r10 = buildDebateTurnSystemPrompt({
      speaker: "a",
      selfPersonaName: "Donald Trump",
      opponentPersonaName: "Kamala Harris",
      baseSystem: "",
      topic: "Capitalism vs. Communism",
      conviction: "inviolable",
      roundNumber: 10,
      totalRounds: 10,
    });
    assert.match(r10, /FINAL CLOSING ROUND/);
  });

  it("publishes editorial HTML & Markdown debate articles with judgment, transcript, and XSS safety", () => {
    const opts = {
      topic: "Capitalism vs. Communism <script>evil()</script>",
      appVersion: APP_VERSION,
      convictionLabel: "Inviolable (No Consensus)",
      sideA: {
        personaName: "Donald Trump",
        model: "qwen2.5-32b-instruct",
        provider: "LM Studio",
        stance: "Never surrender free enterprise.",
      },
      sideB: {
        personaName: "Kamala Harris",
        model: "gemma-3-27b",
        provider: "LM Studio",
        stance: "Never surrender equity & public investment.",
      },
      turns: [
        {
          turn: 1,
          speaker: "a" as const,
          personaName: "Donald Trump",
          model: "qwen2.5-32b-instruct",
          content: "Markets build prosperity.",
          durationMs: 2200,
          tokensPerSec: 65,
        },
        {
          turn: 2,
          speaker: "b" as const,
          personaName: "Kamala Harris",
          model: "gemma-3-27b",
          content: "Public investment protects working families.",
          durationMs: 1900,
          tokensPerSec: 72,
        },
      ],
      verdict: {
        model: "qwen3.8-27b",
        winner: "a" as const,
        content: "**Winner:** Session A (Donald Trump)\n\nStrong opening thesis.",
        durationMs: 3100,
      },
    };

    const md = buildDebateArticleMarkdown(opts);
    assert.match(md, /## Official Debate Judgment/);
    assert.match(md, /## Full Debate Transcript/);
    assert.match(md, /Round 1 — Donald Trump/);
    assert.match(md, /Round 1 — Kamala Harris/);

    const html = buildDebateArticleHtml(opts);
    assert.match(html, /<!doctype html>/i);
    assert.doesNotMatch(html, /<script>evil\(\)<\/script>/);
    assert.match(html, /Official Debate Judgment/);
    assert.match(html, /Full Debate Transcript/);
    assert.match(html, /gemma-3-27b/);
    assert.match(html, /@media print/);
  });
});
