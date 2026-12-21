/** Debate & A/B aggregation, speed-equation calculation, and AI Referee helpers. */

import type { ChatMessage } from "./providers";

export type DebateConviction = "inviolable" | "firm" | "standard";

export const DEBATE_CONVICTION_OPTIONS: Array<{
  id: DebateConviction;
  label: string;
  description: string;
}> = [
  {
    id: "inviolable",
    label: "Inviolable (No Consensus)",
    description: "Passionate, uncompromising conviction — never back down or seek middle ground",
  },
  {
    id: "firm",
    label: "Firm Advocacy",
    description: "Strong, principled defense of position without sycophancy",
  },
  {
    id: "standard",
    label: "Standard Debate",
    description: "Sharp back-and-forth with normal rhetorical give-and-take",
  },
];

export type DebateTurnPromptOpts = {
  speaker: "a" | "b";
  selfPersonaName: string;
  opponentPersonaName: string;
  baseSystem: string;
  topic: string;
  selfStance?: string;
  opponentStance?: string;
  conviction: DebateConviction;
  roundNumber: number;
  totalRounds: number; // 0 = until stopped
};

/**
 * Build a high-fidelity, anti-consensus, round-aware system prompt for each Debate turn
 * so custom personas (e.g., Donald Trump vs. Kamala Harris) and inviolable ideological
 * positions (e.g., Capitalism vs. Communism) stay authentic across 10+ back-and-forth rounds.
 */
export function buildDebateTurnSystemPrompt(opts: DebateTurnPromptOpts): string {
  const selfSide = opts.speaker.toUpperCase();
  const oppSide = opts.speaker === "a" ? "B" : "A";
  const selfLabel = opts.selfPersonaName?.trim() || `Debater ${selfSide}`;
  const oppLabel = opts.opponentPersonaName?.trim() || `Debater ${oppSide}`;
  const selfStance = (opts.selfStance || "").trim();
  const oppStance = (opts.opponentStance || "").trim();

  const lines: string[] = [];
  if (opts.baseSystem?.trim()) {
    lines.push(opts.baseSystem.trim());
    lines.push("");
  }

  lines.push(`=== LIVE DEBATE DIRECTIVE ===`);
  lines.push(
    `You are ${selfLabel} (Side ${selfSide}) in a live, high-stakes back-and-forth debate against ${oppLabel} (Side ${oppSide}).`
  );
  if (opts.topic?.trim()) {
    lines.push(`DEBATE TOPIC: ${opts.topic.trim()}`);
  }
  if (selfStance) {
    lines.push(
      `YOUR INVIOLABLE POSITION, PASSIONS & RED LINES: ${selfStance}`
    );
  }
  if (oppStance) {
    lines.push(`OPPONENT'S POSITION (${oppLabel}): ${oppStance}`);
  }

  if (opts.conviction === "inviolable") {
    lines.push(
      "CONVICTION RULE (INVIOLABLE — NO CONSENSUS): Your core principles, boundaries, and passions are NON-NEGOTIABLE. " +
        "NEVER fold into polite consensus, NEVER say 'we actually agree on a lot', NEVER propose a watered-down 'balanced hybrid compromise', and NEVER validate your opponent's core premise. " +
        "Hold your red lines with genuine fire, conviction, and rhetorical force. Expose contradictions in your opponent's last statement and press your case relentlessly."
    );
  } else if (opts.conviction === "firm") {
    lines.push(
      "CONVICTION RULE (FIRM ADVOCACY): Defend your worldview firmly without sycophancy or unnecessary concessions. Push back directly on weak claims and keep clear ideological contrast."
    );
  } else {
    lines.push(
      "CONVICTION RULE (STANDARD DEBATE): Engage sharply with your opponent's arguments, rebut weak points directly, and maintain a distinct perspective."
    );
  }

  const totalR = opts.totalRounds;
  const r = Math.max(1, opts.roundNumber);
  if (totalR > 0) {
    lines.push(`ROUND PACING: Round ${r} of ${totalR} (${totalR} back-and-forth rounds total).`);
    if (r === 1) {
      lines.push(
        "OPENING ROUND: Stake out your bold thesis, draw your clearest ideological red lines, and immediately establish your voice."
      );
    } else if (r >= totalR) {
      lines.push(
        "FINAL CLOSING ROUND: Deliver a decisive, passionate closing argument. Dismantle your opponent's strongest remaining point and leave no doubt why your position wins."
      );
    } else {
      lines.push(
        `MID-DEBATE ESCALATION (Round ${r}/${totalR}): Directly rebut ${oppLabel}'s exact claim from the previous turn, then introduce a FRESH angle, real-world/historical proof, or sharp counter-question so the debate deepens and never repeats earlier rounds.`
      );
    }
  } else {
    lines.push(
      `ROUND ${r}: Directly rebut ${oppLabel}'s last argument and introduce a fresh point to escalate the clash.`
    );
  }

  lines.push(
    `STYLE: Stay 100% in character as ${selfLabel}. Address ${oppLabel} directly. Be vivid, punchy, and substantive (2–4 tight paragraphs — no filler disclaimers).`
  );

  return lines.join("\n");
}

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
  equationSummary: string;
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

function fmtTps(tps?: number | null): string {
  if (tps == null || tps <= 0) return "—";
  return `${Math.round(tps)} tok/s`;
}

/**
 * Compute an objective speed & efficiency comparison between Side A and Side B
 * combining total aggregate response time, answer TTFT, and token speed (tok/s).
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
  if (
    a.tokensPerSec != null &&
    b.tokensPerSec != null &&
    a.tokensPerSec > 0 &&
    b.tokensPerSec > 0
  ) {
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

  // Score speed equation across Total Time, Token Speed, and Answer TTFT
  let scoreA = 0;
  let scoreB = 0;
  if (durationWinner === "a") scoreA += 2;
  else if (durationWinner === "b") scoreB += 2;
  if (throughputWinner === "a") scoreA += 2;
  else if (throughputWinner === "b") scoreB += 2;
  if (answerTtftWinner === "a") scoreA += 1;
  else if (answerTtftWinner === "b") scoreB += 1;

  let overallSpeedWinner: "a" | "b" | "tie" | undefined;
  if (scoreA > 0 || scoreB > 0) {
    overallSpeedWinner =
      scoreA === scoreB ? "tie" : scoreA > scoreB ? "a" : "b";
  } else {
    overallSpeedWinner = durationWinner ?? throughputWinner ?? answerTtftWinner;
  }

  const equationParts: string[] = [];
  if (a.durationMs != null && b.durationMs != null) {
    equationParts.push(
      `Total Time: ${a.label} ${fmtMs(a.durationMs)} vs ${b.label} ${fmtMs(b.durationMs)}`
    );
  }
  if (
    a.tokensPerSec != null &&
    b.tokensPerSec != null &&
    (a.tokensPerSec > 0 || b.tokensPerSec > 0)
  ) {
    equationParts.push(
      `Token Speed: ${a.label} ${fmtTps(a.tokensPerSec)} vs ${b.label} ${fmtTps(b.tokensPerSec)}`
    );
  }
  if (aAns != null && bAns != null) {
    equationParts.push(
      `Answer TTFT: ${a.label} ${fmtMs(aAns)} vs ${b.label} ${fmtMs(bAns)}`
    );
  }

  const winnerModelName =
    overallSpeedWinner === "a"
      ? `Side A (${a.label})`
      : overallSpeedWinner === "b"
        ? `Side B (${b.label})`
        : overallSpeedWinner === "tie"
          ? "Tie"
          : "Pending";

  const equationSummary = equationParts.length
    ? `Speed Winner: ${winnerModelName} — ${equationParts.join(" | ")}`
    : "Waiting for both sides to finish timing.";

  const overallSummary =
    durationSummary ||
    throughputSummary ||
    answerTtftSummary ||
    "Waiting for both sides to finish timing.";

  return {
    durationWinner,
    durationSummary,
    answerTtftWinner,
    answerTtftSummary,
    throughputWinner,
    throughputSummary,
    overallSpeedWinner,
    equationSummary,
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
 * Aggregate an entire A↔B debate session into a single consolidated Markdown report:
 * - Prominent Topic at the top
 * - Stack 1: Technical Data, Token Speed, Aggregate Response Time & Speed Equation
 * - Stack 2: Assessment & AI Referee Verdict (naming the compared models)
 * - Appended Full Debate Transcript at the end
 */
export function aggregateDebateMarkdown(opts: AggregateDebateOptions): string {
  const out: string[] = [];
  const completedTurns = opts.turns.filter(
    (t) => !t.error && Boolean(t.content.trim())
  );

  const turnsA = completedTurns.filter((t) => t.speaker === "a");
  const turnsB = completedTurns.filter((t) => t.speaker === "b");

  const modelAName = opts.sideA.model || opts.sideA.label || "Session A";
  const modelBName = opts.sideB.model || opts.sideB.label || "Session B";

  const sumDuration = (list: DebateTurnInput[]) =>
    list.reduce((acc, t) => acc + (t.timing?.durationMs ?? 0), 0);
  const avgDuration = (list: DebateTurnInput[]) => {
    const valid = list.filter((t) => t.timing?.durationMs != null);
    if (!valid.length) return null;
    return Math.round(
      valid.reduce((acc, t) => acc + (t.timing?.durationMs ?? 0), 0) /
        valid.length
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
  const aggTps = (list: DebateTurnInput[], totalMs: number) => {
    if (totalMs <= 0) return null;
    const tok = sumOutTok(list) + sumThinkTok(list);
    if (tok <= 0) return null;
    return Math.round((tok / (totalMs / 1000)) * 10) / 10;
  };

  const durA = sumDuration(turnsA);
  const durB = sumDuration(turnsB);
  const avgDurA = avgDuration(turnsA);
  const avgDurB = avgDuration(turnsB);
  const avgTtftA = avgAnsTtft(turnsA);
  const avgTtftB = avgAnsTtft(turnsB);
  const tpsA = aggTps(turnsA, durA);
  const tpsB = aggTps(turnsB, durB);

  const speedBasis = computeSpeedBasis(
    {
      label: modelAName,
      durationMs: durA > 0 ? durA : null,
      answerTtftMs: avgTtftA,
      tokensPerSec: tpsA,
    },
    {
      label: modelBName,
      durationMs: durB > 0 ? durB : null,
      answerTtftMs: avgTtftB,
      tokensPerSec: tpsB,
    }
  );

  out.push("# MattChat Debate Report");
  out.push("");
  out.push(`- **Topic:** ${opts.topic?.trim() || "*(No topic provided)*"}`);
  out.push(
    `- **Models Compared:** **Session A:** \`${modelAName}\` (${opts.sideA.provider}, Persona: ${opts.sideA.personality}) vs **Session B:** \`${modelBName}\` (${opts.sideB.provider}, Persona: ${opts.sideB.personality})`
  );
  out.push(`- **Total Turns:** ${completedTurns.length}`);
  out.push(`- **Exported:** ${new Date().toISOString()}`);
  if (opts.sessionId) out.push(`- **Session:** \`${opts.sessionId}\``);
  out.push("");

  // ── STACK 1: TECHNICAL DATA, TOKEN SPEED & TELEMETRY ──
  out.push("## Stack 1 — Technical Data, Token Speed & Telemetry");
  out.push("");
  out.push(
    `| Metric | Session A (\`${modelAName}\` · Persona: ${opts.sideA.personality}) | Session B (\`${modelBName}\` · Persona: ${opts.sideB.personality}) |`
  );
  out.push("|---|---|---|");
  out.push(
    `| **Provider** | \`${opts.sideA.provider}\` | \`${opts.sideB.provider}\` |`
  );
  out.push(`| **Model** | \`${modelAName}\` | \`${modelBName}\` |`);
  out.push(
    `| **Persona** | ${opts.sideA.personality} | ${opts.sideB.personality} |`
  );
  out.push(`| **Turns** | ${turnsA.length} | ${turnsB.length} |`);
  out.push(
    `| **Total Aggregate Response Time** | ${durA ? fmtMs(durA) : "—"} | ${durB ? fmtMs(durB) : "—"} |`
  );
  out.push(
    `| **Avg Time / Turn** | ${fmtMs(avgDurA)} | ${fmtMs(avgDurB)} |`
  );
  out.push(
    `| **Aggregate Token Speed** | ${fmtTps(tpsA)} | ${fmtTps(tpsB)} |`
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

  out.push("### Speed & Efficiency Equation");
  out.push("");
  out.push(`- **Summary:** ${speedBasis.equationSummary}`);
  if (speedBasis.durationSummary) {
    out.push(`- **Total Aggregate Response Time:** ${speedBasis.durationSummary}`);
  }
  if (speedBasis.throughputSummary) {
    out.push(`- **Token Speed:** ${speedBasis.throughputSummary}`);
  }
  if (speedBasis.answerTtftSummary) {
    out.push(`- **Avg Answer TTFT:** ${speedBasis.answerTtftSummary}`);
  }
  out.push("");

  // ── STACK 2: ASSESSMENT & AI REFEREE VERDICT ──
  out.push("## Stack 2 — Assessment & AI Referee Verdict");
  out.push("");
  if (opts.verdict && (opts.verdict.content.trim() || opts.verdict.error)) {
    const winLabel =
      opts.verdict.winner === "a"
        ? `Session A (\`${modelAName}\`)`
        : opts.verdict.winner === "b"
          ? `Session B (\`${modelBName}\`)`
          : opts.verdict.winner === "tie"
            ? "Tie / Draw"
            : "Pending";
    out.push(`- **Referee:** ${opts.verdict.sourceLabel}`);
    if (opts.verdict.model) out.push(`- **Referee Model:** \`${opts.verdict.model}\``);
    if (opts.verdict.criteria?.trim()) {
      out.push(`- **Judging Focus:** ${opts.verdict.criteria.trim()}`);
    }
    out.push(`- **Overall Winner:** ${winLabel}`);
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
  } else {
    out.push("*AI Referee verdict has not been run yet.*");
    out.push("");
  }

  // ── APPENDED FULL DEBATE TRANSCRIPT ──
  out.push("---");
  out.push("");
  out.push("## Full Debate Transcript");
  out.push("");
  if (opts.topic?.trim()) {
    out.push(`**Topic:** ${opts.topic.trim()}`);
    out.push("");
  }

  if (opts.turns.length === 0) {
    out.push("*No debate turns recorded yet.*");
    out.push("");
  } else {
    for (const t of opts.turns) {
      const turnModel =
        t.model || (t.speaker === "a" ? modelAName : modelBName);
      out.push(
        `### Turn ${t.turn} — Session ${t.speaker.toUpperCase()} (\`${turnModel}\`)`
      );
      const metaBits: string[] = [];
      if (t.timing?.startIso) metaBits.push(`At: ${t.timing.startIso}`);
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
 * - Prominent Prompt / Topic at the top
 * - Stack 1: Technical Data, Token Speed, Aggregate Time & Speed Winner Equation
 * - Stack 2: Assessment (Human Vote + AI Referee Verdict naming compared models)
 * - Appended Full Side A & Side B Outputs
 */
export function buildConsolidatedAbReportMarkdown(
  opts: ConsolidatedAbReportOptions
): string {
  const out: string[] = [];
  const modelAName = opts.sideA.model || opts.sideA.label || "Side A";
  const modelBName = opts.sideB.model || opts.sideB.label || "Side B";

  const speedBasis = computeSpeedBasis(
    {
      label: modelAName,
      durationMs: opts.sideA.durationMs,
      ttftMs: opts.sideA.ttftMs,
      answerTtftMs: opts.sideA.answerTtftMs,
      tokensPerSec: opts.sideA.tokens?.tokensPerSec,
    },
    {
      label: modelBName,
      durationMs: opts.sideB.durationMs,
      ttftMs: opts.sideB.ttftMs,
      answerTtftMs: opts.sideB.answerTtftMs,
      tokensPerSec: opts.sideB.tokens?.tokensPerSec,
    }
  );

  const personaA = opts.sideA.personality?.trim() || "Default";
  const personaB = opts.sideB.personality?.trim() || "Default";

  out.push("# MattChat A/B Comparison Report");
  out.push("");
  out.push(`- **Topic / Prompt:** ${opts.prompt?.trim() || "*(Empty prompt)*"}`);
  out.push(
    `- **Models Compared:** **Session A:** \`${modelAName}\` (${opts.sideA.provider}, Persona: ${personaA}) vs **Session B:** \`${modelBName}\` (${opts.sideB.provider}, Persona: ${personaB})`
  );
  out.push(`- **Exported:** ${new Date().toISOString()}`);
  if (opts.startIso) out.push(`- **Run Started:** ${opts.startIso}`);
  if (opts.sessionId) out.push(`- **Session:** \`${opts.sessionId}\``);
  out.push("");

  // ── STACK 1: TECHNICAL DATA, TOKEN SPEED & TELEMETRY ──
  out.push("## Stack 1 — Technical Data, Token Speed & Telemetry");
  out.push("");
  out.push(
    `| Metric | Session A (\`${modelAName}\` · Persona: ${personaA}) | Session B (\`${modelBName}\` · Persona: ${personaB}) |`
  );
  out.push("|---|---|---|");
  out.push(
    `| **Provider** | \`${opts.sideA.provider}\` | \`${opts.sideB.provider}\` |`
  );
  out.push(`| **Model** | \`${modelAName}\` | \`${modelBName}\` |`);
  out.push(`| **Persona** | ${personaA} | ${personaB} |`);
  out.push(
    `| **Total Time to Respond** | ${fmtMs(opts.sideA.durationMs)} | ${fmtMs(opts.sideB.durationMs)} |`
  );
  out.push(
    `| **Token Speed** | ${fmtTps(opts.sideA.tokens?.tokensPerSec)} | ${fmtTps(opts.sideB.tokens?.tokensPerSec)} |`
  );
  out.push(
    `| **Raw TTFT** | ${fmtMs(opts.sideA.ttftMs)} | ${fmtMs(opts.sideB.ttftMs)} |`
  );
  out.push(
    `| **Answer TTFT** | ${fmtMs(opts.sideA.answerTtftMs ?? opts.sideA.ttftMs)} | ${fmtMs(opts.sideB.answerTtftMs ?? opts.sideB.ttftMs)} |`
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

  out.push("### Speed & Efficiency Equation");
  out.push("");
  out.push(`- **Summary:** ${speedBasis.equationSummary}`);
  if (speedBasis.durationSummary) {
    out.push(`- **Total Response Time:** ${speedBasis.durationSummary}`);
  }
  if (speedBasis.throughputSummary) {
    out.push(`- **Token Speed:** ${speedBasis.throughputSummary}`);
  }
  if (speedBasis.answerTtftSummary) {
    out.push(`- **Answer TTFT:** ${speedBasis.answerTtftSummary}`);
  }
  out.push("");

  // ── STACK 2: ASSESSMENT ──
  out.push("## Stack 2 — Assessment");
  out.push("");
  out.push(
    `- **Human Vote:** ${
      opts.humanVote
        ? opts.humanVote === "tie"
          ? "Tie / Draw"
          : `Side ${opts.humanVote.toUpperCase()} (\`${opts.humanVote === "a" ? modelAName : modelBName}\`)`
        : "Not voted"
    }`
  );
  if (opts.verdict && (opts.verdict.content.trim() || opts.verdict.error)) {
    const winLabel =
      opts.verdict.winner === "a"
        ? `Side A (\`${modelAName}\`)`
        : opts.verdict.winner === "b"
          ? `Side B (\`${modelBName}\`)`
          : opts.verdict.winner === "tie"
            ? "Tie / Draw"
            : "Pending";
    out.push(`- **AI Referee:** ${opts.verdict.sourceLabel}`);
    if (opts.verdict.model) out.push(`- **Referee Model:** \`${opts.verdict.model}\``);
    if (opts.verdict.criteria?.trim()) {
      out.push(`- **Judging Focus:** ${opts.verdict.criteria.trim()}`);
    }
    out.push(`- **Overall Winner:** ${winLabel}`);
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

  // ── APPENDED FULL OUTPUTS / TRANSCRIPT ──
  out.push("---");
  out.push("");
  out.push("## Full Outputs Transcript");
  out.push("");
  out.push("### Prompt");
  out.push("");
  out.push(opts.prompt || "");
  out.push("");

  for (const [label, side, modelName] of [
    ["Side A", opts.sideA, modelAName],
    ["Side B", opts.sideB, modelBName],
  ] as const) {
    out.push(`### ${label} Output — \`${modelName}\``);
    out.push(
      `*Time: ${fmtMs(side.durationMs)} · Speed: ${fmtTps(side.tokens?.tokensPerSec)} · Out: ${fmtTok(side.tokens?.outTokens)} tok*`
    );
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
    "You have been given a consolidated debate report between Session A and Session B, including the exact model names, Stack 1 telemetry (token speed in tok/s, total aggregate response time, answer TTFT, and token counts), and the full debate transcript.",
    "Evaluate both models on BOTH answer quality (arguments, evidence, rebuttals, clarity, and staying true to their assigned persona & core conviction without folding into mushy consensus) AND performance efficiency (token speed tok/s and total aggregate time to respond) as part of the winning equation.",
    "",
    "Structure your judgment clearly in Markdown using these sections:",
    "0. **Topic:** State the exact debate topic clearly on its own line (`**Topic:** <topic>`).",
    "1. **Winner:** Start with a single clear line naming the side, model, and persona, e.g. `Winner: Session A (<model> · Persona: <persona>)`, `Winner: Session B (<model> · Persona: <persona>)`, or `Winner: Tie`.",
    "2. **Scorecard:** A Markdown table scoring `Session A (<model> · Persona: <personaA>)` vs `Session B (<model> · Persona: <personaB>)` (0–10) on: Argumentation & Logic, Evidence & Specificity, Rebuttal & Engagement, Persona & Conviction Fidelity, Speed & Efficiency (tok/s & total response time), and Total (/50). Always include each session's exact assigned persona in the column header.",
    "3. **Speed & Response-Time Factor:** Explicitly compare token speed (tok/s) and total aggregate response time between the two models and state how that affected your decision.",
    "4. **Session A (<model> · Persona: <personaA>) — Strengths & Weaknesses**",
    "5. **Session B (<model> · Persona: <personaB>) — Strengths & Weaknesses**",
    "6. **Key Turning Points:** Cite specific turns where the debate shifted.",
    "7. **Final Ruling:** Concise 2–4 sentence synthesis naming the winning model and why it prevailed overall.",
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
    "You have been given a consolidated A/B comparison report with the exact model names, Stack 1 telemetry (token speed tok/s, total time to respond, answer TTFT, token counts), and both Side A and Side B outputs.",
    "Judge which model did better overall by weighing BOTH output quality (accuracy, completeness, clarity, usefulness) AND speed/efficiency (token speed tok/s and total response time) as part of the equation.",
    "",
    "Structure your judgment clearly in Markdown using these sections:",
    "0. **Topic:** State the exact prompt/topic clearly on its own line (`**Topic:** <topic>`).",
    "1. **Winner:** Start with a single clear line naming the side, model, and persona, e.g. `Winner: Session A (<model> · Persona: <persona>)`, `Winner: Session B (<model> · Persona: <persona>)`, or `Winner: Tie`.",
    "2. **Scorecard:** A Markdown table scoring `Session A (<model> · Persona: <personaA>)` vs `Session B (<model> · Persona: <personaB>)` (0–10) on: Accuracy & Depth, Completeness, Clarity & Structure, Usefulness, Speed & Efficiency (tok/s & total time), and Total (/50). Always include each session's exact assigned persona in the column header.",
    "3. **Speed & Response-Time Factor:** Explicitly compare token speed (tok/s) and total time to respond between the two models.",
    "4. **Session A (<model> · Persona: <personaA>) — Strengths & Weaknesses**",
    "5. **Session B (<model> · Persona: <personaB>) — Strengths & Weaknesses**",
    "6. **Final Ruling:** Concise 2–3 sentence verdict naming the winning model.",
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
