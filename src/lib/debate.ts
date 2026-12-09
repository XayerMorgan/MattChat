/** Debate & A/B aggregation, speed-basis calculation, and AI Referee helpers. */

import type { ChatMessage } from "./providers";

export type DebateSideMeta = {
  provider: string;
  model: string;
  personality: string;
  label: string;
};

export type SideTokenStats = {
  outTokens?: number | null;
  thinkingTokens?: number | null;
  promptTokens?: number | null;
  totalTokens?: number | null;
  tokensPerSec?: number | null;
  exact?: boolean;
};

export type SessionSideTokenTotals = {
  out: number;
  thinking: number;
  total: number;
  queries: number;
};

export type SpeedMetricInput = {
  label: string;
  durationMs?: number | null;
  ttftMs?: number | null;
  answerTtftMs?: number | null;
  tokensPerSec?: number | null;
};

export type SpeedBasisResult = {
  durationWinner?: "a" | "b" | "tie";
  durationSummary?: string;
  answerTtftWinner?: "a" | "b" | "tie";
  answerTtftSummary?: string;
  throughputWinner?: "a" | "b" | "tie";
  throughputSummary?: string;
  overallSpeedWinner?: "a" | "b" | "tie";
  overallSummary: string;
};

function fmtMs(ms?: number | null): string {
  if (ms == null) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(3)} s`;
}

function fmtTok(n?: number | null): string {
  if (n == null) return "—";
  return n.toLocaleString();
}

/**
 * Compute an objective speed & efficiency comparison between Side A and Side B
 * with explicit numeric deltas so the user can see the exact basis.
 */
export function computeSpeedBasis(
  a: SpeedMetricInput,
  b: SpeedMetricInput
): SpeedBasisResult {
  let durationWinner: "a" | "b" | "tie" | undefined;
  let durationSummary: string | undefined;
  if (a.durationMs != null && b.durationMs != null) {
    const diff = Math.abs(a.durationMs - b.durationMs);
    if (diff < 50) {
      durationWinner = "tie";
      durationSummary = `Tie (${fmtMs(a.durationMs)} vs ${fmtMs(b.durationMs)})`;
    } else if (a.durationMs < b.durationMs) {
      durationWinner = "a";
      durationSummary = `Side A (${a.label}) faster by ${fmtMs(diff)} (${fmtMs(a.durationMs)} vs ${fmtMs(b.durationMs)})`;
    } else {
      durationWinner = "b";
      durationSummary = `Side B (${b.label}) faster by ${fmtMs(diff)} (${fmtMs(b.durationMs)} vs ${fmtMs(a.durationMs)})`;
    }
  }

  let answerTtftWinner: "a" | "b" | "tie" | undefined;
  let answerTtftSummary: string | undefined;
  const aAns = a.answerTtftMs ?? a.ttftMs;
  const bAns = b.answerTtftMs ?? b.ttftMs;
  if (aAns != null && bAns != null) {
    const diff = Math.abs(aAns - bAns);
    if (diff < 25) {
      answerTtftWinner = "tie";
      answerTtftSummary = `Tie (${fmtMs(aAns)} vs ${fmtMs(bAns)})`;
    } else if (aAns < bAns) {
      answerTtftWinner = "a";
      answerTtftSummary = `Side A (${a.label}) faster by ${fmtMs(diff)} (${fmtMs(aAns)} vs ${fmtMs(bAns)})`;
    } else {
      answerTtftWinner = "b";
      answerTtftSummary = `Side B (${b.label}) faster by ${fmtMs(diff)} (${fmtMs(bAns)} vs ${fmtMs(aAns)})`;
    }
  }

  let throughputWinner: "a" | "b" | "tie" | undefined;
  let throughputSummary: string | undefined;
  if (a.tokensPerSec != null && b.tokensPerSec != null && a.tokensPerSec > 0 && b.tokensPerSec > 0) {
    const diff = Math.abs(a.tokensPerSec - b.tokensPerSec);
    if (diff < 1) {
      throughputWinner = "tie";
      throughputSummary = `Tie (${Math.round(a.tokensPerSec)} vs ${Math.round(b.tokensPerSec)} tok/s)`;
    } else if (a.tokensPerSec > b.tokensPerSec) {
      throughputWinner = "a";
      throughputSummary = `Side A (${a.label}) +${Math.round(diff)} tok/s (${Math.round(a.tokensPerSec)} vs ${Math.round(b.tokensPerSec)} tok/s)`;
    } else {
      throughputWinner = "b";
      throughputSummary = `Side B (${b.label}) +${Math.round(diff)} tok/s (${Math.round(b.tokensPerSec)} vs ${Math.round(a.tokensPerSec)} tok/s)`;
    }
  }

  let overallSpeedWinner: "a" | "b" | "tie" | undefined = durationWinner;
  if (!overallSpeedWinner) overallSpeedWinner = answerTtftWinner;
  if (!overallSpeedWinner) overallSpeedWinner = throughputWinner;

  const overallSummary =
    durationSummary ||
    answerTtftSummary ||
    throughputSummary ||
    "Waiting for both sides to finish timing.";

  return {
    durationWinner,
    durationSummary,
    answerTtftWinner,
    answerTtftSummary,
    throughputWinner,
    throughputSummary,
    overallSpeedWinner,
    overallSummary,
  };
}

export type DebateTurnInput = {
  turn: number;
  speaker: "a" | "b";
  label: string;
  model?: string;
  content: string;
  thinking?: string;
  error?: string;
  tokens?: SideTokenStats;
  timing?: {
    startIso?: string;
    endIso?: string;
    durationMs?: number;
    ttftMs?: number | null;
    answerTtftMs?: number | null;
  };
};

export type DebateRefereeVerdictInput = {
  sourceLabel: string;
  model: string;
  criteria?: string;
  winner?: "a" | "b" | "tie";
  content: string;
  thinking?: string;
  error?: string;
  timing?: {
    durationMs?: number;
    ttftMs?: number | null;
  };
};

export type AggregateDebateOptions = {
  sessionId?: string;
  topic?: string;
  sideA: DebateSideMeta;
  sideB: DebateSideMeta;
  turns: DebateTurnInput[];
  sessionTotals?: {
    a: SessionSideTokenTotals;
    b: SessionSideTokenTotals;
  };
  verdict?: DebateRefereeVerdictInput | null;
};

/**
 * Aggregate an entire A↔B debate session into a single consolidated two-stack Markdown report:
 * Stack 1: Technical Data & Token Telemetry
 * Stack 2: Actual Output & Assessment
 */
export function aggregateDebateMarkdown(opts: AggregateDebateOptions): string {
  const out: string[] = [];
  const completedTurns = opts.turns.filter(
    (t) => !t.error && Boolean(t.content.trim())
  );

  const turnsA = completedTurns.filter((t) => t.speaker === "a");
  const turnsB = completedTurns.filter((t) => t.speaker === "b");

  const sumDuration = (list: DebateTurnInput[]) =>
    list.reduce((acc, t) => acc + (t.timing?.durationMs ?? 0), 0);
  const avgDuration = (list: DebateTurnInput[]) => {
    const valid = list.filter((t) => t.timing?.durationMs != null);
    if (!valid.length) return null;
    return Math.round(
      valid.reduce((acc, t) => acc + (t.timing?.durationMs ?? 0), 0) / valid.length
    );
  };
  const avgAnsTtft = (list: DebateTurnInput[]) => {
    const valid = list.filter(
      (t) => (t.timing?.answerTtftMs ?? t.timing?.ttftMs) != null
    );
    if (!valid.length) return null;
    return Math.round(
      valid.reduce(
        (acc, t) => acc + ((t.timing?.answerTtftMs ?? t.timing?.ttftMs) ?? 0),
        0
      ) / valid.length
    );
  };
  const sumOutTok = (list: DebateTurnInput[]) =>
    list.reduce((acc, t) => acc + (t.tokens?.outTokens ?? 0), 0);
  const sumThinkTok = (list: DebateTurnInput[]) =>
    list.reduce((acc, t) => acc + (t.tokens?.thinkingTokens ?? 0), 0);
  const sumTotalTok = (list: DebateTurnInput[]) =>
    list.reduce(
      (acc, t) =>
        acc +
        (t.tokens?.totalTokens ??
          (t.tokens?.outTokens ?? 0) + (t.tokens?.thinkingTokens ?? 0)),
      0
    );

  const durA = sumDuration(turnsA);
  const durB = sumDuration(turnsB);
  const avgDurA = avgDuration(turnsA);
  const avgDurB = avgDuration(turnsB);
  const avgTtftA = avgAnsTtft(turnsA);
  const avgTtftB = avgAnsTtft(turnsB);

  const speedBasis = computeSpeedBasis(
    {
      label: opts.sideA.model || opts.sideA.label,
      durationMs: avgDurA,
      answerTtftMs: avgTtftA,
    },
    {
      label: opts.sideB.model || opts.sideB.label,
      durationMs: avgDurB,
      answerTtftMs: avgTtftB,
    }
  );

  out.push("# MattChat Debate Report");
  out.push("");
  out.push(`- **Exported:** ${new Date().toISOString()}`);
  if (opts.sessionId) out.push(`- **Session:** \`${opts.sessionId}\``);
  out.push(`- **Total Turns:** ${completedTurns.length}`);
  if (opts.topic?.trim()) {
    out.push(`- **Topic:** ${opts.topic.trim()}`);
  }
  out.push("");

  // ── STACK 1: TECHNICAL DATA & TOKEN TELEMETRY ──
  out.push("## Stack 1 — Technical Data & Token Telemetry");
  out.push("");
  out.push("### Debater Profiles & Performance");
  out.push("");
  out.push("| Metric | Session A | Session B |");
  out.push("|---|---|---|");
  out.push(`| **Provider** | \`${opts.sideA.provider}\` | \`${opts.sideB.provider}\` |`);
  out.push(
    `| **Model** | \`${opts.sideA.model || "loaded"}\` | \`${opts.sideB.model || "loaded"}\` |`
  );
  out.push(
    `| **Personality** | ${opts.sideA.personality} | ${opts.sideB.personality} |`
  );
  out.push(`| **Turns** | ${turnsA.length} | ${turnsB.length} |`);
  out.push(
    `| **Total Duration** | ${durA ? fmtMs(durA) : "—"} | ${durB ? fmtMs(durB) : "—"} |`
  );
  out.push(
    `| **Avg Duration / Turn** | ${fmtMs(avgDurA)} | ${fmtMs(avgDurB)} |`
  );
  out.push(
    `| **Avg Answer TTFT** | ${fmtMs(avgTtftA)} | ${fmtMs(avgTtftB)} |`
  );
  out.push(
    `| **Debate Tokens Out** | ${fmtTok(sumOutTok(turnsA))} | ${fmtTok(sumOutTok(turnsB))} |`
  );
  out.push(
    `| **Debate Thinking Tokens** | ${fmtTok(sumThinkTok(turnsA))} | ${fmtTok(sumThinkTok(turnsB))} |`
  );
  out.push(
    `| **Debate Total Tokens** | ${fmtTok(sumTotalTok(turnsA))} | ${fmtTok(sumTotalTok(turnsB))} |`
  );
  if (opts.sessionTotals) {
    out.push(
      `| **Session Cumulative Out** | ${fmtTok(opts.sessionTotals.a.out)} (${opts.sessionTotals.a.queries} queries) | ${fmtTok(opts.sessionTotals.b.out)} (${opts.sessionTotals.b.queries} queries) |`
    );
    out.push(
      `| **Session Cumulative Total** | ${fmtTok(opts.sessionTotals.a.total)} | ${fmtTok(opts.sessionTotals.b.total)} |`
    );
  }
  out.push("");

  out.push("### Speed & Efficiency Basis");
  out.push("");
  if (speedBasis.durationSummary) {
    out.push(`- **Avg Turn Duration:** ${speedBasis.durationSummary}`);
  }
  if (speedBasis.answerTtftSummary) {
    out.push(`- **Avg Answer TTFT:** ${speedBasis.answerTtftSummary}`);
  }
  if (!speedBasis.durationSummary && !speedBasis.answerTtftSummary) {
    out.push("- *Not enough timing data across both sides yet.*");
  }
  out.push("");

  // ── STACK 2: ACTUAL OUTPUT & ASSESSMENT ──
  out.push("## Stack 2 — Actual Output & Assessment");
  out.push("");

  if (opts.topic?.trim()) {
    out.push("### Topic / Opening Prompt");
    out.push("");
    out.push(opts.topic.trim());
    out.push("");
  }

  out.push("### Debate Turns");
  out.push("");

  if (opts.turns.length === 0) {
    out.push("*No debate turns recorded yet.*");
    out.push("");
  } else {
    for (const t of opts.turns) {
      out.push(
        `#### Turn ${t.turn} — Session ${t.speaker.toUpperCase()} (${t.model || t.label})`
      );
      const metaBits: string[] = [];
      if (t.timing?.durationMs != null) {
        metaBits.push(`Duration: ${fmtMs(t.timing.durationMs)}`);
      }
      if (t.timing?.ttftMs != null) {
        metaBits.push(`TTFT: ${fmtMs(t.timing.ttftMs)}`);
      }
      if (t.timing?.answerTtftMs != null) {
        metaBits.push(`Answer TTFT: ${fmtMs(t.timing.answerTtftMs)}`);
      }
      if (t.tokens?.outTokens != null) {
        metaBits.push(`Out: ${t.tokens.outTokens} tok`);
      }
      if (t.tokens?.tokensPerSec != null && t.tokens.tokensPerSec > 0) {
        metaBits.push(`${Math.round(t.tokens.tokensPerSec)} tok/s`);
      }
      if (metaBits.length) out.push(`*${metaBits.join(" · ")}*`);
      if (t.error) out.push(`**Error:** ${t.error}`);
      out.push("");
      if (t.thinking?.trim()) {
        out.push("<details><summary>Thinking</summary>");
        out.push("");
        out.push(t.thinking.trim());
        out.push("");
        out.push("</details>");
        out.push("");
      }
      out.push(t.content || "");
      out.push("");
    }
  }

  if (opts.verdict && (opts.verdict.content.trim() || opts.verdict.error)) {
    out.push("---");
    out.push("");
    out.push("### AI Referee Verdict");
    out.push("");
    out.push(`- **Referee:** ${opts.verdict.sourceLabel}`);
    if (opts.verdict.model) out.push(`- **Model:** \`${opts.verdict.model}\``);
    if (opts.verdict.criteria?.trim()) {
      out.push(`- **Judging Focus:** ${opts.verdict.criteria.trim()}`);
    }
    if (opts.verdict.winner) {
      out.push(
        `- **Quality Winner:** ${
          opts.verdict.winner === "tie"
            ? "Tie / Draw"
            : `Session ${opts.verdict.winner.toUpperCase()}`
        }`
      );
    }
    if (opts.verdict.timing?.durationMs != null) {
      out.push(
        `*Duration ${fmtMs(opts.verdict.timing.durationMs)}` +
          (opts.verdict.timing.ttftMs != null
            ? ` · TTFT ${fmtMs(opts.verdict.timing.ttftMs)}`
            : "") +
          "*"
      );
    }
    out.push("");
    if (opts.verdict.error) {
      out.push(`**Error:** ${opts.verdict.error}`);
      out.push("");
    }
    if (opts.verdict.thinking?.trim()) {
      out.push("<details><summary>Referee Thinking</summary>");
      out.push("");
      out.push(opts.verdict.thinking.trim());
      out.push("");
      out.push("</details>");
      out.push("");
    }
    out.push(opts.verdict.content || "");
    out.push("");
  }

  return out.join("\n");
}

export type ConsolidatedAbReportOptions = {
  sessionId?: string;
  startIso?: string;
  prompt: string;
  sideA: {
    provider: string;
    model: string;
    label: string;
    personality?: string;
    text: string;
    thinking?: string;
    error?: string;
    durationMs?: number | null;
    ttftMs?: number | null;
    answerTtftMs?: number | null;
    tokens?: SideTokenStats;
  };
  sideB: {
    provider: string;
    model: string;
    label: string;
    personality?: string;
    text: string;
    thinking?: string;
    error?: string;
    durationMs?: number | null;
    ttftMs?: number | null;
    answerTtftMs?: number | null;
    tokens?: SideTokenStats;
  };
  sessionTotals?: {
    a: SessionSideTokenTotals;
    b: SessionSideTokenTotals;
  };
  humanVote?: "a" | "b" | "tie";
  verdict?: DebateRefereeVerdictInput | null;
};

/**
 * Build a consolidated Two-Stack Markdown Report for a single A/B comparison:
 * Stack 1: Technical Data, Token Telemetry & Speed Winner Basis
 * Stack 2: Actual Output & Assessment (Human Vote + AI Referee Verdict)
 */
export function buildConsolidatedAbReportMarkdown(
  opts: ConsolidatedAbReportOptions
): string {
  const out: string[] = [];
  const speedBasis = computeSpeedBasis(
    {
      label: opts.sideA.model || opts.sideA.label,
      durationMs: opts.sideA.durationMs,
      ttftMs: opts.sideA.ttftMs,
      answerTtftMs: opts.sideA.answerTtftMs,
      tokensPerSec: opts.sideA.tokens?.tokensPerSec,
    },
    {
      label: opts.sideB.model || opts.sideB.label,
      durationMs: opts.sideB.durationMs,
      ttftMs: opts.sideB.ttftMs,
      answerTtftMs: opts.sideB.answerTtftMs,
      tokensPerSec: opts.sideB.tokens?.tokensPerSec,
    }
  );

  out.push("# MattChat A/B Comparison Report");
  out.push("");
  out.push(`- **Exported:** ${new Date().toISOString()}`);
  if (opts.startIso) out.push(`- **Run Started:** ${opts.startIso}`);
  if (opts.sessionId) out.push(`- **Session:** \`${opts.sessionId}\``);
  out.push("");

  // ── STACK 1: TECHNICAL DATA & TOKEN TELEMETRY ──
  out.push("## Stack 1 — Technical Data & Token Telemetry");
  out.push("");
  out.push("| Metric | Side A | Side B |");
  out.push("|---|---|---|");
  out.push(
    `| **Provider** | \`${opts.sideA.provider}\` | \`${opts.sideB.provider}\` |`
  );
  out.push(
    `| **Model** | \`${opts.sideA.model || "loaded"}\` | \`${opts.sideB.model || "loaded"}\` |`
  );
  if (opts.sideA.personality || opts.sideB.personality) {
    out.push(
      `| **Personality** | ${opts.sideA.personality || "—"} | ${opts.sideB.personality || "—"} |`
    );
  }
  out.push(
    `| **Total Duration** | ${fmtMs(opts.sideA.durationMs)} | ${fmtMs(opts.sideB.durationMs)} |`
  );
  out.push(
    `| **Raw TTFT** | ${fmtMs(opts.sideA.ttftMs)} | ${fmtMs(opts.sideB.ttftMs)} |`
  );
  out.push(
    `| **Answer TTFT** | ${fmtMs(opts.sideA.answerTtftMs ?? opts.sideA.ttftMs)} | ${fmtMs(opts.sideB.answerTtftMs ?? opts.sideB.ttftMs)} |`
  );
  out.push(
    `| **Throughput** | ${opts.sideA.tokens?.tokensPerSec ? `${Math.round(opts.sideA.tokens.tokensPerSec)} tok/s` : "—"} | ${opts.sideB.tokens?.tokensPerSec ? `${Math.round(opts.sideB.tokens.tokensPerSec)} tok/s` : "—"} |`
  );
  out.push(
    `| **Tokens Out** | ${fmtTok(opts.sideA.tokens?.outTokens)} | ${fmtTok(opts.sideB.tokens?.outTokens)} |`
  );
  out.push(
    `| **Thinking Tokens** | ${fmtTok(opts.sideA.tokens?.thinkingTokens)} | ${fmtTok(opts.sideB.tokens?.thinkingTokens)} |`
  );
  out.push(
    `| **Prompt Tokens** | ${fmtTok(opts.sideA.tokens?.promptTokens)} | ${fmtTok(opts.sideB.tokens?.promptTokens)} |`
  );
  out.push(
    `| **Turn Total Tokens** | ${fmtTok(opts.sideA.tokens?.totalTokens)} | ${fmtTok(opts.sideB.tokens?.totalTokens)} |`
  );
  if (opts.sessionTotals) {
    out.push(
      `| **Session Cumulative Out** | ${fmtTok(opts.sessionTotals.a.out)} (${opts.sessionTotals.a.queries} queries) | ${fmtTok(opts.sessionTotals.b.out)} (${opts.sessionTotals.b.queries} queries) |`
    );
    out.push(
      `| **Session Cumulative Total** | ${fmtTok(opts.sessionTotals.a.total)} | ${fmtTok(opts.sessionTotals.b.total)} |`
    );
  }
  out.push("");

  out.push("### Speed & Efficiency Basis");
  out.push("");
  if (speedBasis.durationSummary) {
    out.push(`- **Total Duration:** ${speedBasis.durationSummary}`);
  }
  if (speedBasis.answerTtftSummary) {
    out.push(`- **Answer TTFT:** ${speedBasis.answerTtftSummary}`);
  }
  if (speedBasis.throughputSummary) {
    out.push(`- **Throughput:** ${speedBasis.throughputSummary}`);
  }
  out.push("");

  // ── STACK 2: ACTUAL OUTPUT & ASSESSMENT ──
  out.push("## Stack 2 — Actual Output & Assessment");
  out.push("");
  out.push("### Prompt");
  out.push("");
  out.push(opts.prompt || "");
  out.push("");

  for (const [label, side] of [
    ["Side A", opts.sideA],
    ["Side B", opts.sideB],
  ] as const) {
    out.push(`### ${label} Output — \`${side.model || side.label}\``);
    out.push("");
    if (side.error) {
      out.push(`**Error:** ${side.error}`);
      out.push("");
    }
    if (side.thinking?.trim()) {
      out.push("<details><summary>Reasoning / Thinking</summary>");
      out.push("");
      out.push(side.thinking.trim());
      out.push("");
      out.push("</details>");
      out.push("");
    }
    out.push(side.text || "");
    out.push("");
  }

  out.push("---");
  out.push("");
  out.push("### Assessment");
  out.push("");
  out.push(
    `- **Human Vote:** ${
      opts.humanVote
        ? opts.humanVote === "tie"
          ? "Tie / Draw"
          : `Side ${opts.humanVote.toUpperCase()} (${opts.humanVote === "a" ? opts.sideA.model || opts.sideA.label : opts.sideB.model || opts.sideB.label})`
        : "Not voted"
    }`
  );
  if (opts.verdict && (opts.verdict.content.trim() || opts.verdict.error)) {
    out.push(`- **AI Referee:** ${opts.verdict.sourceLabel}`);
    if (opts.verdict.model) out.push(`- **Referee Model:** \`${opts.verdict.model}\``);
    if (opts.verdict.criteria?.trim()) {
      out.push(`- **Judging Focus:** ${opts.verdict.criteria.trim()}`);
    }
    if (opts.verdict.winner) {
      out.push(
        `- **Quality Winner:** ${
          opts.verdict.winner === "tie"
            ? "Tie / Draw"
            : `Side ${opts.verdict.winner.toUpperCase()}`
        }`
      );
    }
    out.push("");
    if (opts.verdict.error) {
      out.push(`**Referee Error:** ${opts.verdict.error}`);
      out.push("");
    }
    if (opts.verdict.thinking?.trim()) {
      out.push("<details><summary>Referee Thinking</summary>");
      out.push("");
      out.push(opts.verdict.thinking.trim());
      out.push("");
      out.push("</details>");
      out.push("");
    }
    out.push(opts.verdict.content || "");
    out.push("");
  } else {
    out.push("- **AI Referee:** Not yet run");
    out.push("");
  }

  return out.join("\n");
}

/**
 * Build the system + user messages sent to the AI Referee model for a Debate.
 */
export function buildRefereeMessages(
  aggregatedDebateMarkdown: string,
  customCriteria?: string
): ChatMessage[] {
  const focus = customCriteria?.trim();
  const system = [
    "You are an impartial, rigorous AI Debate Referee.",
    "You have been given the complete consolidated debate report between Session A and Session B.",
    "Evaluate both debaters fairly based only on the arguments, evidence, rebuttals, and clarity shown in the transcript.",
    "",
    "Structure your judgment clearly in Markdown using these sections:",
    "1. **Winner:** Start with a single clear line: `Winner: Session A`, `Winner: Session B`, or `Winner: Tie`.",
    "2. **Scorecard:** A Markdown table scoring Session A vs Session B (0–10) on: Argumentation & Logic, Evidence & Specificity, Rebuttal & Engagement, Clarity & Persuasiveness, and Total (/40).",
    "3. **Session A — Strengths & Weaknesses**",
    "4. **Session B — Strengths & Weaknesses**",
    "5. **Key Turning Points:** Cite specific turns where the debate shifted.",
    "6. **Final Ruling:** Concise 2–4 sentence synthesis explaining why the winner prevailed (or why it is a tie).",
    focus ? `\nAdditional judging focus from the user: ${focus}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const user = [
    "Please judge the following consolidated debate report and deliver your verdict:",
    focus ? `\nJudging Focus: ${focus}\n` : "",
    "```markdown",
    aggregatedDebateMarkdown.trim(),
    "```",
  ]
    .filter(Boolean)
    .join("\n");

  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

/**
 * Build the system + user messages sent to the AI Referee model for an A/B Comparison.
 */
export function buildAbRefereeMessages(
  consolidatedAbMarkdown: string,
  customCriteria?: string
): ChatMessage[] {
  const focus = customCriteria?.trim();
  const system = [
    "You are an impartial, rigorous AI Output Referee.",
    "You have been given a consolidated A/B comparison report with technical telemetry and both Side A and Side B outputs.",
    "Judge which model produced the better response overall based on accuracy, completeness, clarity, helpfulness, and adherence to the prompt (and note any speed/efficiency tradeoff from Stack 1).",
    "",
    "Structure your judgment clearly in Markdown using these sections:",
    "1. **Winner:** Start with a single clear line: `Winner: Session A`, `Winner: Session B`, or `Winner: Tie`.",
    "2. **Scorecard:** A Markdown table scoring Side A vs Side B (0–10) on: Accuracy & Depth, Completeness, Clarity & Structure, Usefulness, and Total (/40).",
    "3. **Side A — Strengths & Weaknesses**",
    "4. **Side B — Strengths & Weaknesses**",
    "5. **Speed vs Quality Tradeoff:** Briefly note whether the faster model also gave the better answer.",
    "6. **Final Ruling:** Concise 2–3 sentence verdict.",
    focus ? `\nAdditional judging focus from the user: ${focus}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const user = [
    "Please judge the following consolidated A/B comparison report and deliver your verdict:",
    focus ? `\nJudging Focus: ${focus}\n` : "",
    "```markdown",
    consolidatedAbMarkdown.trim(),
    "```",
  ]
    .filter(Boolean)
    .join("\n");

  return [
    { role: "system", content: system },
    { role: "user", content: user },
  ];
}

/**
 * Extract the declared winner from the AI Referee's Markdown response.
 */
export function parseRefereeWinner(
  verdictText: string
): "a" | "b" | "tie" | undefined {
  if (!verdictText) return undefined;
  const match = verdictText.match(
    /\*{0,2}Winner\*{0,2}\s*:\s*\*{0,2}\s*(?:Session\s*(A|B)|Side\s*(A|B)|(Tie|Draw))\b/i
  );
  if (!match) return undefined;
  const side = (match[1] || match[2] || "").toLowerCase();
  if (side === "a") return "a";
  if (side === "b") return "b";
  if (match[3]) return "tie";
  return undefined;
}
