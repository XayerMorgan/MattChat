"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import styles from "./page.module.css";
import {
  DEFAULT_LM_STUDIO_BASE_URL,
  PROVIDER_META,
  describeCustomBaseUrl,
  describeLmStudioBaseUrl,
  displayModelName,
  isLmStudio,
  normalizeOpenAIBaseUrl,
  pickBestModel,
  sourceLabel,
  type ChatMessage,
  type ContentPart,
  type ProviderId,
  type SourceConfig,
} from "@/lib/providers";
import {
  PERSONALITIES,
  composeSystemPrompt,
  randomPersonality,
  type PersonalityId,
} from "@/lib/personalities";
import {
  MAX_MEDIA_BYTES,
  audioFormatFromFile,
  buildAttachmentContext,
  classifyFile,
  dataUrlToBase64,
  formatBytes,
  type PreparedAttachment,
} from "@/lib/attachments";
import { durationBetween, nowIso, nowMs, type TimingStamp } from "@/lib/time";
import { FAST_DEFAULTS } from "@/lib/speed";
import { streamChatComplete } from "@/lib/streamClient";
import { mattchatHeaders } from "@/lib/clientId";
import {
  downloadChatMarkdown,
  messagesToMarkdown,
  newSessionId,
  promptPreview,
  runSessionExport,
  type QueryMetric,
  type TranscriptMessage,
} from "@/lib/sessionMetrics";
import {
  DEBATE_CONVICTION_OPTIONS,
  aggregateDebateMarkdown,
  buildAbRefereeMessages,
  buildConsolidatedAbReportMarkdown,
  buildDebateArticleHtml,
  buildDebateArticleMarkdown,
  buildDebateTurnSystemPrompt,
  buildRefereeMessages,
  computeSpeedBasis,
  parseRefereeWinner,
  type DebateConviction,
  type SideTokenStats,
} from "@/lib/debate";
import { ThinkingBlock } from "@/components/ThinkingBlock";
import { TimingCompare, TimingStrip } from "@/components/TimingStrip";
import { ApiKeysButton, KeyManager } from "@/components/KeyManager";
import { HostStatusBar } from "@/components/HostStatusBar";
import { ExportSessionModal } from "@/components/ExportSessionModal";
import {
  AttachmentPreviewList,
  preparedToPreview,
  type AttachmentPreviewItem,
} from "@/components/AttachmentPreview";
import { CopyBox } from "@/components/CopyBox";
import { BridgeShell, type BridgeMessage } from "@/components/BridgeShell";
import { MultiBenchPanel } from "@/components/MultiBenchPanel";
import {
  BENCH_STORAGE_KEY,
  buildAllBenchRunsCsv,
  buildBenchComparativeMarkdown,
  buildBenchJudgeMessages,
  buildBenchTelemetryCsv,
  countWords,
  deserializeBenchState,
  mergeBenchRuns,
  parseBenchRunsBundle,
  restoreBenchRunAt,
  serializeBenchRunsBundle,
  serializeBenchState,
  type BenchRun,
  type BenchSlot,
  type BenchSlotResult,
} from "@/lib/multiBench";
import { ErrorCard } from "@/components/ErrorCard";
import { Icon } from "@/components/Icon";
import { HelpButton, HelpPanel } from "@/components/HelpPanel";
import { AttachHelpModal } from "@/components/AttachHelpModal";
import {
  APP_BRAND,
  APP_TAGLINE,
  APP_VERSION,
  appBuiltByLabel,
  appVersionLabel,
} from "@/lib/appMeta";
import {
  estimateTokens,
  formatTokPerSec,
  formatTokenCount,
  tokensPerSecond,
} from "@/lib/tokens";

type Mode = "single" | "ab" | "autopilot" | "bench";
type ConnState = "idle" | "loading" | "ok" | "error";

type UiMessage =
  | {
      id: string;
      kind: "user";
      content: string;
      attachmentNames?: string[];
      attachmentPreviews?: AttachmentPreviewItem[];
      startIso: string;
    }
  | {
      id: string;
      kind: "assistant";
      content: string;
      thinking?: string;
      thinkingActive?: boolean;
      sourceLabel?: string;
      error?: string;
      errorCode?: number;
      prompt?: string;
      timing?: TimingStamp;
    }
  | {
      id: string;
      kind: "ab";
      prompt: string;
      startIso: string;
      a: PaneState;
      b: PaneState;
      winner?: "a" | "b" | "tie";
      abVerdict?: {
        sourceLabel: string;
        model: string;
        criteria?: string;
        winner?: "a" | "b" | "tie";
        content: string;
        thinking?: string;
        thinkingActive?: boolean;
        error?: string;
        loading: boolean;
        timing?: TimingStamp;
      };
    }
  | {
      id: string;
      kind: "autopilot";
      turn: number;
      totalTurns: number;
      speaker: "a" | "b";
      personaName?: string;
      content: string;
      thinking?: string;
      thinkingActive?: boolean;
      label: string;
      model: string;
      error?: string;
      loading: boolean;
      tokens?: SideTokenStats;
      timing?: TimingStamp;
    }
  | {
      id: string;
      kind: "referee";
      sourceLabel: string;
      model: string;
      criteria?: string;
      winner?: "a" | "b" | "tie";
      content: string;
      thinking?: string;
      thinkingActive?: boolean;
      error?: string;
      loading: boolean;
      timing?: TimingStamp;
      aggregatedMarkdown?: string;
    };

type PaneState = {
  text: string;
  thinking?: string;
  thinkingActive?: boolean;
  label: string;
  model: string;
  provider?: string;
  personality?: string;
  latencyMs?: number;
  ttftMs?: number | null;
  error?: string;
  errorCode?: number;
  loading: boolean;
  tokens?: SideTokenStats;
  timing?: TimingStamp;
};

type AbHistoryItem = {
  id: string;
  at: string;
  prompt: string;
  aLabel: string;
  bLabel: string;
  winner: "a" | "b" | "tie";
};

/** Live generation strip (top bar) — proves the stream is alive */
type LiveGenStats = {
  active: boolean;
  label: string;
  /** Completion tokens (estimate until usage arrives) */
  outTokens: number;
  thinkingTokens: number;
  tokensPerSec: number;
  elapsedMs: number;
  continueRound?: number;
  /** True when numbers come from provider usage, not char estimate */
  exact?: boolean;
  promptTokens?: number | null;
  totalTokens?: number | null;
};

/** Ensure every history row has a unique id (localStorage may hold old dupes). */
function sanitizeHistory(items: AbHistoryItem[]): AbHistoryItem[] {
  const seen = new Set<string>();
  const out: AbHistoryItem[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    let id = String(raw.id || "");
    if (!id || seen.has(id)) {
      id = `hist-${Date.now()}-${Math.random().toString(36).slice(2, 9)}-${out.length}`;
    }
    seen.add(id);
    out.push({
      id,
      at: String(raw.at || new Date().toISOString()),
      prompt: String(raw.prompt || ""),
      aLabel: String(raw.aLabel || "A"),
      bLabel: String(raw.bLabel || "B"),
      winner:
        raw.winner === "a" || raw.winner === "b" || raw.winner === "tie"
          ? raw.winner
          : "tie",
    });
  }
  return out.slice(0, 30);
}

type ModelRow = {
  id: string;
  loaded?: boolean;
  loadedContextLength?: number;
  maxContextLength?: number;
};

type SourceRuntime = {
  models: string[];
  modelDetails: ModelRow[];
  defaultModelId: string;
  conn: ConnState;
  message: string;
  /** Server scan notes (resolved URL, native vs openai, loaded ids) */
  diagnostics?: string[];
  listSource?: string;
  hasLoadState?: boolean;
};

// Bumped to drop stale maxTokens:1024 Fast defaults that clipped Board memos.
// Older mattchat-v* keys are removed on hydrate.
const STORAGE_KEY = "mattchat-v9";
const DEFAULT_CLIENT_NAME = "MattChat";

/** Never hardcode a catalog id — server pins chat to the already-loaded model. */
const DEFAULT_LM_MODEL = "";

const defaultSource = (provider: ProviderId): SourceConfig => ({
  provider,
  model:
    provider === "lmstudio"
      ? DEFAULT_LM_MODEL
      : PROVIDER_META[provider].defaultModel,
  baseUrl: provider === "lmstudio" ? DEFAULT_LM_STUDIO_BASE_URL : "",
  temperature: FAST_DEFAULTS.temperature,
  enableThinking: FAST_DEFAULTS.enableThinking,
  maxTokens: FAST_DEFAULTS.maxTokens,
});

const emptyRuntime = (): SourceRuntime => ({
  models: [],
  modelDetails: [],
  defaultModelId: "",
  conn: "idle",
  message: "",
  diagnostics: [],
  listSource: "",
  hasLoadState: false,
});

function uid() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function formatMs(ms?: number | null) {
  if (ms == null) return "—";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function shortModel(id?: string) {
  if (!id) return "no model";
  return displayModelName(id);
}

/** Controlled <select> value must always match an <option> or React can throw removeChild. */
function safeSelectValue(
  options: Array<{ id: string }>,
  preferred: string | undefined
): string {
  if (!options.length) return "";
  if (preferred && options.some((o) => o.id === preferred)) return preferred;
  return options[0].id;
}

export default function Home() {
  // Gate all interactive UI until client mount so SSR HTML matches
  // (avoids localStorage + extension attribute hydration noise).
  const [hydrated, setHydrated] = useState(false);

  const [mode, setMode] = useState<Mode>("single");
  const [sourceA, setSourceA] = useState<SourceConfig>(() =>
    defaultSource("lmstudio")
  );
  const [sourceB, setSourceB] = useState<SourceConfig>(() =>
    defaultSource("lmstudio")
  );
  const [systemPrompt, setSystemPrompt] = useState(
    "You are a helpful assistant. Be accurate and brief."
  );
  /** Global fast path — off only when you want full thinking models */
  const [fastMode, setFastMode] = useState(true);
  /** Per-source personality (Dialectic Arena–style roster + random) */
  const [personalityA, setPersonalityA] = useState<PersonalityId>("concise");
  const [personalityB, setPersonalityB] = useState<PersonalityId>("helpful");
  const [customPersonalityA, setCustomPersonalityA] = useState("");
  const [customPersonalityB, setCustomPersonalityB] = useState("");
  const [debateStanceA, setDebateStanceA] = useState("");
  const [debateStanceB, setDebateStanceB] = useState("");
  const [debateConviction, setDebateConviction] =
    useState<DebateConviction>("inviolable");
  const [runtimeA, setRuntimeA] = useState<SourceRuntime>(emptyRuntime);
  const [runtimeB, setRuntimeB] = useState<SourceRuntime>(emptyRuntime);
  const [catalogCache, setCatalogCache] = useState<Record<string, ModelRow[]>>({});
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<PreparedAttachment[]>([]);
  const [attaching, setAttaching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<AbHistoryItem[]>([]);
  const [status, setStatus] = useState("");
  const [apiConfigOpen, setApiConfigOpen] = useState(false);
  const [configuredKeysCount, setConfiguredKeysCount] = useState<number | undefined>(undefined);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportMode, setExportMode] = useState<"export" | "clear">("export");
  const [helpOpen, setHelpOpen] = useState(false);
  const [attachHelpOpen, setAttachHelpOpen] = useState(false);
  const [activePort, setActivePort] = useState("3000");
  const [clientName, setClientName] = useState(DEFAULT_CLIENT_NAME);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(DEFAULT_CLIENT_NAME);
  const [chatName, setChatName] = useState("");
  const [editingChatName, setEditingChatName] = useState(false);
  const [chatNameDraft, setChatNameDraft] = useState("");
  const [sessionId] = useState(() => newSessionId());
  const [sessionMetrics, setSessionMetrics] = useState<QueryMetric[]>([]);
  const [liveGen, setLiveGen] = useState<LiveGenStats | null>(null);
  const [sidebarOpenMobile, setSidebarOpenMobile] = useState(false);
  const [autopilotRounds, setAutopilotRounds] = useState(3); // 0 = ∞ Until Stopped; N rounds = N*2 turns
  const [autopilotCustomMode, setAutopilotCustomMode] = useState(false);
  const [autoJudgeDebate, setAutoJudgeDebate] = useState(true);
  const [autopilotDelayMs, setAutopilotDelayMs] = useState(800);
  const [autopilotRunning, setAutopilotRunning] = useState(false);
  const [autopilotProgress, setAutopilotProgress] = useState<{
    turn: number;
    total: number;
    speaker: "a" | "b";
  } | null>(null);
  const [captureCopied, setCaptureCopied] = useState(false);
  const [refereeTarget, setRefereeTarget] = useState<"a" | "b" | "custom">("a");
  const [sourceReferee, setSourceReferee] = useState<SourceConfig>(() =>
    defaultSource("lmstudio")
  );
  const [refereeCriteria, setRefereeCriteria] = useState("");
  const [refereeRunning, setRefereeRunning] = useState(false);
  const [refereeScanning, setRefereeScanning] = useState(false);
  const [refereeScanNote, setRefereeScanNote] = useState("");
  const [benchSlots, setBenchSlots] = useState<BenchSlot[]>(() => [
    { id: "bench-1", provider: "lmstudio", model: "", baseUrl: "" },
    { id: "bench-2", provider: "lmstudio", model: "", baseUrl: "" },
    { id: "bench-3", provider: "lmstudio", model: "", baseUrl: "" },
    { id: "bench-4", provider: "lmstudio", model: "", baseUrl: "" },
  ]);
  const [benchJudgeSource, setBenchJudgeSource] = useState<SourceConfig>(() => ({
    ...defaultSource("lmstudio"),
    enableThinking: true,
    maxTokens: FAST_DEFAULTS.thinkingMaxTokens,
  }));
  const [benchJudgeCriteria, setBenchJudgeCriteria] = useState("");
  const [benchAutoJudge, setBenchAutoJudge] = useState(true);
  const [benchRuns, setBenchRuns] = useState<BenchRun[]>([]);
  const benchRunsRef = useRef<BenchRun[]>([]);
  useEffect(() => {
    benchRunsRef.current = benchRuns;
  }, [benchRuns]);
  const [benchRunning, setBenchRunning] = useState(false);
  const [benchActiveIndex, setBenchActiveIndex] = useState(0);
  const [benchJudgeRunning, setBenchJudgeRunning] = useState(false);
  const [benchSuiteProgress, setBenchSuiteProgress] = useState<{
    current: number;
    total: number;
    name?: string;
  } | null>(null);
  const benchAbortRef = useRef(false);
  const autopilotAbortRef = useRef(false);
  const autoJudgePendingRef = useRef(false);
  const messagesRef = useRef(messages);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [lmStudioDefaultBaseUrl, setLmStudioDefaultBaseUrl] = useState<string>(
    DEFAULT_LM_STUDIO_BASE_URL
  );
  const [layoutMode, setLayoutMode] = useState<"classic" | "bridge">(() => {
    if (typeof window === "undefined") return "bridge";
    const saved = window.localStorage.getItem("mattchat-lcars-mode");
    if (saved === "classic") return "classic";
    return "bridge";
  });
  const switchLayout = useCallback((next: "classic" | "bridge") => {
    setLayoutMode(next);
    try {
      window.localStorage.setItem("mattchat-lcars-mode", next);
    } catch {
      /* ignore */
    }
  }, []);
  const [topMenuOpen, setTopMenuOpen] = useState(false);
  const topMenuRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(false);
  const sourceARef = useRef(sourceA);
  const sourceBRef = useRef(sourceB);
  const genStartMsRef = useRef(0);
  /** Throttle live strip updates so we don't re-render every token */
  const liveLastUiMsRef = useRef(0);

  useEffect(() => {
    sourceARef.current = sourceA;
    sourceBRef.current = sourceB;
  }, [sourceA, sourceB]);

  useEffect(() => {
    if (!topMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (topMenuRef.current && !topMenuRef.current.contains(e.target as Node)) {
        setTopMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTopMenuOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [topMenuOpen]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/status", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data || typeof data.lmStudioDefaultBaseUrl !== "string") return;
        const url = data.lmStudioDefaultBaseUrl.trim();
        if (!url) return;
        setLmStudioDefaultBaseUrl(url);
        setSourceA((prev) =>
          prev.provider === "lmstudio" &&
          (!prev.baseUrl || prev.baseUrl === DEFAULT_LM_STUDIO_BASE_URL)
            ? { ...prev, baseUrl: url }
            : prev
        );
        setSourceB((prev) =>
          prev.provider === "lmstudio" &&
          (!prev.baseUrl || prev.baseUrl === DEFAULT_LM_STUDIO_BASE_URL)
            ? { ...prev, baseUrl: url }
            : prev
        );
      })
      .catch(() => {
        /* ignore */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const applyClientName = useCallback((raw: string) => {
    const next = raw.trim().slice(0, 48) || DEFAULT_CLIENT_NAME;
    setClientName(next);
    setNameDraft(next);
    setEditingName(false);
  }, []);

  const recordMetric = useCallback((row: QueryMetric) => {
    setSessionMetrics((prev) => [...prev, row]);
  }, []);

  const sessionTokenTotals = useMemo(() => {
    let prompt = 0;
    let completion = 0;
    let total = 0;
    let withUsage = 0;
    for (const m of sessionMetrics) {
      if (m.promptTokens != null) prompt += m.promptTokens;
      if (m.completionTokens != null) completion += m.completionTokens;
      if (m.totalTokens != null) {
        total += m.totalTokens;
        withUsage += 1;
      }
    }
    return {
      prompt,
      completion,
      total,
      withUsage,
      queries: sessionMetrics.length,
    };
  }, [sessionMetrics]);

  const sessionSideTotals = useMemo(() => {
    const a = { out: 0, thinking: 0, total: 0, queries: 0 };
    const b = { out: 0, thinking: 0, total: 0, queries: 0 };
    for (const m of sessionMetrics) {
      const target = m.pane === "a" ? a : m.pane === "b" ? b : null;
      if (!target) continue;
      target.queries += 1;
      const outTok = m.completionTokens ?? 0;
      const thinkTok = m.reasoningTokens ?? 0;
      const totTok = m.totalTokens ?? outTok + thinkTok;
      target.out += outTok;
      target.thinking += thinkTok;
      target.total += totTok;
    }
    return { a, b };
  }, [sessionMetrics]);

  const pushLiveGen = useCallback(
    (opts: {
      label: string;
      content?: string;
      thinking?: string;
      continueRound?: number;
      force?: boolean;
      exact?: boolean;
      outTokens?: number;
      thinkingTokens?: number;
      promptTokens?: number | null;
      totalTokens?: number | null;
    }) => {
      const now = Date.now();
      if (!opts.force && now - liveLastUiMsRef.current < 120) return;
      liveLastUiMsRef.current = now;
      const start = genStartMsRef.current || now;
      const elapsedMs = Math.max(1, now - start);
      const outTokens =
        opts.outTokens ?? estimateTokens(opts.content || "");
      const thinkingTokens =
        opts.thinkingTokens ?? estimateTokens(opts.thinking || "");
      const all = outTokens + thinkingTokens;
      setLiveGen({
        active: true,
        label: opts.label,
        outTokens,
        thinkingTokens,
        tokensPerSec: tokensPerSecond(all, elapsedMs),
        elapsedMs,
        continueRound: opts.continueRound,
        exact: opts.exact,
        promptTokens: opts.promptTokens,
        totalTokens: opts.totalTokens,
      });
    },
    []
  );

  // Keep tok/s ticking even when the model is quiet for a moment
  useEffect(() => {
    if (!busy || !liveGen?.active) return;
    const id = window.setInterval(() => {
      setLiveGen((prev) => {
        if (!prev?.active) return prev;
        const elapsedMs = Math.max(1, Date.now() - (genStartMsRef.current || Date.now()));
        const all = prev.outTokens + prev.thinkingTokens;
        return {
          ...prev,
          elapsedMs,
          tokensPerSec: tokensPerSecond(all, elapsedMs),
        };
      });
    }, 400);
    return () => window.clearInterval(id);
  }, [busy, liveGen?.active]);

  // Hydrate prefs client-side only. Never contacts LM Studio.
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      try {
      // Drop older storage versions (duplicate history keys, old defaults, etc.)
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && /^mattchat-v\d+$/.test(k) && k !== STORAGE_KEY) {
            localStorage.removeItem(k);
            i -= 1;
          }
        }
      } catch {
        /* ignore */
      }

      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.sourceA) {
          const a = parsed.sourceA as SourceConfig;
          const maxTokens =
            typeof a.maxTokens === "number" && a.maxTokens >= 2048
              ? a.maxTokens
              : FAST_DEFAULTS.maxTokens;
          setSourceA({
            ...a,
            label: undefined,
            // Never reinstate a stale hard-coded catalog default (e.g. qwen).
            // Empty LM Studio model → server uses the already-loaded instance.
            model: a.model?.trim() || "",
            maxTokens,
          });
        }
        if (parsed.sourceB) {
          const b = parsed.sourceB as SourceConfig;
          const maxTokens =
            typeof b.maxTokens === "number" && b.maxTokens >= 2048
              ? b.maxTokens
              : FAST_DEFAULTS.maxTokens;
          setSourceB({
            ...b,
            label: undefined,
            model: b.model?.trim() || "",
            maxTokens,
          });
        }
        if (parsed.systemPrompt) setSystemPrompt(parsed.systemPrompt);
        if (parsed.personalityA) setPersonalityA(parsed.personalityA);
        if (parsed.personalityB) setPersonalityB(parsed.personalityB);
        if (typeof parsed.customPersonalityA === "string") setCustomPersonalityA(parsed.customPersonalityA);
        if (typeof parsed.customPersonalityB === "string") setCustomPersonalityB(parsed.customPersonalityB);
        if (typeof parsed.debateStanceA === "string") setDebateStanceA(parsed.debateStanceA);
        if (typeof parsed.debateStanceB === "string") setDebateStanceB(parsed.debateStanceB);
        if (
          parsed.debateConviction === "inviolable" ||
          parsed.debateConviction === "firm" ||
          parsed.debateConviction === "standard"
        ) {
          setDebateConviction(parsed.debateConviction);
        }
        if (typeof parsed.fastMode === "boolean") setFastMode(parsed.fastMode);
        if (typeof parsed.clientName === "string" && parsed.clientName.trim()) {
          const rawName = parsed.clientName.trim().slice(0, 48);
          const n =
            rawName.toLowerCase() === "catchat" ? DEFAULT_CLIENT_NAME : rawName;
          setClientName(n);
          setNameDraft(n);
        }
        if (typeof parsed.chatName === "string") {
          const rawChat = parsed.chatName.trim().slice(0, 64);
          setChatName(rawChat);
          setChatNameDraft(rawChat);
        }
        // Mode is intentionally NOT restored — Single is always the default.
        setMode("single");
        if (Array.isArray(parsed.history)) {
          setHistory(sanitizeHistory(parsed.history as AbHistoryItem[]));
        }
      }
      // Restore Multi-Model Serial Evaluation queue & history safely
      const restoredBench = deserializeBenchState(
        localStorage.getItem(BENCH_STORAGE_KEY)
      );
      if (restoredBench) {
        if (restoredBench.slots.length >= 2) {
          setBenchSlots(restoredBench.slots);
        }
        if (restoredBench.judgeSource) {
          const js = restoredBench.judgeSource;
          setBenchJudgeSource((prev) => ({
            ...prev,
            provider: js.provider,
            model: js.model,
            baseUrl: js.baseUrl || "",
          }));
        }
        if (typeof restoredBench.judgeCriteria === "string") {
          setBenchJudgeCriteria(restoredBench.judgeCriteria);
        }
        setBenchAutoJudge(restoredBench.autoJudge);
        if (restoredBench.runs.length) {
          setBenchRuns(restoredBench.runs);
        }
      }
    } catch {
      /* ignore corrupt storage */
    }
    // Always land in Single, even with no saved prefs
    setMode("single");
    setHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist Multi-Model state safely (skip while actively streaming to avoid hot writes)
  useEffect(() => {
    if (!hydrated || benchRunning || benchJudgeRunning) return;
    try {
      localStorage.setItem(
        BENCH_STORAGE_KEY,
        serializeBenchState({
          slots: benchSlots,
          judgeSource: {
            provider: benchJudgeSource.provider,
            model: benchJudgeSource.model,
            baseUrl: benchJudgeSource.baseUrl,
          },
          judgeCriteria: benchJudgeCriteria,
          autoJudge: benchAutoJudge,
          runs: benchRuns,
        })
      );
    } catch {
      /* ignore storage quota errors */
    }
  }, [
    hydrated,
    benchRunning,
    benchJudgeRunning,
    benchSlots,
    benchJudgeSource.provider,
    benchJudgeSource.model,
    benchJudgeSource.baseUrl,
    benchJudgeCriteria,
    benchAutoJudge,
    benchRuns,
  ]);

  // Persist after hydration only
  useEffect(() => {
    if (!hydrated) return;
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        sourceA,
        sourceB,
        systemPrompt,
        personalityA,
        personalityB,
        customPersonalityA,
        customPersonalityB,
        debateStanceA,
        debateStanceB,
        debateConviction,
        fastMode,
        clientName,
        chatName,
        // Do not persist mode — Single is always default on load
        history,
      })
    );
  }, [
    hydrated,
    sourceA,
    sourceB,
    systemPrompt,
    personalityA,
    personalityB,
    customPersonalityA,
    customPersonalityB,
    debateStanceA,
    debateStanceB,
    debateConviction,
    fastMode,
    clientName,
    chatName,
    history,
  ]);

  // Keep browser tab title in sync with the custom client & chat name
  useEffect(() => {
    if (!hydrated) return;
    const cName = clientName || DEFAULT_CLIENT_NAME;
    document.title = chatName.trim() ? `${chatName.trim()} · ${cName}` : cName;
  }, [hydrated, clientName, chatName]);

  // Focus the inline rename field when editing
  useEffect(() => {
    if (editingName) {
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
    }
  }, [editingName]);

  // Global shortcuts: "?" opens Help, Alt+1..4 switches station modes, "/" focuses composer
  useEffect(() => {
    if (!hydrated) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && !autopilotRunning) {
        if (e.key === "1") { e.preventDefault(); setMode("single"); return; }
        if (e.key === "2") { e.preventDefault(); setMode("ab"); return; }
        if (e.key === "3") { e.preventDefault(); setMode("autopilot"); return; }
        if (e.key === "4") { e.preventDefault(); setMode("bench"); return; }
      }
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName?.toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        t?.isContentEditable
      ) {
        return;
      }
      if (e.key === "?") {
        e.preventDefault();
        setHelpOpen(true);
        return;
      }
      if (e.key === "/") {
        const composer = document.querySelector("textarea") as HTMLTextAreaElement | null;
        if (composer) {
          e.preventDefault();
          composer.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hydrated, autopilotRunning]);

  // Keep source flags aligned with Fast mode toggle
  useEffect(() => {
    if (!hydrated) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const patch: Partial<SourceConfig> = fastMode
        ? {
            enableThinking: false,
            maxTokens: FAST_DEFAULTS.maxTokens,
            temperature: FAST_DEFAULTS.temperature,
          }
        : {
            enableThinking: true,
            maxTokens: FAST_DEFAULTS.thinkingMaxTokens,
          };
      setSourceA((s) => ({ ...s, ...patch }));
      setSourceB((s) => ({ ...s, ...patch }));
      if (fastMode) setPersonalityA("concise");
    });
    return () => {
      cancelled = true;
    };
  }, [fastMode, hydrated]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, busy]);

  /**
   * Keep source.model locked to a ● loaded LM Studio id after Scan.
   * Prevents the dropdown showing Qwen while state still has a stale Gemma
   * (chat would then request the wrong model).
   */
  useEffect(() => {
    if (!hydrated) return;
    const sync = (
      provider: ProviderId,
      model: string,
      modelDetails: SourceRuntime["modelDetails"],
      defaultModelId: string,
      setSource: typeof setSourceA
    ) => {
      if (!isLmStudio(provider)) return;
      const loaded = modelDetails
        .filter((m) => m.loaded === true)
        .map((m) => m.id);
      if (!loaded.length) return;
      if (model && modelDetails.some((m) => m.id === model)) return;
      const next =
        (defaultModelId && loaded.includes(defaultModelId)
          ? defaultModelId
          : loaded[0]) || model;
      if (!next || next === model) return;
      setSource((s) => ({ ...s, model: next, label: undefined }));
    };
    sync(sourceA.provider, sourceA.model, runtimeA.modelDetails, runtimeA.defaultModelId, setSourceA);
    sync(sourceB.provider, sourceB.model, runtimeB.modelDetails, runtimeB.defaultModelId, setSourceB);
  }, [
    hydrated,
    sourceA.provider,
    sourceA.model,
    runtimeA.modelDetails,
    runtimeA.defaultModelId,
    sourceB.provider,
    sourceB.model,
    runtimeB.modelDetails,
    runtimeB.defaultModelId,
  ]);

  /**
   * One-click speed path: only last few turns + one system message.
   * Never re-hit /api/models from here — catalog is separate from chat.
   */
  // Fast mode: tiny history → better Metal TTFT. Thinking mode: a bit more context.
  const maxTurns = fastMode ? FAST_DEFAULTS.maxTurns : 6;

  const transcriptMessages = useMemo((): ChatMessage[] => {
    const base: ChatMessage[] = [];
    for (const m of messages) {
      if (m.kind === "user") base.push({ role: "user", content: m.content });
      if (m.kind === "assistant")
        base.push({ role: "assistant", content: m.content });
    }
    if (base.length > maxTurns * 2) {
      return base.slice(-(maxTurns * 2));
    }
    return base;
  }, [messages, maxTurns]);

  const buildMessagesForSource = useCallback(
    (
      userContent: string | ContentPart[],
      composed: { system: string; personalityName: string; personalityId: string }
    ): ChatMessage[] => {
      const out: ChatMessage[] = [
        { role: "system", content: composed.system },
      ];
      out.push(...transcriptMessages);
      out.push({ role: "user", content: userContent });
      return out;
    },
    [transcriptMessages]
  );

  const prepareFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (!list.length) return;
    setAttaching(true);
    setStatus(`Preparing ${list.length} file(s)…`);
    const prepared: PreparedAttachment[] = [];

    for (const file of list) {
      const kind = classifyFile(file);
      const base = {
        id: uid(),
        name: file.name,
        mime: file.type || "application/octet-stream",
        size: file.size,
        kind,
      };

      try {
        if (file.size > MAX_MEDIA_BYTES && (kind === "image" || kind === "audio" || kind === "video")) {
          prepared.push({
            ...base,
            error: `File too large (max ${formatBytes(MAX_MEDIA_BYTES)})`,
          });
          continue;
        }

        if (kind === "image" || kind === "audio" || kind === "video") {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = () =>
              reject(new Error(`Failed to read ${kind}`));
            reader.readAsDataURL(file);
          });
          if (kind === "audio") {
            prepared.push({
              ...base,
              dataUrl,
              base64: dataUrlToBase64(dataUrl),
              audioFormat: audioFormatFromFile(file),
            });
          } else {
            prepared.push({ ...base, dataUrl });
          }
          continue;
        }

        if (kind === "unknown") {
          prepared.push({
            ...base,
            error:
              "Unsupported type — use PDF, DOCX, text, image, audio, or video",
          });
          continue;
        }

        const form = new FormData();
        form.append("file", file);
        const res = await fetch("/api/extract", { method: "POST", body: form });
        const json = await res.json();
        if (!res.ok || json.error) {
          prepared.push({
            ...base,
            error: json.error || `Extract failed (${res.status})`,
          });
          continue;
        }
        prepared.push({
          ...base,
          kind: (json.kind as PreparedAttachment["kind"]) || kind,
          text: json.text,
          pages: json.pages,
          truncated: json.truncated,
        });
      } catch (err) {
        prepared.push({
          ...base,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    setAttachments((prev) => [...prev, ...prepared].slice(0, 12));
    setAttaching(false);
    const ok = prepared.filter((p) => !p.error).length;
    const bad = prepared.filter((p) => p.error).length;
    setStatus(
      `Attached ${ok} file(s)` +
        (bad ? ` · ${bad} failed` : "") +
        (ok ? " · ready to analyze" : "")
    );
  };

  const removeAttachment = (id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  const buildUserPayload = (
    prompt: string,
    atts: PreparedAttachment[]
  ): { display: string; apiContent: string | ContentPart[] } => {
    const docContext = buildAttachmentContext(atts);
    const textBody = [prompt, docContext].filter(Boolean).join("\n\n");
    const images = atts.filter((a) => a.kind === "image" && a.dataUrl);
    const audios = atts.filter(
      (a) => a.kind === "audio" && a.base64 && a.audioFormat
    );
    const videos = atts.filter((a) => a.kind === "video" && a.dataUrl);

    const needsParts =
      images.length > 0 || audios.length > 0 || videos.length > 0;
    if (!needsParts) {
      return { display: textBody || prompt, apiContent: textBody || prompt };
    }

    const parts: ContentPart[] = [
      {
        type: "text",
        text:
          textBody ||
          prompt ||
          "Analyze the attached media (images / audio / video).",
      },
    ];
    for (const img of images) {
      if (img.dataUrl) {
        parts.push({
          type: "image_url",
          image_url: { url: img.dataUrl },
        });
      }
    }
    for (const aud of audios) {
      if (aud.base64 && aud.audioFormat) {
        parts.push({
          type: "input_audio",
          input_audio: { data: aud.base64, format: aud.audioFormat },
        });
      }
    }
    // Video: no universal OpenAI chat part; send as data URL under image_url
    // for servers that accept video/* inline (Gemini-compatible stacks).
    for (const vid of videos) {
      if (vid.dataUrl) {
        parts.push({
          type: "image_url",
          image_url: { url: vid.dataUrl },
        });
      }
    }
    return { display: textBody || prompt, apiContent: parts };
  };

  const setRuntime = (which: "a" | "b", patch: Partial<SourceRuntime>) => {
    if (which === "a") setRuntimeA((r) => ({ ...r, ...patch }));
    else setRuntimeB((r) => ({ ...r, ...patch }));
  };

  /**
   * Manual only — never auto-called on load, poll, or send.
   * Chat uses /api/chat only (one request per Send).
   * On failure we keep the previous catalog so the Scan control stays usable.
   */
  const fetchModels = useCallback(async (which: "a" | "b") => {
    if (busyRef.current) {
      setStatus("Generation in progress — scan blocked until it finishes.");
      return;
    }

    const source = which === "a" ? sourceARef.current : sourceBRef.current;

    setRuntime(which, {
      conn: "loading",
      message: "Scanning models…",
    });

    try {
      const res = await fetch("/api/models", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...mattchatHeaders(),
        },
        body: JSON.stringify({
          provider: source.provider,
          baseUrl: source.baseUrl || undefined,
        }),
      });

      let json: {
        ok?: boolean;
        error?: string;
        models?: string[];
        defaultModelId?: string;
        modelDetails?: Array<{ id: string; loaded?: boolean }>;
        loadedModels?: string[];
        baseURL?: string;
        listSource?: string;
        diagnostics?: string[];
        hasLoadState?: boolean;
      } = {};
      try {
        json = await res.json();
      } catch {
        throw new Error(
          `Scan failed (${res.status}) — non-JSON response from /api/models`
        );
      }

      if (!res.ok || json.ok === false) {
        // Preserve prior models/details so the Scan/Retry button never
        // disappears when the catalog layout collapses.
        setRuntime(which, {
          conn: "error",
          message: json.error || `Failed to list models (${res.status})`,
          diagnostics: Array.isArray(json.diagnostics) ? json.diagnostics : [],
        });
        setStatus(
          `${which.toUpperCase()} scan failed — fix Base URL / key, then Retry`
        );
        return;
      }

      const models = (json.models as string[]) || [];
      const defaultModelId =
        typeof json.defaultModelId === "string" ? json.defaultModelId : "";
      const modelDetails: ModelRow[] = Array.isArray(json.modelDetails)
        ? json.modelDetails.map(
            (m: {
              id: string;
              loaded?: boolean;
              loadedContextLength?: number;
              maxContextLength?: number;
            }) => ({
              id: m.id,
              // loaded may be undefined for remote OpenAI-compat hosts
              loaded:
                typeof m.loaded === "boolean" ? m.loaded : undefined,
              loadedContextLength:
                typeof m.loadedContextLength === "number"
                  ? m.loadedContextLength
                  : undefined,
              maxContextLength:
                typeof m.maxContextLength === "number"
                  ? m.maxContextLength
                  : undefined,
            })
          )
        : models.map((id: string) => ({ id }));

      const loadedModels = modelDetails
        .filter((m) => m.loaded === true)
        .map((m) => m.id);
      const serverLoaded = Array.isArray(json.loadedModels)
        ? json.loadedModels
        : [];
      const loadedUnion = Array.from(
        new Set([...loadedModels, ...serverLoaded])
      );
      const diagnostics: string[] = Array.isArray(json.diagnostics)
        ? [...json.diagnostics]
        : [];
      const listSource =
        typeof json.listSource === "string" ? json.listSource : "";

      // LM Studio hard rule: if anything is ● loaded, selection MUST be one of
      // those ids. Never keep a stale catalog pick (e.g. Gemma) over loaded Qwen.
      let selected = pickBestModel({
        provider: source.provider,
        models,
        defaultModelId,
        current: source.model,
        loadedModels: loadedUnion,
      });
      if (isLmStudio(source.provider) && loadedUnion.length > 0) {
        if (!loadedUnion.includes(selected)) {
          selected =
            (defaultModelId && loadedUnion.includes(defaultModelId)
              ? defaultModelId
              : loadedUnion[0]) || selected;
        }
      } else if (
        isLmStudio(source.provider) &&
        !loadedUnion.length &&
        defaultModelId
      ) {
        // Remote catalog-only: prefer server default (often first = active),
        // then fuzzy-match current against catalog (qwen3.6-27b etc.).
        const fuzzy = models.find(
          (id) =>
            id === source.model ||
            id.toLowerCase().includes((source.model || "").toLowerCase()) ||
            (source.model || "").toLowerCase().includes(id.toLowerCase())
        );
        selected = defaultModelId || fuzzy || selected || models[0] || "";
      }

      const loadedCount = loadedUnion.length;
      const loadedCtx =
        modelDetails.find((m) => m.loaded && m.loadedContextLength)
          ?.loadedContextLength ??
        modelDetails.find((m) => m.id === selected)?.loadedContextLength;
      const maxCtx =
        modelDetails.find((m) => m.loaded && m.maxContextLength)
          ?.maxContextLength ??
        modelDetails.find((m) => m.id === selected)?.maxContextLength;

      if (loadedCtx != null) {
        diagnostics.push(
          `Loaded context (n_ctx): ${loadedCtx.toLocaleString()}` +
            (maxCtx != null ? ` · GGUF max ${maxCtx.toLocaleString()}` : "")
        );
        if (loadedCtx < 16384) {
          diagnostics.push(
            `Generation is limited by loaded context (${loadedCtx}), not Max tokens alone. ` +
              `In LM Studio, unload and reload the model with context ≥ 32k–49k if you need long Board memos.`
          );
        }
      }

      const hostNote =
        typeof json.baseURL === "string" && json.baseURL
          ? ` · ${json.baseURL}`
          : "";
      const ctxShort =
        loadedCtx != null ? ` · ctx ${loadedCtx.toLocaleString()}` : "";
      const msg = !models.length
        ? isLmStudio(source.provider)
          ? `Server reachable, but no models found${hostNote}`
          : `No models returned${hostNote}`
        : isLmStudio(source.provider) && loadedCount > 0
          ? `${models.length} models · ${loadedCount} loaded · ${shortModel(selected)}${ctxShort}${hostNote}`
          : isLmStudio(source.provider)
            ? `${models.length} models · no ● load state (${listSource || "catalog"})${hostNote} — pick your loaded model`
            : `${models.length} models · ${shortModel(selected)}${hostNote}`;

      const runtime: SourceRuntime = {
        models,
        modelDetails,
        defaultModelId:
          isLmStudio(source.provider) && loadedUnion.length
            ? loadedUnion.includes(defaultModelId)
              ? defaultModelId
              : loadedUnion[0]
            : defaultModelId,
        conn: models.length || selected ? "ok" : "error",
        message: msg,
        diagnostics,
        listSource,
        hasLoadState: loadedCount > 0,
      };
      if (modelDetails.length > 0) {
        const cacheKey = `${source.provider}::${(source.baseUrl || "").trim()}`;
        setCatalogCache((prev) => ({ ...prev, [cacheKey]: modelDetails }));
      }

      const nextBaseUrl =
        isLmStudio(source.provider) || source.provider === "custom"
          ? typeof json.baseURL === "string" && json.baseURL
            ? json.baseURL
            : undefined
          : undefined;

      if (which === "a") {
        setSourceA((s) => ({
          ...s,
          // Always write the resolved selection — never fall back to a stale
          // Gemma id when Scan found a loaded model.
          model: selected || s.model,
          ...(nextBaseUrl ? { baseUrl: nextBaseUrl } : {}),
          label: undefined,
        }));
        setRuntimeA(runtime);
      } else {
        setSourceB((s) => ({
          ...s,
          model: selected || s.model,
          ...(nextBaseUrl ? { baseUrl: nextBaseUrl } : {}),
          label: undefined,
        }));
        setRuntimeB(runtime);
      }

      if (selected) {
        setStatus(
          `${which.toUpperCase()}: ${sourceLabel(source.provider, selected)}` +
            (loadedCtx != null
              ? ` · loaded ctx ${loadedCtx.toLocaleString()}` +
                (maxCtx != null && maxCtx !== loadedCtx
                  ? ` (GGUF max ${maxCtx.toLocaleString()})`
                  : "")
              : "")
        );
      } else {
        setStatus(`${which.toUpperCase()}: scan complete — no model selected`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Keep prior catalog; only flip connection state + message
      setRuntime(which, {
        conn: "error",
        message,
      });
      setStatus(`${which.toUpperCase()} scan failed — ${message}`);
    }
  }, []);

  const refreshKeysCount = useCallback(async () => {
    try {
      const res = await fetch("/api/keys", { cache: "no-store" });
      if (!res.ok) return;
      const json = await res.json();
      const slots = (json.slots || []) as Array<{
        id: string;
        configured: boolean;
        baseUrl?: string;
      }>;
      const configured = slots.filter((s) => s.configured).length;
      setConfiguredKeysCount(configured);

      const lmSlot = slots.find((s) => s.id === "lmstudio");
      if (lmSlot?.baseUrl) {
        setSourceA((s) => (s.provider === "lmstudio" && !s.baseUrl ? { ...s, baseUrl: lmSlot.baseUrl } : s));
        setSourceB((s) => (s.provider === "lmstudio" && !s.baseUrl ? { ...s, baseUrl: lmSlot.baseUrl } : s));
      }
      const customSlot = slots.find((s) => s.id === "custom");
      if (customSlot?.baseUrl) {
        setSourceA((s) => (s.provider === "custom" && !s.baseUrl ? { ...s, baseUrl: customSlot.baseUrl } : s));
        setSourceB((s) => (s.provider === "custom" && !s.baseUrl ? { ...s, baseUrl: customSlot.baseUrl } : s));
      }
    } catch {
      /* ignore */
    }
  }, []);

  const handleKeysUpdated = useCallback(() => {
    void refreshKeysCount();
    void fetchModels("a");
    if (mode === "ab") void fetchModels("b");
  }, [refreshKeysCount, fetchModels, mode]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      void refreshKeysCount();
      if (typeof window !== "undefined" && window.location.port) {
        setActivePort(window.location.port);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [refreshKeysCount]);

  // Auto-scan Session A on mount so available models populate the dropdown right away.
  const initialScanDoneRef = useRef(false);
  useEffect(() => {
    if (!hydrated || initialScanDoneRef.current) return;
    initialScanDoneRef.current = true;
    void fetchModels("a");
  }, [hydrated, fetchModels]);

  // Auto-scan Session B when entering A/B or Debate if its provider/host hasn't been scanned yet.
  useEffect(() => {
    if (!hydrated) return;
    if (mode !== "ab" && mode !== "autopilot") return;
    const keyB = `${sourceB.provider}::${(sourceB.baseUrl || "").trim()}`;
    if (catalogCache[keyB]?.length || runtimeB.conn !== "idle") return;
    void fetchModels("b");
  }, [hydrated, mode, sourceB.provider, sourceB.baseUrl, catalogCache, runtimeB.conn, fetchModels]);

  const updateSource = (which: "a" | "b", patch: Partial<SourceConfig>) => {
    if (which === "a") setSourceA((s) => ({ ...s, ...patch }));
    else setSourceB((s) => ({ ...s, ...patch }));
  };

  const openExport = (mode: "export" | "clear") => {
    if (mode === "clear") {
      abortRef.current?.abort();
      setBusy(false);
      busyRef.current = false;
    }
    setExportMode(mode);
    setExportOpen(true);
  };

  const applyExportAndMaybeClear = (opts: {
    csvFilename: string;
    chatFilename: string;
    saveMetrics: boolean;
    saveChat: boolean;
    sessionNote: string;
    abQualityNote: string;
    clearAfter: boolean;
  }) => {
    const transcript = messages as unknown as TranscriptMessage[];
    const saved = runSessionExport({
      metrics: sessionMetrics,
      messages: transcript,
      sessionId,
      exportOpts: {
        csvFilename: opts.csvFilename,
        chatFilename: opts.chatFilename,
        saveMetrics: opts.saveMetrics,
        saveChat: opts.saveChat,
        sessionNote: opts.sessionNote,
        abQualityNote: opts.abQualityNote,
      },
    });

    const bits: string[] = [];
    if (saved.csvName) bits.push(`metrics → ${saved.csvName}`);
    if (saved.chatName) bits.push(`chat → ${saved.chatName}`);
    if (opts.abQualityNote.trim()) bits.push("A/B note included");
    if (opts.sessionNote.trim()) bits.push("session notes included");

    if (opts.clearAfter) {
      setMessages([]);
      setBenchRuns([]);
      setHistory([]);
      setAttachments([]);
      setInput("");
      setSessionMetrics([]);
      setStatus(
        bits.length
          ? `Exported ${bits.join(" · ")}. Chats cleared.`
          : "All chats cleared (nothing exported)."
      );
    } else {
      setStatus(
        bits.length ? `Exported ${bits.join(" · ")}.` : "Nothing selected to export."
      );
    }
    setExportOpen(false);
  };

  const hasAbInSession =
    messages.some(
      (m) => m.kind === "ab" || m.kind === "autopilot" || m.kind === "referee"
    ) ||
    sessionMetrics.some((m) => m.mode === "ab" || m.mode === "autopilot") ||
    history.length > 0;

  const setWinner = (msgId: string, winner: "a" | "b" | "tie") => {
    setMessages((prev) => {
      const next = prev.map((m) =>
        m.id === msgId && m.kind === "ab" ? { ...m, winner } : m
      );
      const msg = next.find((m) => m.id === msgId);
      if (msg?.kind === "ab") {
        const entry: AbHistoryItem = {
          // Unique React key even if the same A/B turn is re-judged
          id: `${msgId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          at: new Date().toISOString(),
          prompt: msg.prompt,
          aLabel: msg.a.label || sourceLabel(sourceA.provider, sourceA.model),
          bLabel: msg.b.label || sourceLabel(sourceB.provider, sourceB.model),
          winner,
        };
        setHistory((h) => {
          // Drop prior votes for this A/B turn (old plain msgId or msgId-*)
          const without = h.filter(
            (x) => x.id !== msgId && !x.id.startsWith(`${msgId}-`)
          );
          return sanitizeHistory([entry, ...without]);
        });
      }
      return next;
    });
  };

  const canSend = useMemo(() => {
    if (busy || attaching) return false;
    const hasText = input.trim().length > 0;
    const hasFiles = attachments.some((a) => !a.error);
    if (!hasText && !hasFiles) return false;
    if (mode === "bench") {
      if (benchRunning || benchJudgeRunning) return false;
      const validSlots = benchSlots.filter(
        (s) => isLmStudio(s.provider) || s.model.trim().length > 0
      );
      return validSlots.length >= 2;
    }
    // LM Studio: empty model is ok — server pins to whatever is already loaded.
    // Other providers need an explicit model id.
    if (!isLmStudio(sourceA.provider) && !sourceA.model.trim()) return false;
    if (
      (mode === "ab" || mode === "autopilot") &&
      !isLmStudio(sourceB.provider) &&
      !sourceB.model.trim()
    ) {
      return false;
    }
    return true;
  }, [
    input,
    busy,
    attaching,
    attachments,
    sourceA.model,
    sourceA.provider,
    sourceB.model,
    sourceB.provider,
    mode,
    benchRunning,
    benchJudgeRunning,
    benchSlots,
  ]);

  /**
   * If a prior Scan showed which models are loaded, avoid chatting against an
   * unloaded id (LM Studio hangs for a long time while swapping). Prefer the
   * loaded model automatically.
   */
  const ensureLoadedLmModel = useCallback(
    (which: "a" | "b"): SourceConfig => {
      const source = which === "a" ? sourceA : sourceB;
      if (!isLmStudio(source.provider)) return source;
      if (source.model.trim()) return source;
      const details =
        which === "a"
          ? runtimeA.modelDetails
          : runtimeB.modelDetails.length > 0
            ? runtimeB.modelDetails
            : sourceB.provider === sourceA.provider
              ? runtimeA.modelDetails
              : [];
      const defaultId =
        which === "a"
          ? runtimeA.defaultModelId
          : runtimeB.defaultModelId ||
            (sourceB.provider === sourceA.provider ? runtimeA.defaultModelId : "");
      const loaded = details.filter((m) => m.loaded).map((m) => m.id);
      if (!loaded.length) return source;
      const nextModel =
        (defaultId && loaded.includes(defaultId) ? defaultId : loaded[0]) ||
        source.model;
      if (!nextModel || nextModel === source.model) return source;
      const next = { ...source, model: nextModel, label: undefined };
      if (which === "a") setSourceA(next);
      else setSourceB(next);
      return next;
    },
    [
      sourceA,
      sourceB,
      runtimeA.modelDetails,
      runtimeA.defaultModelId,
      runtimeB.modelDetails,
      runtimeB.defaultModelId,
    ]
  );

  const stopAutopilot = useCallback(() => {
    autopilotAbortRef.current = true;
    autoJudgePendingRef.current = true;
    abortRef.current?.abort();
    setAutopilotRunning(false);
    setAutopilotProgress(null);
    setBusy(false);
    busyRef.current = false;
    setStatus("Debate stopped — judging completed rounds…");
  }, []);

  const resetAllChats = useCallback(() => {
    benchAbortRef.current = true;
    autopilotAbortRef.current = true;
    abortRef.current?.abort();
    setBusy(false);
    busyRef.current = false;
    setAutopilotRunning(false);
    setAutopilotProgress(null);
    setBenchRunning(false);
    setBenchJudgeRunning(false);
    setLiveGen(null);
    setMessages([]);
    setBenchRuns([]);
    setHistory([]);
    setAttachments([]);
    setInput("");
    setSessionMetrics([]);
    try {
      localStorage.removeItem(BENCH_STORAGE_KEY);
    } catch {
      /* ignore */
    }
    setStatus("All chats and multi-model runs cleared.");
  }, []);

  const stopCurrentRun = useCallback(() => {
    if (autopilotRunning) {
      stopAutopilot();
      return;
    }
    if (benchRunning || benchJudgeRunning) {
      benchAbortRef.current = true;
    }
    abortRef.current?.abort();
    setBusy(false);
    busyRef.current = false;
    setBenchRunning(false);
    setBenchJudgeRunning(false);
    setLiveGen(null);
    setStatus("Stopped");
  }, [autopilotRunning, stopAutopilot, benchRunning, benchJudgeRunning]);

  useEffect(() => {
    if (!busy && !autopilotRunning) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        stopCurrentRun();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, autopilotRunning, stopCurrentRun]);

  const aggregateDebate = useCallback(
    (includeVerdict = true) => {
      const currentMsgs = messagesRef.current;
      const topicMsg = currentMsgs.find(
        (m): m is Extract<UiMessage, { kind: "user" }> => m.kind === "user"
      );
      const turns = currentMsgs.filter(
        (m): m is Extract<UiMessage, { kind: "autopilot" }> =>
          m.kind === "autopilot"
      );
      const latestVerdict = includeVerdict
        ? [...currentMsgs]
            .reverse()
            .find(
              (m): m is Extract<UiMessage, { kind: "referee" }> =>
                m.kind === "referee"
            )
        : undefined;

      const persName = (id: PersonalityId, custom: string) => {
        if (id === "custom") return custom.trim() ? "Custom" : "Custom (empty)";
        return PERSONALITIES.find((p) => p.id === id)?.name || id;
      };

      return aggregateDebateMarkdown({
        sessionId,
        topic: topicMsg?.content,
        sideA: {
          provider: sourceA.provider,
          model: sourceA.model,
          personality: persName(personalityA, customPersonalityA),
          label: sourceLabel(sourceA.provider, sourceA.model),
        },
        sideB: {
          provider: sourceB.provider,
          model: sourceB.model,
          personality: persName(personalityB, customPersonalityB),
          label: sourceLabel(sourceB.provider, sourceB.model),
        },
        turns: turns.map((t) => ({
          turn: t.turn,
          speaker: t.speaker,
          label: t.label,
          model: t.model,
          content: t.content,
          thinking: t.thinking,
          error: t.error,
          tokens: t.tokens,
          timing: t.timing,
        })),
        sessionTotals: sessionSideTotals,
        verdict: latestVerdict
          ? {
              sourceLabel: latestVerdict.sourceLabel,
              model: latestVerdict.model,
              criteria: latestVerdict.criteria,
              winner: latestVerdict.winner,
              content: latestVerdict.content,
              thinking: latestVerdict.thinking,
              error: latestVerdict.error,
              timing: latestVerdict.timing,
            }
          : null,
      });
    },
    [
      sessionId,
      sourceA,
      sourceB,
      personalityA,
      personalityB,
      customPersonalityA,
      customPersonalityB,
      sessionSideTotals,
    ]
  );

  const buildAbReport = useCallback(
    (abMsg: Extract<UiMessage, { kind: "ab" }>) => {
      return buildConsolidatedAbReportMarkdown({
        sessionId,
        startIso: abMsg.startIso,
        prompt: abMsg.prompt,
        sideA: {
          provider: abMsg.a.provider || sourceA.provider,
          model: abMsg.a.model,
          label: abMsg.a.label,
          personality: abMsg.a.personality,
          text: abMsg.a.text,
          thinking: abMsg.a.thinking,
          error: abMsg.a.error,
          durationMs: abMsg.a.timing?.durationMs ?? abMsg.a.latencyMs,
          ttftMs: abMsg.a.timing?.ttftMs ?? abMsg.a.ttftMs,
          answerTtftMs: abMsg.a.timing?.answerTtftMs,
          tokens: abMsg.a.tokens,
        },
        sideB: {
          provider: abMsg.b.provider || sourceB.provider,
          model: abMsg.b.model,
          label: abMsg.b.label,
          personality: abMsg.b.personality,
          text: abMsg.b.text,
          thinking: abMsg.b.thinking,
          error: abMsg.b.error,
          durationMs: abMsg.b.timing?.durationMs ?? abMsg.b.latencyMs,
          ttftMs: abMsg.b.timing?.ttftMs ?? abMsg.b.ttftMs,
          answerTtftMs: abMsg.b.timing?.answerTtftMs,
          tokens: abMsg.b.tokens,
        },
        sessionTotals: sessionSideTotals,
        humanVote: abMsg.winner,
        verdict: abMsg.abVerdict
          ? {
              sourceLabel: abMsg.abVerdict.sourceLabel,
              model: abMsg.abVerdict.model,
              criteria: abMsg.abVerdict.criteria,
              winner: abMsg.abVerdict.winner,
              content: abMsg.abVerdict.content,
              thinking: abMsg.abVerdict.thinking,
              error: abMsg.abVerdict.error,
              timing: abMsg.abVerdict.timing,
            }
          : null,
      });
    },
    [sessionId, sourceA.provider, sourceB.provider, sessionSideTotals]
  );

  const captureTranscriptMarkdown = useCallback(() => {
    if (mode === "autopilot") {
      return aggregateDebate(true);
    }
    return messagesToMarkdown(messages as unknown as TranscriptMessage[], {
      sessionId,
      sessionNote: `Mode: ${mode} · Session A: ${sourceLabel(sourceA.provider, sourceA.model)} · Session B: ${sourceLabel(sourceB.provider, sourceB.model)}`,
    });
  }, [mode, aggregateDebate, messages, sessionId, sourceA, sourceB]);

  const copyCapturedTranscript = useCallback(async () => {
    if (!messages.length) return;
    try {
      await navigator.clipboard.writeText(captureTranscriptMarkdown());
      setCaptureCopied(true);
      setStatus(
        mode === "autopilot"
          ? "Aggregated debate transcript copied to clipboard."
          : "Captured conversation copied to clipboard."
      );
      setTimeout(() => setCaptureCopied(false), 2000);
    } catch {
      setStatus("Clipboard copy failed — use Aggregate .md instead.");
    }
  }, [messages.length, captureTranscriptMarkdown, mode]);

  const downloadCapturedTranscript = useCallback(
    (overrideMarkdown?: string) => {
      const text = overrideMarkdown ?? captureTranscriptMarkdown();
      if (!text.trim()) return;
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const prefix = mode === "autopilot" ? "mattchat-debate" : "mattchat-autopilot";
      downloadChatMarkdown(`${prefix}-${stamp}.md`, text);
      setStatus(
        mode === "autopilot"
          ? "Aggregated debate saved as a single Markdown file."
          : "Captured conversation downloaded as Markdown."
      );
    },
    [captureTranscriptMarkdown, mode]
  );

  const scanRefereeModels = useCallback(async () => {
    if (busyRef.current || refereeScanning) return;
    setRefereeScanning(true);
    setRefereeScanNote("Scanning…");
    try {
      const res = await fetch("/api/models", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...mattchatHeaders(),
        },
        body: JSON.stringify({
          provider: sourceReferee.provider,
          baseUrl: sourceReferee.baseUrl || undefined,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        models?: string[];
        defaultModelId?: string;
        modelDetails?: Array<{ id: string; loaded?: boolean }>;
      };
      if (!res.ok || json.ok === false) {
        setRefereeScanNote(json.error || `Scan failed (${res.status})`);
        return;
      }
      const models = Array.isArray(json.models) ? json.models : [];
      const details: ModelRow[] = Array.isArray(json.modelDetails)
        ? json.modelDetails.map((m) => ({
            id: m.id,
            loaded: typeof m.loaded === "boolean" ? m.loaded : undefined,
          }))
        : models.map((id) => ({ id }));
      const cacheKey = `${sourceReferee.provider}::${(sourceReferee.baseUrl || "").trim()}`;
      setCatalogCache((prev) => ({ ...prev, [cacheKey]: details }));
      if (!sourceReferee.model.trim() || !models.includes(sourceReferee.model)) {
        const picked =
          (json.defaultModelId && models.includes(json.defaultModelId)
            ? json.defaultModelId
            : models[0]) || sourceReferee.model;
        if (picked) {
          setSourceReferee((prev) => ({ ...prev, model: picked, label: undefined }));
        }
      }
      setRefereeScanNote(
        models.length ? `${models.length} model(s) ready` : "No models found"
      );
    } catch (err) {
      setRefereeScanNote(err instanceof Error ? err.message : "Scan failed");
    } finally {
      setRefereeScanning(false);
    }
  }, [sourceReferee.provider, sourceReferee.baseUrl, sourceReferee.model, refereeScanning]);

  const getRefereeCatalog = useCallback((): ModelRow[] => {
    const refUrl = (sourceReferee.baseUrl || "").trim();
    const directKey = `${sourceReferee.provider}::${refUrl}`;
    if (catalogCache[directKey]?.length) return catalogCache[directKey];

    if (sourceReferee.provider === "lmstudio") {
      if (isLmStudio(sourceA.provider) && runtimeA.modelDetails.length) {
        return runtimeA.modelDetails;
      }
      if (isLmStudio(sourceB.provider) && runtimeB.modelDetails.length) {
        return runtimeB.modelDetails;
      }
      for (const [k, rows] of Object.entries(catalogCache)) {
        if (k.startsWith("lmstudio::") && rows.length) return rows;
      }
    }
    return [];
  }, [
    sourceReferee.provider,
    sourceReferee.baseUrl,
    catalogCache,
    sourceA.provider,
    sourceB.provider,
    runtimeA.modelDetails,
    runtimeB.modelDetails,
  ]);

  const resolveActiveRefereeSource = useCallback((): SourceConfig => {
    if (refereeTarget === "a") return ensureLoadedLmModel("a");
    if (refereeTarget === "b") return ensureLoadedLmModel("b");

    let next = { ...sourceReferee };
    if (isLmStudio(next.provider)) {
      if (!next.baseUrl?.trim()) {
        next.baseUrl =
          (isLmStudio(sourceA.provider) && sourceA.baseUrl?.trim()) ||
          (isLmStudio(sourceB.provider) && sourceB.baseUrl?.trim()) ||
          DEFAULT_LM_STUDIO_BASE_URL;
      }
      if (!next.model.trim()) {
        const cat = getRefereeCatalog();
        const loaded = cat.find((m) => m.loaded)?.id || cat[0]?.id;
        if (loaded) next = { ...next, model: loaded, label: undefined };
      }
    }
    return next;
  }, [
    refereeTarget,
    sourceReferee,
    sourceA.provider,
    sourceA.baseUrl,
    sourceB.provider,
    sourceB.baseUrl,
    getRefereeCatalog,
    ensureLoadedLmModel,
  ]);

  const runReferee = useCallback(async () => {
    if (busyRef.current || refereeRunning) return;
    const completedTurns = messagesRef.current.filter(
      (m): m is Extract<UiMessage, { kind: "autopilot" }> =>
        m.kind === "autopilot" && !m.error && Boolean(m.content.trim())
    );
    if (completedTurns.length === 0) {
      setStatus("Run at least one debate turn before summoning the AI Referee.");
      return;
    }

    const activeRefSource = resolveActiveRefereeSource();

    if (!isLmStudio(activeRefSource.provider) && !activeRefSource.model.trim()) {
      setStatus("Select or enter a Referee model first.");
      return;
    }

    const aggregated = aggregateDebate(false);
    const refMessages = buildRefereeMessages(aggregated, refereeCriteria);
    const refLabel = `Referee · ${sourceLabel(activeRefSource.provider, activeRefSource.model)}`;

    setRefereeRunning(true);
    setBusy(true);
    busyRef.current = true;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const refStartIso = nowIso();
    genStartMsRef.current = Date.now();
    liveLastUiMsRef.current = 0;
    setLiveGen({
      active: true,
      label: `AI Referee (${shortModel(activeRefSource.model)})`,
      outTokens: 0,
      thinkingTokens: 0,
      tokensPerSec: 0,
      elapsedMs: 0,
    });
    setStatus(
      `AI Referee (${shortModel(activeRefSource.model)}) is judging the aggregated debate…`
    );

    const msgId = uid();
    setMessages((prev) => [
      ...prev,
      {
        id: msgId,
        kind: "referee",
        sourceLabel: refLabel,
        model: activeRefSource.model,
        criteria: refereeCriteria.trim() || undefined,
        content: "",
        thinking: "",
        thinkingActive: false,
        loading: true,
        timing: { startIso: refStartIso },
        aggregatedMarkdown: aggregated,
      },
    ]);

    let finalReply = "";
    let finalThinking = "";

    try {
      let lastContent = "";
      let lastThinking = "";
      const result = await streamChatComplete({
        source: activeRefSource,
        messages: refMessages,
        signal: controller.signal,
        onThinking: (_chunk, full) => {
          lastThinking = full;
          pushLiveGen({
            label: `AI Referee (${shortModel(activeRefSource.model)})`,
            thinking: full,
            content: lastContent,
          });
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === msgId && msg.kind === "referee"
                ? { ...msg, thinking: full, thinkingActive: true }
                : msg
            )
          );
        },
        onDelta: (_chunk, full) => {
          lastContent = full;
          pushLiveGen({
            label: `AI Referee (${shortModel(activeRefSource.model)})`,
            thinking: lastThinking,
            content: full,
          });
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === msgId && msg.kind === "referee"
                ? { ...msg, content: full, thinkingActive: false }
                : msg
            )
          );
        },
      });

      finalReply = result.text || lastContent;
      finalThinking = result.thinking || lastThinking;
      const winner = parseRefereeWinner(finalReply);
      const endIso = nowIso();

      recordMetric({
        sessionId,
        queryId: msgId,
        timestampIso: refStartIso,
        mode: "autopilot",
        pane: "referee",
        provider: activeRefSource.provider,
        model: activeRefSource.model,
        label: refLabel,
        personality: "AI Referee",
        promptPreview: promptPreview(
          `Referee judgment (${completedTurns.length} turns)`
        ),
        promptChars: aggregated.length,
        responseChars: finalReply.length,
        thinkingChars: finalThinking.length,
        latencyMs: result.latencyMs ?? null,
        ttftMs: result.ttftMs ?? null,
        answerTtftMs: result.answerTtftMs ?? null,
        promptTokens: result.usage?.promptTokens ?? null,
        completionTokens: result.usage?.completionTokens ?? null,
        totalTokens: result.usage?.totalTokens ?? null,
        reasoningTokens: result.usage?.reasoningTokens ?? null,
        error: "",
      });

      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === msgId && msg.kind === "referee"
            ? {
                ...msg,
                content: finalReply,
                thinking: finalThinking,
                thinkingActive: false,
                winner,
                loading: false,
                timing: {
                  startIso: refStartIso,
                  endIso,
                  durationMs:
                    result.latencyMs ??
                    Date.now() - new Date(refStartIso).getTime(),
                  ttftMs: result.ttftMs,
                  answerTtftMs: result.answerTtftMs,
                },
              }
            : msg
        )
      );

      setStatus(
        winner
          ? `AI Referee verdict delivered — Winner: ${
              winner === "tie" ? "Tie / Draw" : `Session ${winner.toUpperCase()}`
            }.`
          : "AI Referee verdict delivered."
      );
    } catch (err) {
      const errMsg =
        (err as Error).name === "AbortError"
          ? "Referee judging stopped."
          : err instanceof Error
            ? err.message
            : String(err);
      const endIso = nowIso();
      setMessages((prev) =>
        prev.map((msg) =>
          msg.id === msgId && msg.kind === "referee"
            ? {
                ...msg,
                error: errMsg,
                content: errMsg,
                loading: false,
                thinkingActive: false,
                timing: {
                  startIso: refStartIso,
                  endIso,
                  durationMs: Date.now() - new Date(refStartIso).getTime(),
                },
              }
            : msg
        )
      );
      setStatus(`AI Referee error: ${errMsg}`);
    } finally {
      setLiveGen((prev) => (prev ? { ...prev, active: false } : prev));
      setRefereeRunning(false);
      setBusy(false);
      busyRef.current = false;
    }
  }, [
    refereeRunning,
    aggregateDebate,
    refereeCriteria,
    sessionId,
    recordMetric,
    pushLiveGen,
    resolveActiveRefereeSource,
  ]);

  const runAbReferee = useCallback(
    async (abMsgId: string) => {
      if (busyRef.current || autopilotRunning || refereeRunning) return;
      const abMsg = messages.find(
        (m): m is Extract<UiMessage, { kind: "ab" }> =>
          m.id === abMsgId && m.kind === "ab"
      );
      if (!abMsg || abMsg.a.loading || abMsg.b.loading) {
        setStatus("Wait for both Side A and Side B to finish before judging.");
        return;
      }

      const activeRefSource = resolveActiveRefereeSource();

      if (!isLmStudio(activeRefSource.provider) && !activeRefSource.model.trim()) {
        setStatus("Select or enter a Referee model first.");
        return;
      }

      const reportMd = buildAbReport({ ...abMsg, abVerdict: undefined });
      const refMessages = buildAbRefereeMessages(reportMd, refereeCriteria);
      const refLabel = `Referee · ${sourceLabel(activeRefSource.provider, activeRefSource.model)}`;

      setRefereeRunning(true);
      setBusy(true);
      busyRef.current = true;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const refStartIso = nowIso();
      genStartMsRef.current = Date.now();
      liveLastUiMsRef.current = 0;
      setLiveGen({
        active: true,
        label: `AI Referee (${shortModel(activeRefSource.model)})`,
        outTokens: 0,
        thinkingTokens: 0,
        tokensPerSec: 0,
        elapsedMs: 0,
      });
      setStatus(
        `AI Referee (${shortModel(activeRefSource.model)}) is judging A/B comparison…`
      );

      setMessages((prev) =>
        prev.map((m) =>
          m.id === abMsgId && m.kind === "ab"
            ? {
                ...m,
                abVerdict: {
                  sourceLabel: refLabel,
                  model: activeRefSource.model,
                  criteria: refereeCriteria.trim() || undefined,
                  content: "",
                  thinking: "",
                  thinkingActive: false,
                  loading: true,
                  timing: { startIso: refStartIso },
                },
              }
            : m
        )
      );

      try {
        let lastContent = "";
        let lastThinking = "";
        const result = await streamChatComplete({
          source: activeRefSource,
          messages: refMessages,
          signal: controller.signal,
          onThinking: (_chunk, full) => {
            lastThinking = full;
            pushLiveGen({
              label: `AI Referee (${shortModel(activeRefSource.model)})`,
              thinking: full,
              content: lastContent,
            });
            setMessages((prev) =>
              prev.map((m) =>
                m.id === abMsgId && m.kind === "ab" && m.abVerdict
                  ? {
                      ...m,
                      abVerdict: {
                        ...m.abVerdict,
                        thinking: full,
                        thinkingActive: true,
                      },
                    }
                  : m
              )
            );
          },
          onDelta: (_chunk, full) => {
            lastContent = full;
            pushLiveGen({
              label: `AI Referee (${shortModel(activeRefSource.model)})`,
              thinking: lastThinking,
              content: full,
            });
            setMessages((prev) =>
              prev.map((m) =>
                m.id === abMsgId && m.kind === "ab" && m.abVerdict
                  ? {
                      ...m,
                      abVerdict: {
                        ...m.abVerdict,
                        content: full,
                        thinkingActive: false,
                      },
                    }
                  : m
              )
            );
          },
        });

        const finalReply = result.text || lastContent;
        const finalThinking = result.thinking || lastThinking;
        const winner = parseRefereeWinner(finalReply);
        const endIso = nowIso();

        recordMetric({
          sessionId,
          queryId: `${abMsgId}-referee`,
          timestampIso: refStartIso,
          mode: "ab",
          pane: "referee",
          provider: activeRefSource.provider,
          model: activeRefSource.model,
          label: refLabel,
          personality: "AI Referee",
          promptPreview: promptPreview(abMsg.prompt),
          promptChars: reportMd.length,
          responseChars: finalReply.length,
          thinkingChars: finalThinking.length,
          latencyMs: result.latencyMs ?? null,
          ttftMs: result.ttftMs ?? null,
          answerTtftMs: result.answerTtftMs ?? null,
          promptTokens: result.usage?.promptTokens ?? null,
          completionTokens: result.usage?.completionTokens ?? null,
          totalTokens: result.usage?.totalTokens ?? null,
          reasoningTokens: result.usage?.reasoningTokens ?? null,
          error: "",
        });

        setMessages((prev) =>
          prev.map((m) =>
            m.id === abMsgId && m.kind === "ab" && m.abVerdict
              ? {
                  ...m,
                  abVerdict: {
                    ...m.abVerdict,
                    content: finalReply,
                    thinking: finalThinking,
                    thinkingActive: false,
                    winner,
                    loading: false,
                    timing: {
                      startIso: refStartIso,
                      endIso,
                      durationMs:
                        result.latencyMs ??
                        Date.now() - new Date(refStartIso).getTime(),
                      ttftMs: result.ttftMs,
                      answerTtftMs: result.answerTtftMs,
                    },
                  },
                }
              : m
          )
        );

        setStatus(
          winner
            ? `A/B Referee verdict delivered — Quality Winner: ${
                winner === "tie" ? "Tie / Draw" : `Side ${winner.toUpperCase()}`
              }.`
            : "A/B Referee verdict delivered."
        );
      } catch (err) {
        const errMsg =
          (err as Error).name === "AbortError"
            ? "Referee judging stopped."
            : err instanceof Error
              ? err.message
              : String(err);
        const endIso = nowIso();
        setMessages((prev) =>
          prev.map((m) =>
            m.id === abMsgId && m.kind === "ab" && m.abVerdict
              ? {
                  ...m,
                  abVerdict: {
                    ...m.abVerdict,
                    error: errMsg,
                    content: errMsg,
                    loading: false,
                    thinkingActive: false,
                    timing: {
                      startIso: refStartIso,
                      endIso,
                      durationMs: Date.now() - new Date(refStartIso).getTime(),
                    },
                  },
                }
              : m
          )
        );
        setStatus(`A/B Referee error: ${errMsg}`);
      } finally {
        setLiveGen((prev) => (prev ? { ...prev, active: false } : prev));
        setRefereeRunning(false);
        setBusy(false);
        busyRef.current = false;
      }
    },
    [
      autopilotRunning,
      refereeRunning,
      messages,
      buildAbReport,
      refereeCriteria,
      sessionId,
      recordMetric,
      pushLiveGen,
      resolveActiveRefereeSource,
    ]
  );

  const runAutopilot = async (
    seedPrompt: string,
    turnsToRun: number,
    attsSnapshot: PreparedAttachment[] = []
  ) => {
    const activeA = ensureLoadedLmModel("a");
    const activeB = ensureLoadedLmModel("b");

    autopilotAbortRef.current = false;
    setAutopilotRunning(true);
    setBusy(true);
    busyRef.current = true;
    abortRef.current?.abort();

    const existingAutopilot = messages.filter(
      (m): m is Extract<UiMessage, { kind: "autopilot" }> =>
        m.kind === "autopilot" && !m.error && Boolean(m.content.trim())
    );
    const existingSeed =
      messages.find((m): m is Extract<UiMessage, { kind: "user" }> => m.kind === "user")
        ?.content || seedPrompt;

    const baseTurnOffset = existingAutopilot.length;
    const effectiveLimit = turnsToRun === 0 ? 100 : turnsToRun;
    const totalTurns = turnsToRun === 0 ? 0 : baseTurnOffset + effectiveLimit;

    // Seed message when starting or when user supplies a fresh prompt
    if (seedPrompt.trim()) {
      const { display } = buildUserPayload(seedPrompt, attsSnapshot);
      setMessages((m) => [
        ...m,
        {
          id: uid(),
          kind: "user",
          content: display,
          attachmentNames: attsSnapshot.map((a) => a.name),
          attachmentPreviews: attsSnapshot.map(preparedToPreview),
          startIso: nowIso(),
        },
      ]);
    }

    const composedA = composeSystemPrompt(
      systemPrompt,
      personalityA,
      customPersonalityA
    );
    const composedB = composeSystemPrompt(
      systemPrompt,
      personalityB,
      customPersonalityB
    );

    // Reconstruct per-speaker perspective histories so each session sees its own replies as assistant
    // and the peer's replies as user.
    const historyA: ChatMessage[] = [];
    const historyB: ChatMessage[] = [];
    if (existingAutopilot.length === 0) {
      historyA.push({ role: "user", content: seedPrompt });
    } else {
      historyA.push({ role: "user", content: existingSeed });
      for (const m of existingAutopilot) {
        if (m.speaker === "a") {
          historyA.push({ role: "assistant", content: m.content });
          historyB.push({
            role: "user",
            content:
              historyB.length === 0
                ? `Topic: ${existingSeed}\n\nSession A says:\n${m.content}`
                : m.content,
          });
        } else {
          historyB.push({ role: "assistant", content: m.content });
          historyA.push({ role: "user", content: m.content });
        }
      }
      if (seedPrompt.trim()) {
        historyA.push({ role: "user", content: seedPrompt });
        historyB.push({ role: "user", content: seedPrompt });
      }
    }

    const lastSpeaker = existingAutopilot[existingAutopilot.length - 1]?.speaker;
    let currentSpeaker: "a" | "b" = lastSpeaker === "a" ? "b" : "a";

    try {
      for (let i = 0; i < effectiveLimit; i++) {
        if (autopilotAbortRef.current) break;

        const turnNum = baseTurnOffset + i + 1;
        const roundNum = Math.ceil(turnNum / 2);
        const totalRoundsCount = totalTurns > 0 ? Math.ceil(totalTurns / 2) : 0;
        const speaker = currentSpeaker;
        const source = speaker === "a" ? activeA : activeB;
        const composed = speaker === "a" ? composedA : composedB;
        const oppComposed = speaker === "a" ? composedB : composedA;
        const selfPersonaLabel =
          composed.personalityName && composed.personalityName !== "None"
            ? composed.personalityName
            : `Session ${speaker.toUpperCase()}`;
        const oppPersonaLabel =
          oppComposed.personalityName && oppComposed.personalityName !== "None"
            ? oppComposed.personalityName
            : `Session ${speaker === "a" ? "B" : "A"}`;
        const resolvedModel =
          source.model ||
          (speaker === "a"
            ? runtimeA.defaultModelId || runtimeA.models[0]
            : runtimeB.defaultModelId ||
              runtimeB.models[0] ||
              (sourceB.provider === sourceA.provider
                ? runtimeA.defaultModelId || runtimeA.models[0]
                : "")) ||
          "";
        const speakerLabel = `${selfPersonaLabel} · ${sourceLabel(source.provider, resolvedModel)}`;

        setAutopilotProgress({ turn: turnNum, total: totalTurns, speaker });
        setStatus(
          `Debate Round ${roundNum}${totalRoundsCount ? `/${totalRoundsCount}` : ""} · ${selfPersonaLabel} (${shortModel(source.model)}) responding…`
        );

        const controller = new AbortController();
        abortRef.current = controller;
        const turnStartIso = nowIso();
        genStartMsRef.current = Date.now();
        liveLastUiMsRef.current = 0;
        setLiveGen({
          active: true,
          label: `Auto ${turnNum}/${totalTurns} · ${speaker.toUpperCase()}`,
          outTokens: 0,
          thinkingTokens: 0,
          tokensPerSec: 0,
          elapsedMs: 0,
        });

        const msgId = uid();
        setMessages((m) => [
          ...m,
          {
            id: msgId,
            kind: "autopilot",
            turn: turnNum,
            totalTurns,
            speaker,
            personaName: composed.personalityName,
            content: "",
            thinking: "",
            thinkingActive: false,
            label: speakerLabel,
            model: resolvedModel,
            loading: true,
            timing: { startIso: turnStartIso },
          },
        ]);

        const peerHistory = speaker === "a" ? historyA : historyB;
        const debateWindow = Math.max(maxTurns * 2, 12);
        const recentHistory =
          peerHistory.length > debateWindow
            ? [peerHistory[0], ...peerHistory.slice(-(debateWindow - 1))]
            : peerHistory;
        const debateSystem = buildDebateTurnSystemPrompt({
          speaker,
          selfPersonaName: selfPersonaLabel,
          opponentPersonaName: oppPersonaLabel,
          baseSystem: composed.system,
          topic: existingSeed || seedPrompt,
          selfStance: speaker === "a" ? debateStanceA : debateStanceB,
          opponentStance: speaker === "a" ? debateStanceB : debateStanceA,
          conviction: debateConviction,
          roundNumber: roundNum,
          totalRounds: totalRoundsCount,
        });
        const apiMessages: ChatMessage[] = [
          {
            role: "system",
            content: debateSystem,
          },
          ...recentHistory,
        ];

        let finalReply = "";
        let finalThinking = "";
        let hadError = "";

        try {
          let lastContent = "";
          let lastThinking = "";
          const result = await streamChatComplete({
            source,
            messages: apiMessages,
            signal: controller.signal,
            onThinking: (_chunk, full) => {
              lastThinking = full;
              pushLiveGen({
                label: `Auto ${turnNum}/${totalTurns} · ${speaker.toUpperCase()}`,
                content: lastContent,
                thinking: full,
              });
              setMessages((prev) =>
                prev.map((msg) =>
                  msg.id === msgId && msg.kind === "autopilot"
                    ? { ...msg, thinking: full, thinkingActive: true }
                    : msg
                )
              );
            },
            onDelta: (_chunk, full) => {
              lastContent = full;
              pushLiveGen({
                label: `Auto ${turnNum}/${totalTurns} · ${speaker.toUpperCase()}`,
                content: full,
                thinking: lastThinking,
              });
              setMessages((prev) =>
                prev.map((msg) =>
                  msg.id === msgId && msg.kind === "autopilot"
                    ? { ...msg, content: full, thinkingActive: false }
                    : msg
                )
              );
            },
          });

          const endIso = nowIso();
          hadError = result.error || "";
          finalReply = result.error
            ? lastContent || result.error
            : result.text.trim()
              ? result.text
              : lastContent;
          finalThinking = result.thinking || lastThinking || "";

          recordMetric({
            sessionId,
            queryId: msgId,
            timestampIso: endIso,
            mode: "autopilot",
            pane: speaker,
            provider: source.provider,
            model: result.meta?.model || source.model,
            label: result.meta?.label || speakerLabel,
            personality: composed.personalityName,
            promptPreview: promptPreview(
              String(apiMessages[apiMessages.length - 1]?.content || seedPrompt)
            ),
            promptChars: String(
              apiMessages[apiMessages.length - 1]?.content || ""
            ).length,
            responseChars: finalReply.length,
            thinkingChars: finalThinking.length,
            latencyMs: result.latencyMs ?? null,
            ttftMs: result.ttftMs ?? null,
            answerTtftMs: result.answerTtftMs ?? null,
            promptTokens: result.usage?.promptTokens ?? null,
            completionTokens: result.usage?.completionTokens ?? null,
            totalTokens: result.usage?.totalTokens ?? null,
            reasoningTokens: result.usage?.reasoningTokens ?? null,
            error: hadError,
          });

          const turnDurMs =
            result.latencyMs ?? Date.now() - new Date(turnStartIso).getTime();
          const turnOutTok =
            result.usage?.completionTokens ?? estimateTokens(finalReply);
          const turnThinkTok =
            result.usage?.reasoningTokens ?? estimateTokens(finalThinking);
          const turnTotalTok =
            result.usage?.totalTokens ?? turnOutTok + turnThinkTok;

          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === msgId && msg.kind === "autopilot"
                ? {
                    ...msg,
                    content: finalReply,
                    thinking: finalThinking,
                    thinkingActive: false,
                    error: hadError || undefined,
                    loading: false,
                    label: speakerLabel,
                    model: result.meta?.model || resolvedModel || source.model,
                    tokens: {
                      outTokens: turnOutTok,
                      thinkingTokens: turnThinkTok,
                      promptTokens: result.usage?.promptTokens ?? null,
                      totalTokens: turnTotalTok,
                      tokensPerSec: tokensPerSecond(
                        turnOutTok + turnThinkTok,
                        turnDurMs
                      ),
                      exact: result.usage?.completionTokens != null,
                    },
                    timing: {
                      startIso: turnStartIso,
                      endIso,
                      durationMs: turnDurMs,
                      ttftMs: result.ttftMs,
                      answerTtftMs: result.answerTtftMs,
                    },
                  }
                : msg
            )
          );
        } catch (err) {
          if ((err as Error).name === "AbortError" || autopilotAbortRef.current) {
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === msgId && msg.kind === "autopilot"
                  ? { ...msg, loading: false, thinkingActive: false }
                  : msg
              )
            );
            break;
          }
          hadError = err instanceof Error ? err.message : String(err);
          const endIso = nowIso();
          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === msgId && msg.kind === "autopilot"
                ? {
                    ...msg,
                    error: hadError,
                    content: hadError,
                    loading: false,
                    thinkingActive: false,
                    timing: {
                      startIso: turnStartIso,
                      endIso,
                      durationMs:
                        Date.now() - new Date(turnStartIso).getTime(),
                    },
                  }
                : msg
            )
          );
        }

        if (hadError || autopilotAbortRef.current) {
          if (hadError) {
            setStatus(`Autopilot paused on Turn ${turnNum}: ${hadError}`);
          }
          break;
        }

        // Feed this reply to the other session
        if (speaker === "a") {
          historyA.push({ role: "assistant", content: finalReply });
          historyB.push({
            role: "user",
            content:
              historyB.length === 0
                ? `Topic: ${existingSeed || seedPrompt}\n\nSession A says:\n${finalReply}`
                : finalReply,
          });
        } else {
          historyB.push({ role: "assistant", content: finalReply });
          historyA.push({ role: "user", content: finalReply });
        }

        currentSpeaker = speaker === "a" ? "b" : "a";

        if (i < effectiveLimit - 1 && autopilotDelayMs > 0) {
          await new Promise((r) => setTimeout(r, autopilotDelayMs));
        }
      }

      if (!autopilotAbortRef.current) {
        setStatus(
          `Debate complete — conversation captured.${autoJudgeDebate ? " Summoning AI Referee…" : ""}`
        );
      }
      setLiveGen((prev) => (prev ? { ...prev, active: false } : prev));
    } finally {
      setAutopilotRunning(false);
      setAutopilotProgress(null);
      setBusy(false);
      busyRef.current = false;
      const stoppedByUser = autoJudgePendingRef.current;
      autoJudgePendingRef.current = false;
      const shouldJudge =
        stoppedByUser || (!autopilotAbortRef.current && autoJudgeDebate);
      if (shouldJudge) {
        setTimeout(() => {
          const hasCompleted = messagesRef.current.some(
            (m) =>
              m.kind === "autopilot" && !m.error && Boolean(m.content.trim())
          );
          if (hasCompleted) {
            void runReferee();
          } else if (stoppedByUser) {
            setStatus("Debate stopped before any turn completed.");
          }
        }, 80);
      }
    }
  };

  // Auto-populate empty Multi-Model LM Studio slots & judge when LM Studio catalog is scanned
  useEffect(() => {
    const lmModels = runtimeA.modelDetails;
    if (!lmModels.length) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setBenchSlots((prev) => {
        const hasEmpty = prev.some((s) => s.provider === "lmstudio" && !s.model.trim());
        if (!hasEmpty) return prev;
        let cursor = 0;
        const used = new Set(prev.map((s) => s.model).filter(Boolean));
        return prev.map((s) => {
          if (s.provider !== "lmstudio" || s.model.trim()) return s;
          while (cursor < lmModels.length && used.has(lmModels[cursor].id)) {
            cursor += 1;
          }
          const pick = lmModels[cursor]?.id || lmModels[0]?.id || "";
          if (pick) used.add(pick);
          return {
            ...s,
            model: pick,
            baseUrl: s.baseUrl || sourceA.baseUrl || lmStudioDefaultBaseUrl,
          };
        });
      });
      setBenchJudgeSource((prev) => {
        if (prev.provider !== "lmstudio" || prev.model.trim()) return prev;
        const loaded = lmModels.find((m) => m.loaded)?.id || lmModels[0]?.id || "";
        return loaded
          ? {
              ...prev,
              model: loaded,
              baseUrl: prev.baseUrl || sourceA.baseUrl || lmStudioDefaultBaseUrl,
            }
          : prev;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [runtimeA.modelDetails, sourceA.baseUrl, lmStudioDefaultBaseUrl]);

  const scanBenchProvider = useCallback(
    async (provider: ProviderId, baseUrl?: string) => {
      try {
        const res = await fetch("/api/models", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...mattchatHeaders(),
          },
          body: JSON.stringify({ provider, baseUrl: baseUrl || undefined }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          models?: string[];
          modelDetails?: Array<{ id: string; loaded?: boolean }>;
        };
        if (!res.ok || json.ok === false) return;
        const details: ModelRow[] = Array.isArray(json.modelDetails)
          ? json.modelDetails.map((m) => ({
              id: m.id,
              loaded: typeof m.loaded === "boolean" ? m.loaded : undefined,
            }))
          : (json.models || []).map((id) => ({ id }));
        if (details.length) {
          setCatalogCache((prev) => ({ ...prev, [provider]: details }));
        }
      } catch {
        /* ignore */
      }
    },
    []
  );

  const runBenchJudge = useCallback(
    async (runId: string) => {
      const target = benchRunsRef.current.find((r) => r.id === runId);
      if (!target) return;
      const completed = target.results.filter(
        (r) => r.status === "done" && r.text.trim()
      );
      if (!completed.length) {
        setStatus("At least one model must finish before running the Quality Judge.");
        return;
      }

      const judgeCfg: SourceConfig = {
        ...benchJudgeSource,
        baseUrl:
          benchJudgeSource.provider === "lmstudio"
            ? sourceA.baseUrl || lmStudioDefaultBaseUrl
            : benchJudgeSource.baseUrl,
        enableThinking: !fastMode,
        maxTokens: Math.max(
          benchJudgeSource.maxTokens ?? FAST_DEFAULTS.thinkingMaxTokens,
          4096
        ),
        allowModelLoad:
          benchJudgeSource.provider === "lmstudio" &&
          Boolean(benchJudgeSource.model.trim()),
      };

      const judgeLabel = sourceLabel(
        judgeCfg.provider,
        judgeCfg.model || runtimeA.defaultModelId || "Judge"
      );
      const startedIso = nowIso();
      const t0 = Date.now();

      setBenchJudgeRunning(true);
      setBusy(true);
      busyRef.current = true;
      genStartMsRef.current = t0;
      liveLastUiMsRef.current = 0;

      setBenchRuns((prev) =>
        prev.map((r) =>
          r.id === runId
            ? {
                ...r,
                judge: {
                  provider: judgeCfg.provider,
                  model: judgeCfg.model,
                  label: judgeLabel,
                  criteria: benchJudgeCriteria.trim() || undefined,
                  status: "running",
                  content: "",
                  thinking: "",
                  thinkingActive: false,
                  timing: { startIso: startedIso },
                },
              }
            : r
        )
      );

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const judgeMsgs = buildBenchJudgeMessages(target, benchJudgeCriteria);
        const res = await streamChatComplete({
          source: judgeCfg,
          messages: judgeMsgs,
          signal: controller.signal,
          onMeta: (meta) => {
            setBenchRuns((prev) =>
              prev.map((r) =>
                r.id === runId && r.judge
                  ? { ...r, judge: { ...r.judge, model: meta.model, label: meta.label } }
                  : r
              )
            );
          },
          onThinking: (_chunk, full) => {
            setBenchRuns((prev) =>
              prev.map((r) =>
                r.id === runId && r.judge
                  ? { ...r, judge: { ...r.judge, thinking: full, thinkingActive: true } }
                  : r
              )
            );
            pushLiveGen({ label: `Judge · ${shortModel(judgeCfg.model)}`, thinking: full });
          },
          onDelta: (_chunk, full) => {
            setBenchRuns((prev) =>
              prev.map((r) =>
                r.id === runId && r.judge
                  ? { ...r, judge: { ...r.judge, content: full, thinkingActive: false } }
                  : r
              )
            );
            pushLiveGen({ label: `Judge · ${shortModel(judgeCfg.model)}`, content: full });
          },
        });

        const endIso = nowIso();
        const dur = res.latencyMs ?? Date.now() - t0;
        const timing: TimingStamp = {
          startIso: startedIso,
          endIso,
          durationMs: dur,
          ttftMs: res.ttftMs ?? null,
          answerTtftMs: res.answerTtftMs ?? null,
        };

        setBenchRuns((prev) =>
          prev.map((r) =>
            r.id === runId && r.judge
              ? {
                  ...r,
                  judge: {
                    ...r.judge,
                    model: res.meta?.model || r.judge.model,
                    label: res.meta?.label || r.judge.label,
                    status: res.error ? "error" : "done",
                    content: res.text || r.judge.content,
                    thinking: res.thinking || r.judge.thinking,
                    thinkingActive: false,
                    error: res.error,
                    timing,
                  },
                }
              : r
          )
        );
        setStatus(
          res.error
            ? `Quality Judge error: ${res.error}`
            : `Quality Judge finished in ${formatMs(dur)}.`
        );
      } catch (err) {
        const msg =
          controller.signal.aborted
            ? "Stopped by user"
            : err instanceof Error
              ? err.message
              : String(err);
        setBenchRuns((prev) =>
          prev.map((r) =>
            r.id === runId && r.judge
              ? {
                  ...r,
                  judge: {
                    ...r.judge,
                    status: "error",
                    thinkingActive: false,
                    error: msg,
                  },
                }
              : r
          )
        );
      } finally {
        setBenchJudgeRunning(false);
        setBusy(false);
        busyRef.current = false;
        setLiveGen(null);
      }
    },
    [
      benchJudgeSource,
      benchJudgeCriteria,
      sourceA.baseUrl,
      lmStudioDefaultBaseUrl,
      fastMode,
      runtimeA.defaultModelId,
      pushLiveGen,
    ]
  );

  const runMultiBench = async (
    prompt: string,
    attsSnapshot: PreparedAttachment[],
    opts?: { awaitJudge?: boolean }
  ) => {
    const runId = `bench-${uid()}`;
    const startedIso = nowIso();
    const { display, apiContent } = buildUserPayload(prompt, attsSnapshot);
    const slotsToRun = benchSlots.filter(
      (s) => isLmStudio(s.provider) || s.model.trim().length > 0
    );
    if (!slotsToRun.length) return;

    const initialResults: BenchSlotResult[] = slotsToRun.map((s, idx) => ({
      slotId: s.id,
      order: idx + 1,
      provider: s.provider,
      model: s.model || runtimeA.defaultModelId || "lm-studio",
      label: sourceLabel(s.provider, s.model || runtimeA.defaultModelId || "model"),
      status: "queued",
      text: "",
      thinking: "",
      thinkingActive: false,
      wordCount: 0,
      charCount: 0,
    }));

    const newRun: BenchRun = {
      id: runId,
      prompt: display,
      startedIso,
      fastMode,
      results: initialResults,
    };

    setBenchRuns((prev) => [...prev, newRun]);
    benchAbortRef.current = false;
    setBenchRunning(true);
    setBenchActiveIndex(0);
    setBusy(true);
    busyRef.current = true;

    const composed = composeSystemPrompt(
      systemPrompt,
      personalityA,
      customPersonalityA
    );
    const messagesForApi: ChatMessage[] = [
      ...(composed.system ? [{ role: "system" as const, content: composed.system }] : []),
      { role: "user" as const, content: apiContent },
    ];

    let completedCount = 0;

    try {
      for (let i = 0; i < slotsToRun.length; i++) {
        if (benchAbortRef.current) {
          setBenchRuns((prev) =>
            prev.map((r) =>
              r.id === runId
                ? {
                    ...r,
                    results: r.results.map((res, idx) =>
                      idx >= i && res.status === "queued"
                        ? { ...res, status: "skipped" }
                        : res
                    ),
                  }
                : r
            )
          );
          break;
        }

        const slot = slotsToRun[i];
        setBenchActiveIndex(i);
        const slotStartIso = nowIso();
        const slotT0 = Date.now();
        genStartMsRef.current = slotT0;
        liveLastUiMsRef.current = 0;

        setStatus(
          `Serial Benchmark (${i + 1}/${slotsToRun.length}): running ${shortModel(slot.model)}…`
        );

        setBenchRuns((prev) =>
          prev.map((r) =>
            r.id === runId
              ? {
                  ...r,
                  results: r.results.map((res, idx) =>
                    idx === i
                      ? {
                          ...res,
                          status: "running",
                          timing: { startIso: slotStartIso },
                        }
                      : res
                  ),
                }
              : r
          )
        );

        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;

        const slotSource: SourceConfig = {
          provider: slot.provider,
          model: slot.model,
          baseUrl:
            slot.provider === "lmstudio"
              ? sourceA.baseUrl || lmStudioDefaultBaseUrl
              : slot.baseUrl || "",
          temperature: sourceA.temperature,
          enableThinking: !fastMode,
          maxTokens: fastMode
            ? FAST_DEFAULTS.maxTokens
            : FAST_DEFAULTS.thinkingMaxTokens,
          allowModelLoad:
            slot.provider === "lmstudio" && Boolean(slot.model.trim()),
        };

        try {
          const res = await streamChatComplete({
            source: slotSource,
            messages: messagesForApi,
            signal: controller.signal,
            onMeta: (meta) => {
              setBenchRuns((prev) =>
                prev.map((r) =>
                  r.id === runId
                    ? {
                        ...r,
                        results: r.results.map((item, idx) =>
                          idx === i
                            ? { ...item, model: meta.model, label: meta.label }
                            : item
                        ),
                      }
                    : r
                )
              );
            },
            onThinking: (_chunk, full) => {
              setBenchRuns((prev) =>
                prev.map((r) =>
                  r.id === runId
                    ? {
                        ...r,
                        results: r.results.map((item, idx) =>
                          idx === i
                            ? { ...item, thinking: full, thinkingActive: true }
                            : item
                        ),
                      }
                    : r
                )
              );
              pushLiveGen({
                label: `#${i + 1}/${slotsToRun.length} · ${shortModel(slot.model)}`,
                thinking: full,
              });
            },
            onDelta: (_chunk, full) => {
              setBenchRuns((prev) =>
                prev.map((r) =>
                  r.id === runId
                    ? {
                        ...r,
                        results: r.results.map((item, idx) =>
                          idx === i
                            ? {
                                ...item,
                                text: full,
                                thinkingActive: false,
                                wordCount: countWords(full),
                                charCount: full.length,
                              }
                            : item
                        ),
                      }
                    : r
                )
              );
              pushLiveGen({
                label: `#${i + 1}/${slotsToRun.length} · ${shortModel(slot.model)}`,
                content: full,
              });
            },
          });

          const endIso = nowIso();
          const latencyMs = res.latencyMs ?? Date.now() - slotT0;
          const outTokens =
            res.usage?.completionTokens ?? estimateTokens(res.text || "");
          const thinkingTokens =
            res.usage?.reasoningTokens ??
            (res.thinking ? estimateTokens(res.thinking) : 0);
          const totalTokens =
            res.usage?.totalTokens ?? outTokens + thinkingTokens;
          const tps = tokensPerSecond(outTokens + thinkingTokens, latencyMs);
          const finalText = res.text || "";
          const finalThink = res.thinking || "";
          const resolvedModel = res.meta?.model || slot.model;
          const resolvedLabel =
            res.meta?.label || sourceLabel(slot.provider, resolvedModel);
          const timing: TimingStamp = {
            startIso: slotStartIso,
            endIso,
            durationMs: latencyMs,
            ttftMs: res.ttftMs ?? null,
            answerTtftMs: res.answerTtftMs ?? null,
          };

          if (!res.error && finalText.trim()) completedCount += 1;

          setBenchRuns((prev) =>
            prev.map((r) =>
              r.id === runId
                ? {
                    ...r,
                    results: r.results.map((item, idx) =>
                      idx === i
                        ? {
                            ...item,
                            model: resolvedModel,
                            label: resolvedLabel,
                            status: res.error ? "error" : "done",
                            text: finalText,
                            thinking: finalThink,
                            thinkingActive: false,
                            error: res.error,
                            latencyMs,
                            ttftMs: res.ttftMs ?? null,
                            answerTtftMs: res.answerTtftMs ?? null,
                            outTokens,
                            thinkingTokens,
                            promptTokens: res.usage?.promptTokens ?? null,
                            totalTokens,
                            tokensPerSec: tps,
                            exactUsage: res.usage?.completionTokens != null,
                            wordCount: countWords(finalText),
                            charCount: finalText.length,
                            timing,
                          }
                        : item
                    ),
                  }
                : r
            )
          );

          recordMetric({
            sessionId,
            queryId: `${runId}-${i + 1}`,
            timestampIso: slotStartIso,
            mode: "bench",
            pane: "",
            provider: slot.provider,
            model: resolvedModel,
            label: resolvedLabel,
            personality: composed.personalityName,
            promptPreview: promptPreview(display),
            promptChars: display.length,
            responseChars: finalText.length,
            thinkingChars: finalThink.length,
            latencyMs,
            ttftMs: res.ttftMs ?? null,
            answerTtftMs: res.answerTtftMs ?? null,
            promptTokens: res.usage?.promptTokens ?? null,
            completionTokens: outTokens,
            totalTokens,
            reasoningTokens: thinkingTokens,
            error: res.error || "",
          });
        } catch (err) {
          const msg =
            controller.signal.aborted || benchAbortRef.current
              ? "Stopped by user"
              : err instanceof Error
                ? err.message
                : String(err);
          setBenchRuns((prev) =>
            prev.map((r) =>
              r.id === runId
                ? {
                    ...r,
                    results: r.results.map((item, idx) =>
                      idx === i
                        ? {
                            ...item,
                            status: "error",
                            thinkingActive: false,
                            error: msg,
                            latencyMs: Date.now() - slotT0,
                          }
                        : item
                    ),
                  }
                : r
            )
          );
          if (benchAbortRef.current) break;
        }

        // Brief breathing gap between serialized local models
        if (i < slotsToRun.length - 1 && !benchAbortRef.current) {
          await new Promise((resolve) => window.setTimeout(resolve, 350));
        }
      }
    } finally {
      setBenchRuns((prev) =>
        prev.map((r) => (r.id === runId ? { ...r, finishedIso: nowIso() } : r))
      );
      setBenchRunning(false);
      setBusy(false);
      busyRef.current = false;
      setLiveGen(null);
    }

    if (benchAutoJudge && !benchAbortRef.current && completedCount >= 1) {
      if (opts?.awaitJudge) {
        await runBenchJudge(runId);
      } else {
        window.setTimeout(() => {
          void runBenchJudge(runId);
        }, 120);
      }
    } else if (!benchAbortRef.current) {
      setStatus(
        `Serial Benchmark finished (${completedCount}/${slotsToRun.length} models completed).`
      );
    }
  };

  const runMultiBenchSuite = async (prompts: string[], suiteName?: string) => {
    const clean = prompts.map((p) => p.trim()).filter(Boolean);
    if (!clean.length || busyRef.current || benchRunning || benchJudgeRunning) return;
    benchAbortRef.current = false;
    setBenchSuiteProgress({ current: 1, total: clean.length, name: suiteName });
    try {
      for (let idx = 0; idx < clean.length; idx++) {
        if (benchAbortRef.current) break;
        setBenchSuiteProgress({
          current: idx + 1,
          total: clean.length,
          name: suiteName,
        });
        setStatus(
          `Eval Suite ${idx + 1}/${clean.length}${suiteName ? ` (${suiteName})` : ""}…`
        );
        await runMultiBench(clean[idx], [], { awaitJudge: true });
        if (idx < clean.length - 1 && !benchAbortRef.current) {
          await new Promise((resolve) => window.setTimeout(resolve, 400));
        }
      }
      if (!benchAbortRef.current) {
        setStatus(
          `Eval Suite complete: ${clean.length} prompts benchmarked across ${benchSlots.length} models.`
        );
      }
    } finally {
      setBenchSuiteProgress(null);
    }
  };

  const retryBenchSlot = useCallback(
    async (runId: string, slotIndex: number) => {
      if (busyRef.current || benchRunning || benchJudgeRunning) return;
      const target = benchRunsRef.current.find((r) => r.id === runId);
      const slotRes = target?.results[slotIndex];
      if (!target || !slotRes) return;

      benchAbortRef.current = false;
      setBenchRunning(true);
      setBenchActiveIndex(slotIndex);
      setBusy(true);
      busyRef.current = true;

      const slotStartIso = nowIso();
      const slotT0 = Date.now();
      genStartMsRef.current = slotT0;
      liveLastUiMsRef.current = 0;

      setStatus(
        `Retrying #${slotIndex + 1} (${shortModel(slotRes.model)})…`
      );

      setBenchRuns((prev) =>
        prev.map((r) =>
          r.id === runId
            ? {
                ...r,
                results: r.results.map((item, idx) =>
                  idx === slotIndex
                    ? {
                        ...item,
                        status: "running",
                        text: "",
                        thinking: "",
                        thinkingActive: false,
                        error: undefined,
                        wordCount: 0,
                        charCount: 0,
                        timing: { startIso: slotStartIso },
                      }
                    : item
                ),
              }
            : r
        )
      );

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const composed = composeSystemPrompt(
        systemPrompt,
        personalityA,
        customPersonalityA
      );
      const messagesForApi: ChatMessage[] = [
        ...(composed.system
          ? [{ role: "system" as const, content: composed.system }]
          : []),
        { role: "user" as const, content: target.prompt },
      ];

      const slotSource: SourceConfig = {
        provider: slotRes.provider,
        model: slotRes.model,
        baseUrl:
          slotRes.provider === "lmstudio"
            ? sourceA.baseUrl || lmStudioDefaultBaseUrl
            : "",
        temperature: sourceA.temperature,
        enableThinking: !target.fastMode,
        maxTokens: target.fastMode
          ? FAST_DEFAULTS.maxTokens
          : FAST_DEFAULTS.thinkingMaxTokens,
        allowModelLoad:
          slotRes.provider === "lmstudio" && Boolean(slotRes.model.trim()),
      };

      try {
        const res = await streamChatComplete({
          source: slotSource,
          messages: messagesForApi,
          signal: controller.signal,
          onMeta: (meta) => {
            setBenchRuns((prev) =>
              prev.map((r) =>
                r.id === runId
                  ? {
                      ...r,
                      results: r.results.map((item, idx) =>
                        idx === slotIndex
                          ? { ...item, model: meta.model, label: meta.label }
                          : item
                      ),
                    }
                  : r
              )
            );
          },
          onThinking: (_chunk, full) => {
            setBenchRuns((prev) =>
              prev.map((r) =>
                r.id === runId
                  ? {
                      ...r,
                      results: r.results.map((item, idx) =>
                        idx === slotIndex
                          ? { ...item, thinking: full, thinkingActive: true }
                          : item
                      ),
                    }
                  : r
              )
            );
            pushLiveGen({
              label: `Retry #${slotIndex + 1} · ${shortModel(slotRes.model)}`,
              thinking: full,
            });
          },
          onDelta: (_chunk, full) => {
            setBenchRuns((prev) =>
              prev.map((r) =>
                r.id === runId
                  ? {
                      ...r,
                      results: r.results.map((item, idx) =>
                        idx === slotIndex
                          ? {
                              ...item,
                              text: full,
                              thinkingActive: false,
                              wordCount: countWords(full),
                              charCount: full.length,
                            }
                          : item
                      ),
                    }
                  : r
              )
            );
            pushLiveGen({
              label: `Retry #${slotIndex + 1} · ${shortModel(slotRes.model)}`,
              content: full,
            });
          },
        });

        const endIso = nowIso();
        const latencyMs = res.latencyMs ?? Date.now() - slotT0;
        const outTokens =
          res.usage?.completionTokens ?? estimateTokens(res.text || "");
        const thinkingTokens =
          res.usage?.reasoningTokens ??
          (res.thinking ? estimateTokens(res.thinking) : 0);
        const totalTokens = res.usage?.totalTokens ?? outTokens + thinkingTokens;
        const tps = tokensPerSecond(outTokens + thinkingTokens, latencyMs);
        const finalText = res.text || "";
        const finalThink = res.thinking || "";
        const resolvedModel = res.meta?.model || slotRes.model;
        const resolvedLabel =
          res.meta?.label || sourceLabel(slotRes.provider, resolvedModel);

        setBenchRuns((prev) =>
          prev.map((r) =>
            r.id === runId
              ? {
                  ...r,
                  results: r.results.map((item, idx) =>
                    idx === slotIndex
                      ? {
                          ...item,
                          model: resolvedModel,
                          label: resolvedLabel,
                          status: res.error ? "error" : "done",
                          text: finalText,
                          thinking: finalThink,
                          thinkingActive: false,
                          error: res.error,
                          latencyMs,
                          ttftMs: res.ttftMs ?? null,
                          answerTtftMs: res.answerTtftMs ?? null,
                          outTokens,
                          thinkingTokens,
                          promptTokens: res.usage?.promptTokens ?? null,
                          totalTokens,
                          tokensPerSec: tps,
                          exactUsage: res.usage?.completionTokens != null,
                          wordCount: countWords(finalText),
                          charCount: finalText.length,
                          timing: {
                            startIso: slotStartIso,
                            endIso,
                            durationMs: latencyMs,
                            ttftMs: res.ttftMs ?? null,
                            answerTtftMs: res.answerTtftMs ?? null,
                          },
                        }
                      : item
                  ),
                }
              : r
          )
        );
        setStatus(
          res.error
            ? `Retry failed: ${res.error}`
            : `Retried #${slotIndex + 1} (${shortModel(resolvedModel)}) in ${formatMs(latencyMs)}.`
        );
      } catch (err) {
        const msg =
          controller.signal.aborted || benchAbortRef.current
            ? "Stopped by user"
            : err instanceof Error
              ? err.message
              : String(err);
        setBenchRuns((prev) =>
          prev.map((r) =>
            r.id === runId
              ? {
                  ...r,
                  results: r.results.map((item, idx) =>
                    idx === slotIndex
                      ? {
                          ...item,
                          status: "error",
                          thinkingActive: false,
                          error: msg,
                          latencyMs: Date.now() - slotT0,
                        }
                      : item
                  ),
                }
              : r
          )
        );
      } finally {
        setBenchRunning(false);
        setBusy(false);
        busyRef.current = false;
        setLiveGen(null);
      }
    },
    [
      benchRunning,
      benchJudgeRunning,
      systemPrompt,
      personalityA,
      customPersonalityA,
      sourceA.baseUrl,
      sourceA.temperature,
      lmStudioDefaultBaseUrl,
      pushLiveGen,
    ]
  );

  const deleteBenchRun = useCallback((runId: string) => {
    setBenchRuns((prev) => prev.filter((r) => r.id !== runId));
    setStatus("Benchmark run removed (Undo available).");
  }, []);

  const restoreBenchRun = useCallback((run: BenchRun, index: number) => {
    setBenchRuns((prev) => restoreBenchRunAt(prev, run, index));
    setStatus("Benchmark run restored.");
  }, []);

  const publishDebateArticle = useCallback(
    (format: "html" | "md") => {
      const currentMsgs = messagesRef.current;
      const turns = currentMsgs.filter(
        (m): m is Extract<UiMessage, { kind: "autopilot" }> =>
          m.kind === "autopilot" && (!m.loading || Boolean(m.content.trim()))
      );
      if (!turns.length) {
        setStatus("Run at least one debate turn before publishing an article.");
        return;
      }
      const topicMsg = currentMsgs.find(
        (m): m is Extract<UiMessage, { kind: "user" }> => m.kind === "user"
      );
      const latestVerdict = [...currentMsgs]
        .reverse()
        .find(
          (m): m is Extract<UiMessage, { kind: "referee" }> =>
            m.kind === "referee" && !m.error && Boolean(m.content.trim())
        );

      const nameA =
        turns.find((t) => t.speaker === "a")?.personaName ||
        composeSystemPrompt("", personalityA, customPersonalityA).personalityName;
      const nameB =
        turns.find((t) => t.speaker === "b")?.personaName ||
        composeSystemPrompt("", personalityB, customPersonalityB).personalityName;
      const modelA =
        turns.find((t) => t.speaker === "a" && t.model)?.model ||
        sourceA.model ||
        runtimeA.defaultModelId ||
        "default";
      const modelB =
        turns.find((t) => t.speaker === "b" && t.model)?.model ||
        sourceB.model ||
        runtimeB.defaultModelId ||
        (sourceB.provider === sourceA.provider ? runtimeA.defaultModelId : "") ||
        "default";
      const convOpt = DEBATE_CONVICTION_OPTIONS.find(
        (o) => o.id === debateConviction
      );

      const opts = {
        topic: topicMsg?.content || chatName || "Live Debate",
        appVersion: APP_VERSION,
        convictionLabel: convOpt?.label || debateConviction,
        sideA: {
          personaName: nameA === "None" ? "Debater A" : nameA,
          model: modelA,
          provider: PROVIDER_META[sourceA.provider]?.shortName || sourceA.provider,
          stance: debateStanceA,
        },
        sideB: {
          personaName: nameB === "None" ? "Debater B" : nameB,
          model: modelB,
          provider: PROVIDER_META[sourceB.provider]?.shortName || sourceB.provider,
          stance: debateStanceB,
        },
        turns: turns.map((t) => ({
          turn: t.turn,
          speaker: t.speaker,
          personaName:
            t.personaName && t.personaName !== "None"
              ? t.personaName
              : t.speaker === "a"
                ? nameA
                : nameB,
          model: t.model || (t.speaker === "a" ? modelA : modelB),
          content: t.content,
          durationMs: t.timing?.durationMs ?? null,
          ttftMs: t.timing?.answerTtftMs ?? t.timing?.ttftMs ?? null,
          tokensPerSec: t.tokens?.tokensPerSec ?? null,
          error: t.error,
        })),
        verdict: latestVerdict
          ? {
              model: latestVerdict.model,
              winner: latestVerdict.winner,
              content: latestVerdict.content,
              durationMs: latestVerdict.timing?.durationMs ?? null,
            }
          : null,
      };

      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      if (format === "html") {
        const html = buildDebateArticleHtml(opts);
        const blob = new Blob([html], { type: "text/html;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `mattchat-debate-article-${stamp}.html`;
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        setStatus("Debate Article (.html) with Judgment & Full Transcript downloaded.");
      } else {
        const md = buildDebateArticleMarkdown(opts);
        downloadChatMarkdown(`mattchat-debate-article-${stamp}.md`, md);
        setStatus("Debate Article (.md) with Judgment & Full Transcript downloaded.");
      }
    },
    [
      personalityA,
      customPersonalityA,
      personalityB,
      customPersonalityB,
      sourceA.model,
      sourceA.provider,
      sourceB.model,
      sourceB.provider,
      runtimeA.defaultModelId,
      runtimeB.defaultModelId,
      debateConviction,
      debateStanceA,
      debateStanceB,
      chatName,
    ]
  );

  const exportBenchRun = useCallback((runId: string) => {
    const target = benchRunsRef.current.find((r) => r.id === runId);
    if (!target) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    downloadChatMarkdown(
      `mattchat-multi-model-report-${stamp}.md`,
      buildBenchComparativeMarkdown(target)
    );
    setStatus("Multi-Model Comparative Report downloaded (.md).");
  }, []);

  const exportBenchCsv = useCallback((runId: string) => {
    const target = benchRunsRef.current.find((r) => r.id === runId);
    if (!target) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const csv = buildBenchTelemetryCsv(target);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mattchat-multi-model-telemetry-${stamp}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus("Multi-Model Telemetry CSV downloaded.");
  }, []);

  const exportAllBenchCsv = useCallback(() => {
    const runsList = benchRunsRef.current;
    if (!runsList.length) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const csv = buildAllBenchRunsCsv(runsList);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mattchat-all-benchmarks-${stamp}.csv`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(`Exported ${runsList.length} benchmark runs to CSV.`);
  }, []);

  const exportBenchRunsJson = useCallback(() => {
    const runsList = benchRunsRef.current;
    if (!runsList.length) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const json = serializeBenchRunsBundle(runsList, APP_VERSION);
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mattchat-benchmarks-${stamp}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(`Exported ${runsList.length} benchmark runs as JSON bundle.`);
  }, []);

  const importBenchRunsJson = useCallback(
    (raw: string): { imported: number; error?: string } => {
      const parsed = parseBenchRunsBundle(raw);
      if (!parsed.length) {
        setStatus("Import failed: no valid benchmark runs found in JSON.");
        return { imported: 0, error: "No valid benchmark runs found in JSON." };
      }
      setBenchRuns((prev) => mergeBenchRuns(prev, parsed));
      setStatus(`Imported ${parsed.length} benchmark run(s) into Multi-Model history.`);
      return { imported: parsed.length };
    },
    []
  );

  const copyBenchRun = useCallback(async (runId: string): Promise<boolean> => {
    const target = benchRunsRef.current.find((r) => r.id === runId);
    if (!target) return false;
    try {
      await navigator.clipboard.writeText(buildBenchComparativeMarkdown(target));
      setStatus("Multi-Model Comparative Report copied to clipboard.");
      return true;
    } catch {
      setStatus("Could not access clipboard.");
      return false;
    }
  }, []);

  const send = async (overridePrompt?: string) => {
    const prompt = (overridePrompt !== undefined ? overridePrompt : input).trim();
    const hasFiles = attachments.some((a) => !a.error);
    if (busy || attaching || (!prompt && !hasFiles)) return;
    if (overridePrompt === undefined && !canSend) return;

    const attsSnapshot = overridePrompt !== undefined ? [] : [...attachments];

    if (mode === "autopilot") {
      setInput("");
      setAttachments([]);
      const turnsToRun = autopilotRounds === 0 ? 0 : autopilotRounds * 2;
      await runAutopilot(prompt, turnsToRun, attsSnapshot);
      return;
    }
    if (mode === "bench") {
      setInput("");
      setAttachments([]);
      await runMultiBench(prompt, attsSnapshot);
      return;
    }
    const startIso = nowIso();
    const { display, apiContent } = buildUserPayload(prompt, attsSnapshot);
    const activeA = ensureLoadedLmModel("a");
    const activeB = mode === "ab" ? ensureLoadedLmModel("b") : sourceB;

    setInput("");
    setAttachments([]);
    setBusy(true);
    busyRef.current = true;
    genStartMsRef.current = nowMs();
    liveLastUiMsRef.current = 0;
    setLiveGen({
      active: true,
      label: mode === "ab" ? "A/B" : "Single",
      outTokens: 0,
      thinkingTokens: 0,
      tokensPerSec: 0,
      elapsedMs: 0,
    });
    setStatus(
      attsSnapshot.length
        ? `1 chat stream to model · ${attsSnapshot.length} attachment(s) · no catalog traffic`
        : "1 chat stream to model · no catalog traffic"
    );
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const userMsg: UiMessage = {
      id: uid(),
      kind: "user",
      content: display,
      attachmentNames: attsSnapshot.map((a) => a.name),
      attachmentPreviews: attsSnapshot.map(preparedToPreview),
      startIso,
    };
    setMessages((m) => [...m, userMsg]);

    if (mode === "single") {
      const composed = composeSystemPrompt(systemPrompt, personalityA, customPersonalityA);
      const historyForApi = buildMessagesForSource(apiContent, composed);
      const assistantId = uid();
      setMessages((m) => [
        ...m,
        {
          id: assistantId,
          kind: "assistant",
          content: "",
          thinking: "",
          thinkingActive: false,
          sourceLabel: `${sourceLabel(activeA.provider, activeA.model)} · ${composed.personalityName}`,
          prompt: display,
          timing: { startIso },
        },
      ]);

      try {
        let lastContent = "";
        let lastThinking = "";
        let contRound = 0;
        const result = await streamChatComplete({
          source: activeA,
          messages: historyForApi,
          signal: controller.signal,
          onContinue: (round) => {
            contRound = round;
            setStatus(
              `Auto-continue ${round}/${3} — finishing long multi-part answer…`
            );
            pushLiveGen({
              label: "Single",
              content: lastContent,
              thinking: lastThinking,
              continueRound: round,
              force: true,
            });
          },
          onThinking: (_chunk, full) => {
            lastThinking = full;
            pushLiveGen({
              label: "Single",
              content: lastContent,
              thinking: full,
              continueRound: contRound || undefined,
            });
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === assistantId && msg.kind === "assistant"
                  ? { ...msg, thinking: full, thinkingActive: true }
                  : msg
              )
            );
          },
          onDelta: (_chunk, full) => {
            lastContent = full;
            pushLiveGen({
              label: "Single",
              content: full,
              thinking: lastThinking,
              continueRound: contRound || undefined,
            });
            setMessages((prev) =>
              prev.map((msg) =>
                msg.id === assistantId && msg.kind === "assistant"
                  ? {
                      ...msg,
                      content: full,
                      thinkingActive: false,
                    }
                  : msg
              )
            );
          },
        });

        const endIso = nowIso();
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === assistantId && msg.kind === "assistant"
              ? {
                  ...msg,
                  content: result.error
                    ? msg.content
                    : result.text || msg.content,
                  error: result.error || undefined,
                  thinking: result.thinking || msg.thinking,
                  thinkingActive: false,
                  timing: {
                    startIso,
                    endIso,
                    durationMs: result.latencyMs ?? Date.now() - new Date(startIso).getTime(),
                    ttftMs: result.ttftMs,
                    answerTtftMs: result.answerTtftMs,
                  },
                }
              : msg
          )
        );
        // Always log provider token usage when present (CSV / session totals)
        recordMetric({
          sessionId,
          queryId: assistantId,
          timestampIso: endIso,
          mode: "single",
          pane: "",
          provider: activeA.provider,
          model: result.meta?.model || activeA.model,
          label: result.meta?.label || sourceLabel(activeA.provider, activeA.model),
          personality: composed.personalityName,
          promptPreview: promptPreview(prompt || display),
          promptChars: (prompt || display).length,
          responseChars: (result.text || "").length,
          thinkingChars: (result.thinking || "").length,
          latencyMs: result.latencyMs ?? null,
          ttftMs: result.ttftMs ?? null,
          answerTtftMs: result.answerTtftMs ?? null,
          promptTokens: result.usage?.promptTokens ?? null,
          completionTokens: result.usage?.completionTokens ?? null,
          totalTokens: result.usage?.totalTokens ?? null,
          reasoningTokens: result.usage?.reasoningTokens ?? null,
          error: result.error || "",
        });
        const durationMs =
          result.latencyMs ?? (durationBetween(startIso, nowIso()) ?? 0);
        const completionTok =
          result.usage?.completionTokens ??
          estimateTokens(result.text || "") +
            estimateTokens(result.thinking || "");
        const finalOut =
          result.usage?.completionTokens ??
          estimateTokens(result.text || "");
        const finalThink =
          result.usage?.reasoningTokens ??
          estimateTokens(result.thinking || "");
        setLiveGen({
          active: false,
          label: "Single",
          outTokens: finalOut,
          thinkingTokens: finalThink,
          tokensPerSec: tokensPerSecond(
            finalOut + finalThink || completionTok,
            durationMs
          ),
          elapsedMs: durationMs,
          exact: result.usage?.completionTokens != null,
          promptTokens: result.usage?.promptTokens ?? null,
          totalTokens: result.usage?.totalTokens ?? null,
        });
        const tok =
          result.usage?.totalTokens != null
            ? ` · ${formatTokenCount(result.usage.totalTokens)} tokens (prompt ${formatTokenCount(result.usage.promptTokens)} + out ${formatTokenCount(result.usage.completionTokens)})`
            : result.usage?.completionTokens != null
              ? ` · ${formatTokenCount(result.usage.completionTokens)} completion tokens`
              : "";
        const segs = (result.continueCount ?? 0) + 1;
        setStatus(
          `Done · start→finish ${formatMs(result.latencyMs)}` +
            (result.ttftMs != null ? ` · TTFT ${formatMs(result.ttftMs)}` : "") +
            tok +
            (result.thinking ? " · thinking shown" : "") +
            (segs > 1 ? ` · ${segs} segments (auto-continue)` : " · 1 request") +
            (result.truncated
              ? ` · still TRUNCATED — raise Max tokens`
              : "")
        );
      } catch (err) {
        if ((err as Error).name === "AbortError") {
          setLiveGen(null);
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        const endIso = nowIso();
        setMessages((prev) =>
          prev.map((msg) =>
            msg.id === assistantId && msg.kind === "assistant"
              ? {
                  ...msg,
                  error: message,
                  thinkingActive: false,
                  timing: {
                    startIso,
                    endIso,
                    durationMs: durationBetween(startIso, endIso) ?? 0,
                  },
                }
              : msg
          )
        );
        recordMetric({
          sessionId,
          queryId: assistantId,
          timestampIso: endIso,
          mode: "single",
          pane: "",
          provider: activeA.provider,
          model: activeA.model,
          label: sourceLabel(activeA.provider, activeA.model),
          personality: composed.personalityName,
          promptPreview: promptPreview(prompt || display),
          promptChars: (prompt || display).length,
          responseChars: 0,
          thinkingChars: 0,
          latencyMs: durationBetween(startIso, endIso) ?? 0,
          ttftMs: null,
          answerTtftMs: null,
          promptTokens: null,
          completionTokens: null,
          totalTokens: null,
          reasoningTokens: null,
          error: message,
        });
        setStatus(message);
        setLiveGen(null);
      } finally {
        setBusy(false);
        busyRef.current = false;
      }
      return;
    }

    const composedA = composeSystemPrompt(systemPrompt, personalityA, customPersonalityA);
    const composedB = composeSystemPrompt(systemPrompt, personalityB, customPersonalityB);
    const messagesA = buildMessagesForSource(apiContent, composedA);
    const messagesB = buildMessagesForSource(apiContent, composedB);

    const abId = uid();
    const initialA: PaneState = {
      text: "",
      thinking: "",
      thinkingActive: false,
      label: `${sourceLabel(activeA.provider, activeA.model)} · ${composedA.personalityName}`,
      model: activeA.model,
      provider: activeA.provider,
      personality: composedA.personalityName,
      loading: true,
      timing: { startIso },
    };
    const initialB: PaneState = {
      text: "",
      thinking: "",
      thinkingActive: false,
      label: `${sourceLabel(activeB.provider, activeB.model)} · ${composedB.personalityName}`,
      model: activeB.model,
      provider: activeB.provider,
      personality: composedB.personalityName,
      loading: true,
      timing: { startIso },
    };

    // Authoritative live draft for this A/B turn. Parallel stream setStates used to
    // clobber each other (especially on a 2nd test in one session), so pane A text
    // could vanish. Always merge from abDraft *inside* the setState updater.
    const abDraft = {
      a: { ...initialA },
      b: { ...initialB },
    };

    const publishAb = (which: "a" | "b", patch: Partial<PaneState>) => {
      // Never let an empty patch wipe a non-empty text/thinking already drafted
      const prevPane = abDraft[which];
      const nextPatch = { ...patch };
      if (
        typeof nextPatch.text === "string" &&
        !nextPatch.text.trim() &&
        prevPane.text.trim()
      ) {
        delete nextPatch.text;
      }
      if (
        typeof nextPatch.thinking === "string" &&
        !nextPatch.thinking.trim() &&
        (prevPane.thinking || "").trim()
      ) {
        delete nextPatch.thinking;
      }
      abDraft[which] = { ...abDraft[which], ...nextPatch };
      // Live token strip: sum both panes so long A/B runs still look alive
      const combinedOut = `${abDraft.a.text || ""}\n${abDraft.b.text || ""}`;
      const combinedThink = `${abDraft.a.thinking || ""}\n${abDraft.b.thinking || ""}`;
      pushLiveGen({
        label: "A/B",
        content: combinedOut,
        thinking: combinedThink,
      });
      setMessages((prev) => {
        // Read draft at apply-time so queued updates never apply a stale snap
        // that would blank side A when side B publishes.
        const snapA = { ...abDraft.a };
        const snapB = { ...abDraft.b };
        const idx = prev.findIndex(
          (msg) => msg.id === abId && msg.kind === "ab"
        );
        if (idx === -1) {
          // Race: stream events before the initial ab row committed
          return [
            ...prev,
            {
              id: abId,
              kind: "ab" as const,
              prompt: display,
              startIso,
              a: snapA,
              b: snapB,
            },
          ];
        }
        return prev.map((msg) => {
          if (msg.id !== abId || msg.kind !== "ab") return msg;
          return { ...msg, a: snapA, b: snapB };
        });
      });
    };

    setMessages((m) => [
      ...m,
      {
        id: abId,
        kind: "ab",
        prompt: display,
        startIso,
        a: { ...abDraft.a },
        b: { ...abDraft.b },
      },
    ]);

    const truncatedSides: string[] = [];

    const runPane = async (
      which: "a" | "b",
      source: SourceConfig,
      apiMessages: ChatMessage[]
    ) => {
      try {
        const result = await streamChatComplete({
          source,
          messages: apiMessages,
          signal: controller.signal,
          onContinue: (round) => {
            setStatus(
              `Side ${which.toUpperCase()}: auto-continue ${round}/3…`
            );
            pushLiveGen({
              label: "A/B",
              content: `${abDraft.a.text || ""}\n${abDraft.b.text || ""}`,
              thinking: `${abDraft.a.thinking || ""}\n${abDraft.b.thinking || ""}`,
              continueRound: round,
              force: true,
            });
          },
          onMeta: (meta) => {
            publishAb(which, { label: meta.label, model: meta.model });
          },
          onThinking: (_chunk, full) => {
            publishAb(which, { thinking: full, thinkingActive: true });
          },
          onDelta: (_chunk, full) => {
            publishAb(which, { text: full, thinkingActive: false });
          },
        });

        if (result.truncated) truncatedSides.push(which.toUpperCase());

        const endIso = nowIso();
        const personalityName =
          which === "a"
            ? composedA.personalityName
            : composedB.personalityName;

        // Prefer stream result (finalize may peel post-</think> answer only).
        // Never dump thinking/CoT into the output box.
        // result.text already includes a truncation notice when finish_reason=length.
        const finalText = result.error
          ? abDraft[which].text || result.error
          : result.text.trim()
            ? result.text
            : abDraft[which].text;
        const finalThinking =
          result.thinking || abDraft[which].thinking || "";

        // Per-pane usage is recorded for CSV / session totals
        recordMetric({
          sessionId,
          queryId: `${abId}-${which}`,
          timestampIso: endIso,
          mode: "ab",
          pane: which,
          provider: source.provider,
          model: result.meta?.model || source.model,
          label: result.meta?.label || sourceLabel(source.provider, source.model),
          personality: personalityName,
          promptPreview: promptPreview(prompt || display),
          promptChars: (prompt || display).length,
          responseChars: (finalText || "").length,
          thinkingChars: (finalThinking || "").length,
          latencyMs: result.latencyMs ?? null,
          ttftMs: result.ttftMs ?? null,
          answerTtftMs: result.answerTtftMs ?? null,
          promptTokens: result.usage?.promptTokens ?? null,
          completionTokens: result.usage?.completionTokens ?? null,
          totalTokens: result.usage?.totalTokens ?? null,
          reasoningTokens: result.usage?.reasoningTokens ?? null,
          error: result.error || "",
        });
        const paneDurMs =
          result.latencyMs ?? Date.now() - new Date(startIso).getTime();
        const paneOutTok =
          result.usage?.completionTokens ?? estimateTokens(finalText);
        const paneThinkTok =
          result.usage?.reasoningTokens ?? estimateTokens(finalThinking);
        const paneTotalTok =
          result.usage?.totalTokens ?? paneOutTok + paneThinkTok;

        publishAb(which, {
          text: finalText,
          thinking: finalThinking,
          thinkingActive: false,
          latencyMs: result.latencyMs,
          ttftMs: result.ttftMs,
          error: result.error,
          loading: false,
          label: result.meta?.label || abDraft[which].label,
          model:
            result.meta?.model ||
            abDraft[which].model ||
            (which === "a"
              ? sourceA.model || runtimeA.defaultModelId
              : sourceB.model || runtimeB.defaultModelId) ||
            "",
          tokens: {
            outTokens: paneOutTok,
            thinkingTokens: paneThinkTok,
            promptTokens: result.usage?.promptTokens ?? null,
            totalTokens: paneTotalTok,
            tokensPerSec: tokensPerSecond(paneOutTok + paneThinkTok, paneDurMs),
            exact: result.usage?.completionTokens != null,
          },
          timing: {
            startIso,
            endIso,
            durationMs: paneDurMs,
            ttftMs: result.ttftMs,
            answerTtftMs: result.answerTtftMs,
          },
        });
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        const message = err instanceof Error ? err.message : String(err);
        const endIso = nowIso();
        const personalityName =
          which === "a"
            ? composedA.personalityName
            : composedB.personalityName;
        recordMetric({
          sessionId,
          queryId: `${abId}-${which}`,
          timestampIso: endIso,
          mode: "ab",
          pane: which,
          provider: source.provider,
          model: source.model,
          label: sourceLabel(source.provider, source.model),
          personality: personalityName,
          promptPreview: promptPreview(prompt || display),
          promptChars: (prompt || display).length,
          responseChars: 0,
          thinkingChars: 0,
          latencyMs: durationBetween(startIso, endIso) ?? 0,
          ttftMs: null,
          answerTtftMs: null,
          promptTokens: null,
          completionTokens: null,
          totalTokens: null,
          reasoningTokens: null,
          error: message,
        });
        publishAb(which, {
          error: message,
          loading: false,
          thinkingActive: false,
          timing: {
            startIso,
            endIso,
            durationMs: Date.now() - new Date(startIso).getTime(),
          },
        });
      }
    };

    try {
      await Promise.all([
        runPane("a", activeA, messagesA),
        runPane("b", activeB, messagesB),
      ]);
      setStatus(
        "A/B complete — 2 parallel requests. Pick a winner if you want." +
          (truncatedSides.length
            ? ` · TRUNCATED on ${truncatedSides.join(" & ")} — raise Max tokens`
            : "")
      );
      setLiveGen((prev) => {
        if (!prev) return prev;
        const elapsedMs = Math.max(
          1,
          Date.now() - (genStartMsRef.current || Date.now())
        );
        const all = prev.outTokens + prev.thinkingTokens;
        return {
          ...prev,
          active: false,
          elapsedMs,
          tokensPerSec: tokensPerSecond(all, elapsedMs),
        };
      });
    } finally {
      setBusy(false);
      busyRef.current = false;
    }
  };

  const connClass = (conn: ConnState) => {
    if (conn === "ok") return styles.connOk;
    if (conn === "error") return styles.connBad;
    if (conn === "loading") return styles.connLoading;
    return "";
  };

  const connLabel = (conn: ConnState) => {
    if (conn === "ok") return "Connected";
    if (conn === "error") return "Offline";
    if (conn === "loading") return "Checking…";
    return "Idle";
  };

  const renderSourceEditor = (which: "a" | "b") => {
    const source = which === "a" ? sourceA : sourceB;
    const runtime = which === "a" ? runtimeA : runtimeB;
    const personality = which === "a" ? personalityA : personalityB;
    const setPersonality = which === "a" ? setPersonalityA : setPersonalityB;
    const customPersonality = which === "a" ? customPersonalityA : customPersonalityB;
    const setCustomPersonality = which === "a" ? setCustomPersonalityA : setCustomPersonalityB;
    const showBase =
      source.provider === "lmstudio" || source.provider === "custom";
    const isLocal = isLmStudio(source.provider);
    const derived = sourceLabel(source.provider, source.model);
    const cacheKey = `${source.provider}::${(source.baseUrl || "").trim()}`;
    const cachedDetails = catalogCache[cacheKey] || [];
    const details: ModelRow[] =
      runtime.modelDetails.length > 0
        ? runtime.modelDetails
        : runtime.models.length > 0
          ? runtime.models.map((id) => ({
              id,
              loaded: undefined as boolean | undefined,
            }))
          : cachedDetails;

    return (
      <div
        className={`${styles.section} ${
          which === "a" ? styles.sectionA : styles.sectionB
        }`}
      >
        <div className={styles.sectionTitle}>
          <span>Source {which.toUpperCase()}</span>
          <div className={styles.statusRow}>
            <span className={which === "a" ? styles.badgeA : styles.badgeB}>
              {which.toUpperCase()}
            </span>
            <span
              className={`${styles.conn} ${connClass(runtime.conn)}`}
              title="Connection badge only updates when you click Scan — not on every message"
            >
              <span className={styles.connDot} />
              {source.model
                ? runtime.conn === "ok"
                  ? "Ready"
                  : "Model set"
                : connLabel(runtime.conn)}
            </span>
          </div>
        </div>

        <div className={styles.sourceIdentity} title={source.model || undefined}>
          <div className={styles.sourceModel}>
            {shortModel(source.model) === "no model"
              ? isLocal
                ? "auto · use loaded"
                : "No model"
              : shortModel(source.model)}
          </div>
          <div className={styles.sourceHost}>
            {isLocal ? "LM Studio (local)" : PROVIDER_META[source.provider].name}
            {" · "}
            {PERSONALITIES.find((p) => p.id === personality)?.name || "None"}
          </div>
        </div>

        <div className={styles.field}>
          <label>Provider</label>
          <select
            value={source.provider}
            onChange={(e) => {
              const provider = e.target.value as ProviderId;
              updateSource(which, {
                provider,
                // LM Studio: leave empty — chat pins to the loaded instance.
                // Never set a catalog id that could force a second model load.
                model: isLmStudio(provider)
                  ? source.provider === "lmstudio" && source.model.trim()
                    ? source.model
                    : ""
                  : PROVIDER_META[provider].defaultModel,
                baseUrl: isLmStudio(provider)
                  ? source.baseUrl || ""
                  : provider === "custom"
                    ? source.baseUrl
                    : "",
                label: undefined,
              });
              const nextKey = `${provider}::${(
                isLmStudio(provider)
                  ? source.baseUrl || ""
                  : provider === "custom"
                    ? source.baseUrl || ""
                    : ""
              ).trim()}`;
              if (!catalogCache[nextKey]?.length) {
                setTimeout(() => void fetchModels(which), 0);
              }
            }}
          >
            {(Object.keys(PROVIDER_META) as ProviderId[]).map((id) => (
              <option key={id} value={id}>
                {PROVIDER_META[id].name}
              </option>
            ))}
          </select>
        </div>

        {(showBase || source.provider === "gemini") && (
          <div className={styles.field}>
            <label htmlFor={`base-url-${which}`}>
              Base URL{" "}
              {source.provider === "gemini"
                ? "(optional override)"
                : source.provider === "custom"
                  ? "(OpenAI-compatible / CORS)"
                  : ""}
            </label>
            <input
              id={`base-url-${which}`}
              value={source.baseUrl || ""}
              onChange={(e) => updateSource(which, { baseUrl: e.target.value })}
              onBlur={() => {
                if (!source.baseUrl?.trim()) return;
                if (isLmStudio(source.provider) || source.provider === "custom") {
                  const n = normalizeOpenAIBaseUrl(source.baseUrl);
                  if (n && n !== source.baseUrl) {
                    updateSource(which, { baseUrl: n });
                  }
                }
              }}
              placeholder={
                source.provider === "lmstudio"
                  ? "http://parley.doit.txstate.edu:1234/v1"
                  : source.provider === "gemini"
                    ? "https://generativelanguage.googleapis.com/v1beta/openai/"
                    : "http(s)://host:port/v1"
              }
              aria-describedby={
                isLocal || source.provider === "custom"
                  ? `base-url-hint-${which}`
                  : undefined
              }
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
            />
            {(isLocal || source.provider === "custom") && (
              <div id={`base-url-hint-${which}`} className={styles.urlHint}>
                {(() => {
                  const d = isLocal
                    ? describeLmStudioBaseUrl(source.baseUrl || "")
                    : describeCustomBaseUrl(source.baseUrl || "");
                  return (
                    <>
                      {d.normalized && (
                        <span className={styles.urlNorm}>→ {d.normalized}</span>
                      )}
                      {d.tips.slice(0, 2).map((t, i) => (
                        <span key={`tip-${i}`} className={styles.urlTip}>
                          {t}
                        </span>
                      ))}
                    </>
                  );
                })()}
              </div>
            )}
          </div>
        )}

        <div className={styles.field}>
          <div className={styles.fieldLabelRow}>
            <label htmlFor={`model-${which}`}>
              Model
              {details.length > 0 ? ` (${details.length})` : ""}
            </label>
            {runtime.defaultModelId && (
              <button
                type="button"
                className={styles.linkish}
                onClick={() =>
                  updateSource(which, { model: runtime.defaultModelId })
                }
                title="Use LM Studio currently loaded default"
              >
                Use loaded default
              </button>
            )}
          </div>
          <div className={styles.row}>
            {details.length > 0 ? (
              <select
                id={`model-${which}`}
                className={styles.modelSelect}
                value={(() => {
                  const loadedIds = details
                    .filter((m) => m.loaded === true)
                    .map((m) => m.id);
                  // Prefer ● loaded when known, but always clamp to a real option id.
                  let preferred = source.model;
                  if (isLocal && loadedIds.length > 0) {
                    if (source.model && loadedIds.includes(source.model)) {
                      preferred = source.model;
                    } else if (
                      runtime.defaultModelId &&
                      loadedIds.includes(runtime.defaultModelId)
                    ) {
                      preferred = runtime.defaultModelId;
                    } else {
                      preferred = loadedIds[0];
                    }
                  } else if (
                    runtime.defaultModelId &&
                    details.some((m) => m.id === runtime.defaultModelId)
                  ) {
                    preferred = source.model || runtime.defaultModelId;
                  }
                  return safeSelectValue(details, preferred);
                })()}
                onChange={(e) => updateSource(which, { model: e.target.value })}
              >
                {details.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.loaded === true
                      ? `● ${shortModel(m.id)} (loaded)`
                      : m.loaded === false
                        ? `○ ${shortModel(m.id)}`
                        : shortModel(m.id)}
                  </option>
                ))}
              </select>
            ) : (
              <input
                className={styles.modelSelect}
                value={source.model}
                onChange={(e) => updateSource(which, { model: e.target.value })}
                placeholder={
                  isLocal
                    ? "auto (loaded model)"
                    : source.provider === "xai"
                      ? "grok-4.5"
                      : "model id"
                }
              />
            )}
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.scanBtn}`}
              onClick={() => void fetchModels(which)}
              disabled={runtime.conn === "loading" || busy}
              title="List models from this provider. Always available — retry after errors."
            >
              {runtime.conn === "loading"
                ? "Scanning…"
                : runtime.conn === "error"
                  ? "Retry"
                  : "Scan"}
            </button>
          </div>
          {isLocal && (() => {
            const loadedRows = details.filter((m) => m.loaded === true);
            const selectedRow = details.find((m) => m.id === source.model);
            if (runtime.conn === "loading") return null;
            if (loadedRows.length > 0) {
              const ids = loadedRows.map((m) => shortModel(m.id)).join(", ");
              const selectedIsLoaded = selectedRow?.loaded === true;
              return (
                <div
                  className={
                    selectedIsLoaded ? styles.hintOk : styles.hintBad
                  }
                  style={{ marginTop: 6 }}
                >
                  <strong>LM Studio reports ● in memory:</strong> {ids}
                  {!selectedIsLoaded && source.model ? (
                    <>
                      <br />
                      Selection <code>{shortModel(source.model)}</code> is{" "}
                      <strong>not</strong> loaded on this host — chat will pin
                      to the ● model above (or load will fail).
                    </>
                  ) : null}
                  {loadedRows[0]?.loadedContextLength != null ? (
                    <>
                      <br />
                      Loaded context:{" "}
                      {loadedRows[0].loadedContextLength.toLocaleString()}
                      {loadedRows[0].maxContextLength != null
                        ? ` (GGUF max ${loadedRows[0].maxContextLength.toLocaleString()})`
                        : ""}
                    </>
                  ) : null}
                </div>
              );
            }
            if (details.length > 0 && runtime.hasLoadState === false) {
              return (
                <div className={styles.hint} style={{ marginTop: 6 }}>
                  No ● load flags from this host — catalog only. Pick the model
                  that is actually loaded in LM Studio.
                </div>
              );
            }
            if (details.length > 0) {
              return (
                <div className={styles.hintBad} style={{ marginTop: 6 }}>
                  No model is loaded on this LM Studio host right now. Load
                  Qwen (or your model) in LM Studio on the server, then Scan
                  again.
                </div>
              );
            }
            return null;
          })()}
        </div>

        <div className={styles.field}>
          <div className={styles.fieldLabelRow}>
            <label htmlFor={`personality-${which}`}>Personality</label>
            <button
              type="button"
              className={styles.linkish}
              title="Roll a random personality from the roster (like Dialectic Arena 🎲)"
              onClick={() => {
                const p = randomPersonality();
                setPersonality(p.id as PersonalityId);
                setStatus(
                  `${which.toUpperCase()} personality → ${p.name}`
                );
              }}
            >
              <Icon name="sparkles" size={14} /> Randomize
            </button>
          </div>
          <select
            id={`personality-${which}`}
            value={safeSelectValue(
              PERSONALITIES.map((p) => ({ id: p.id })),
              personality
            )}
            onChange={(e) =>
              setPersonality(e.target.value as PersonalityId)
            }
          >
            {PERSONALITIES.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <div className={styles.hint}>
            {personality === "custom"
              ? "Type any custom personality or persona instructions below"
              : PERSONALITIES.find((p) => p.id === personality)?.blurb}
          </div>

          {personality === "custom" && (
            <div style={{ marginTop: "0.55rem" }}>
              <label
                htmlFor={`custom-personality-${which}`}
                style={{
                  fontSize: "12px",
                  fontWeight: 600,
                  color: "var(--text-muted)",
                  display: "block",
                  marginBottom: "4px",
                }}
              >
                Custom Personality Prompt ({which.toUpperCase()})
              </label>
              <textarea
                id={`custom-personality-${which}`}
                rows={3}
                className={styles.systemTextarea}
                placeholder="e.g. You are a senior security auditor. Be precise, surface vulnerabilities, and provide clean code fixes."
                value={customPersonality}
                onChange={(e) => setCustomPersonality(e.target.value)}
              />
            </div>
          )}
        </div>

        <div className={styles.hint}>
          Source id: <strong>{derived}</strong>
        </div>

        <div className={styles.field}>
          <label>
            <span>Temperature</span>
            <span>{(source.temperature ?? 0.5).toFixed(2)}</span>
          </label>
          <input
            type="range"
            min={0}
            max={1.5}
            step={0.05}
            value={source.temperature ?? 0.5}
            onChange={(e) =>
              updateSource(which, { temperature: Number(e.target.value) })
            }
          />
        </div>

        <div className={styles.field}>
          <label>
            <span>Max tokens</span>
            <span>{source.maxTokens ?? FAST_DEFAULTS.maxTokens}</span>
          </label>
          <input
            type="range"
            min={256}
            max={16384}
            step={256}
            value={source.maxTokens ?? FAST_DEFAULTS.maxTokens}
            onChange={(e) =>
              updateSource(which, { maxTokens: Number(e.target.value) })
            }
          />
          <p className={styles.hint}>
            Hard cap per generation segment. Long Board memos: use ≥8k–16k.
            MattChat auto-continues up to 3 extra segments if the model hits
            the cap or stops mid multi-part answer.
          </p>
        </div>

        <div
          className={`${styles.hint} ${
            runtime.conn === "ok"
              ? styles.hintOk
              : runtime.conn === "error"
                ? styles.hintBad
                : ""
          }`}
        >
          {runtime.message ||
            (isLocal
              ? "1 Send = 1 chat stream. Scan is optional."
              : PROVIDER_META[source.provider].description)}
        </div>
        {isLocal && runtime.diagnostics && runtime.diagnostics.length > 0 && (
          <ul className={styles.diagList}>
            {runtime.diagnostics.map((line, i) => (
              <li key={`diag-${which}-${i}`}>{line}</li>
            ))}
          </ul>
        )}
      </div>
    );
  };

  if (!hydrated) {
    return (
      <div className={styles.boot}>
        <img
          src="/professor-charlie.png"
          alt="Professor Charlie — MattChat Mascot"
          width={80}
          height={80}
          className={styles.bootLogo}
        />
        <div>Starting {DEFAULT_CLIENT_NAME}…</div>
      </div>
    );
  }

  const displayName = clientName.trim() || DEFAULT_CLIENT_NAME;

  let lastAnsweredA = "";
  let lastAnsweredB = "";
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (!lastAnsweredA && msg.kind === "ab" && msg.a.model) lastAnsweredA = msg.a.model;
    if (!lastAnsweredB && msg.kind === "ab" && msg.b.model) lastAnsweredB = msg.b.model;
    if (!lastAnsweredA && msg.kind === "autopilot" && msg.speaker === "a" && msg.model) {
      lastAnsweredA = msg.model;
    }
    if (!lastAnsweredB && msg.kind === "autopilot" && msg.speaker === "b" && msg.model) {
      lastAnsweredB = msg.model;
    }
    if (lastAnsweredA && lastAnsweredB) break;
  }

  const effectiveModelA =
    sourceA.model || runtimeA.defaultModelId || lastAnsweredA;
  const effectiveModelB =
    sourceB.model || runtimeB.defaultModelId || lastAnsweredB;

  const topSub =
    mode === "single"
      ? sourceLabel(sourceA.provider, effectiveModelA)
      : `A: ${sourceLabel(sourceA.provider, effectiveModelA)}  ·  B: ${sourceLabel(sourceB.provider, effectiveModelB)}`;

  const renderRefereeConfigRow = (sideWord: "Side" | "Session") => {
    const refCatalog = getRefereeCatalog();
    return (
      <div className={styles.refereeConfigRow}>
        <label className={styles.autopilotField}>
          <span>AI Referee</span>
          <select
            value={refereeTarget}
            disabled={busy || refereeRunning}
            onChange={(e) =>
              setRefereeTarget(e.target.value as "a" | "b" | "custom")
            }
          >
            <option value="a">
              {sideWord} A ({shortModel(effectiveModelA)})
            </option>
            <option value="b">
              {sideWord} B ({shortModel(effectiveModelB)})
            </option>
            <option value="custom">LM Studio / Other Model</option>
          </select>
        </label>
        {refereeTarget === "custom" && (
          <>
            <label className={styles.autopilotField}>
              <span>Provider</span>
              <select
                value={sourceReferee.provider}
                disabled={busy || refereeRunning}
                onChange={(e) => {
                  const nextProv = e.target.value as ProviderId;
                  setSourceReferee({
                    ...defaultSource(nextProv),
                    model:
                      nextProv === "lmstudio"
                        ? ""
                        : PROVIDER_META[nextProv].defaultModel,
                  });
                  setRefereeScanNote("");
                }}
              >
                {(Object.keys(PROVIDER_META) as ProviderId[]).map((p) => (
                  <option key={p} value={p}>
                    {PROVIDER_META[p].shortName}
                  </option>
                ))}
              </select>
            </label>
            {(sourceReferee.provider === "lmstudio" ||
              sourceReferee.provider === "custom") && (
              <label className={styles.autopilotField}>
                <span>Base URL</span>
                <input
                  type="text"
                  className={styles.refereeInput}
                  value={sourceReferee.baseUrl || ""}
                  disabled={busy || refereeRunning}
                  placeholder={lmStudioDefaultBaseUrl}
                  onChange={(e) =>
                    setSourceReferee((prev) => ({
                      ...prev,
                      baseUrl: e.target.value,
                    }))
                  }
                />
              </label>
            )}
            <label className={styles.autopilotField}>
              <span>Model</span>
              {refCatalog.length > 0 ? (
                <select
                  value={safeSelectValue(refCatalog, sourceReferee.model)}
                  disabled={busy || refereeRunning}
                  onChange={(e) =>
                    setSourceReferee((prev) => ({
                      ...prev,
                      model: e.target.value,
                      label: undefined,
                    }))
                  }
                >
                  {refCatalog.map((m) => (
                    <option key={m.id} value={m.id}>
                      {displayModelName(m.id)}
                      {m.loaded ? " (loaded)" : ""}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  className={styles.refereeInput}
                  value={sourceReferee.model}
                  disabled={busy || refereeRunning}
                  placeholder={
                    PROVIDER_META[sourceReferee.provider].defaultModel ||
                    "loaded LM Studio model"
                  }
                  onChange={(e) =>
                    setSourceReferee((prev) => ({
                      ...prev,
                      model: e.target.value,
                      label: undefined,
                    }))
                  }
                />
              )}
            </label>
            <button
              type="button"
              className={styles.ghostBtn}
              disabled={busy || refereeScanning || refereeRunning}
              onClick={() => void scanRefereeModels()}
              title="Scan available models for the referee provider"
            >
              {refereeScanning ? "Scanning…" : "Scan"}
            </button>
            {refereeScanNote && (
              <span className={styles.metric}>{refereeScanNote}</span>
            )}
          </>
        )}
        <label className={`${styles.autopilotField} ${styles.refereeFocusField}`}>
          <span>Judging Focus</span>
          <input
            type="text"
            className={styles.refereeInput}
            value={refereeCriteria}
            disabled={busy || refereeRunning}
            placeholder="Optional (e.g. technical accuracy, logic, conciseness)"
            onChange={(e) => setRefereeCriteria(e.target.value)}
          />
        </label>
      </div>
    );
  };

  const renderWindowModelSelector = (which: "a" | "b") => {
    const source = which === "a" ? sourceA : sourceB;
    const runtime = which === "a" ? runtimeA : runtimeB;
    const personality = which === "a" ? personalityA : personalityB;
    const setPersonality = which === "a" ? setPersonalityA : setPersonalityB;
    const isLocal = isLmStudio(source.provider);
    const cacheKey = `${source.provider}::${(source.baseUrl || "").trim()}`;
    const cachedDetails = catalogCache[cacheKey] || [];
    const details: ModelRow[] =
      runtime.modelDetails.length > 0
        ? runtime.modelDetails
        : runtime.models.length > 0
          ? runtime.models.map((id) => ({
              id,
              loaded: undefined as boolean | undefined,
            }))
          : cachedDetails;

    const fallbackOptions: ModelRow[] = [];
    if (details.length === 0) {
      if (source.model) {
        fallbackOptions.push({ id: source.model });
      }
      const def = PROVIDER_META[source.provider].defaultModel;
      if (def && !fallbackOptions.some((o) => o.id === def)) {
        fallbackOptions.push({ id: def });
      }
      if (fallbackOptions.length === 0) {
        fallbackOptions.push({ id: "" });
      }
    }
    const selectOptions = details.length > 0 ? details : fallbackOptions;

    return (
      <div
        className={`${styles.windowModelCard} ${
          which === "a" ? styles.windowModelCardA : styles.windowModelCardB
        }`}
      >
        <div className={styles.windowModelHead}>
          <span className={which === "a" ? styles.badgeA : styles.badgeB}>
            {which.toUpperCase()}
          </span>
          <select
            aria-label={`Session ${which.toUpperCase()} provider`}
            className={styles.windowProviderSelect}
            value={source.provider}
            disabled={busy}
            onChange={(e) => {
              const provider = e.target.value as ProviderId;
              updateSource(which, {
                provider,
                model: isLmStudio(provider)
                  ? source.provider === "lmstudio" && source.model.trim()
                    ? source.model
                    : ""
                  : PROVIDER_META[provider].defaultModel,
                baseUrl: isLmStudio(provider)
                  ? source.baseUrl || ""
                  : provider === "custom"
                    ? source.baseUrl
                    : "",
                label: undefined,
              });
              const nextKey = `${provider}::${(
                isLmStudio(provider)
                  ? source.baseUrl || ""
                  : provider === "custom"
                    ? source.baseUrl || ""
                    : ""
              ).trim()}`;
              if (!catalogCache[nextKey]?.length) {
                setTimeout(() => void fetchModels(which), 0);
              }
            }}
          >
            {(Object.keys(PROVIDER_META) as ProviderId[]).map((id) => (
              <option key={id} value={id}>
                {PROVIDER_META[id].name}
              </option>
            ))}
          </select>
          <span
            className={`${styles.conn} ${connClass(runtime.conn)}`}
            title="Connection status"
          >
            <span className={styles.connDot} />
            {source.model
              ? runtime.conn === "ok"
                ? "Ready"
                : "Set"
              : connLabel(runtime.conn)}
          </span>
        </div>
        <div className={styles.windowModelRow}>
          <select
            aria-label={`Session ${which.toUpperCase()} model`}
            className={styles.windowModelSelect}
            disabled={busy}
            value={(() => {
              if (source.model && selectOptions.some((m) => m.id === source.model)) {
                return source.model;
              }
              const loadedIds = selectOptions
                .filter((m) => m.loaded === true)
                .map((m) => m.id);
              let preferred = source.model;
              if (isLocal && loadedIds.length > 0) {
                preferred =
                  runtime.defaultModelId &&
                  loadedIds.includes(runtime.defaultModelId)
                    ? runtime.defaultModelId
                    : loadedIds[0];
              } else if (
                runtime.defaultModelId &&
                selectOptions.some((m) => m.id === runtime.defaultModelId)
              ) {
                preferred = runtime.defaultModelId;
              }
              return safeSelectValue(selectOptions, preferred);
            })()}
            onChange={(e) => updateSource(which, { model: e.target.value })}
          >
            {selectOptions.map((m) => (
              <option key={m.id || "__empty__"} value={m.id}>
                {m.id === ""
                  ? runtime.conn === "loading"
                    ? "Scanning available models…"
                    : isLocal
                      ? "auto (loaded model) — click Scan"
                      : "Click Scan to load models"
                  : m.loaded === true
                    ? `● ${shortModel(m.id)} (loaded)`
                    : m.loaded === false
                      ? `○ ${shortModel(m.id)}`
                      : shortModel(m.id)}
              </option>
            ))}
          </select>
          <select
            aria-label={`Session ${which.toUpperCase()} personality`}
            className={styles.windowPersonalitySelect}
            disabled={busy}
            value={personality}
            onChange={(e) => setPersonality(e.target.value as PersonalityId)}
          >
            {PERSONALITIES.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={`${styles.iconBtn} ${styles.scanBtn}`}
            onClick={() => void fetchModels(which)}
            disabled={runtime.conn === "loading" || busy}
            title={`Scan models for Session ${which.toUpperCase()}`}
          >
            {runtime.conn === "loading"
              ? "…"
              : runtime.conn === "error"
                ? "Retry"
                : "Scan"}
          </button>
        </div>
      </div>
    );
  };

  const sharedModals = (
    <>
      <AttachHelpModal
        open={attachHelpOpen}
        onClose={() => setAttachHelpOpen(false)}
        onOpenFullHelp={() => setHelpOpen(true)}
      />

      <KeyManager
        open={apiConfigOpen}
        onOpenChange={(next) => {
          setApiConfigOpen(next);
          if (!next) handleKeysUpdated();
        }}
        onKeysUpdated={handleKeysUpdated}
        panelOnly
      />
      <ExportSessionModal
        open={exportOpen}
        mode={exportMode}
        sessionId={sessionId}
        metricsCount={sessionMetrics.length}
        messagesCount={messages.length}
        hasAb={hasAbInSession}
        onCancel={() => {
          setExportOpen(false);
          if (exportMode === "clear") {
            setStatus("Clear cancelled — chats kept.");
          }
        }}
        onConfirm={applyExportAndMaybeClear}
      />
      <HelpPanel
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        clientName={clientName}
        onClientNameChange={applyClientName}
      />
    </>
  );

  const benchPanelNode = (
    <MultiBenchPanel
      slots={benchSlots}
      onSlotsChange={setBenchSlots}
      judgeSource={benchJudgeSource}
      onJudgeSourceChange={setBenchJudgeSource}
      judgeCriteria={benchJudgeCriteria}
      onJudgeCriteriaChange={setBenchJudgeCriteria}
      autoJudge={benchAutoJudge}
      onAutoJudgeChange={setBenchAutoJudge}
      fastMode={fastMode}
      onFastModeChange={setFastMode}
      lmStudioModels={runtimeA.modelDetails}
      lmStudioHasLoadState={runtimeA.hasLoadState}
      lmStudioBaseUrl={sourceA.baseUrl || lmStudioDefaultBaseUrl}
      catalogByProvider={catalogCache}
      scanningLm={runtimeA.conn === "loading"}
      onScanLm={() => void fetchModels("a")}
      onScanProvider={(p, url) => void scanBenchProvider(p, url)}
      runs={benchRuns}
      running={benchRunning}
      activeSlotIndex={benchActiveIndex}
      judgeRunning={benchJudgeRunning}
      suiteProgress={benchSuiteProgress}
      onRunJudge={(id) => void runBenchJudge(id)}
      onRetrySlot={(id, idx) => void retryBenchSlot(id, idx)}
      onExportRun={exportBenchRun}
      onExportCsv={exportBenchCsv}
      onExportAllCsv={exportAllBenchCsv}
      onExportRunsJson={exportBenchRunsJson}
      onImportRunsJson={importBenchRunsJson}
      onCopyRun={copyBenchRun}
      onRerunPrompt={(p) => void send(p)}
      onRunSuite={(prompts, name) => void runMultiBenchSuite(prompts, name)}
      onDeleteRun={deleteBenchRun}
      onRestoreRun={restoreBenchRun}
      onClearRuns={resetAllChats}
      onPickStarter={(p) => setInput(p)}
      onStop={stopCurrentRun}
    />
  );

  if (layoutMode === "bridge") {
    return (
      <>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".pdf,.docx,.txt,.md,.csv,.json,.xml,.html,.log,.png,.jpg,.jpeg,.gif,.webp,.mp3,.wav,.m4a,.ogg,.flac,.mp4,.webm,.mov,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/*,image/*,audio/*,video/*"
          style={{ display: "none" }}
          onChange={(e) => {
            if (e.target.files?.length) {
              void prepareFiles(e.target.files);
              e.target.value = "";
            }
          }}
        />
        <BridgeShell
          clientName={displayName}
          onClientNameChange={applyClientName}
          chatName={chatName}
          onChatNameChange={setChatName}
          mode={mode}
          setMode={setMode}
          sourceA={sourceA}
          setSourceA={setSourceA}
          sourceB={sourceB}
          setSourceB={setSourceB}
          runtimeA={runtimeA}
          runtimeB={runtimeB}
          messages={messages as unknown as BridgeMessage[]}
          sessionMetrics={sessionMetrics}
          sessionTokenTotals={sessionTokenTotals}
          fastMode={fastMode}
          setFastMode={setFastMode}
          personalityA={personalityA}
          setPersonalityA={(v) => setPersonalityA(v as typeof personalityA)}
          personalityB={personalityB}
          setPersonalityB={(v) => setPersonalityB(v as typeof personalityB)}
          customPersonalityA={customPersonalityA}
          setCustomPersonalityA={setCustomPersonalityA}
          customPersonalityB={customPersonalityB}
          setCustomPersonalityB={setCustomPersonalityB}
          debateStanceA={debateStanceA}
          setDebateStanceA={setDebateStanceA}
          debateStanceB={debateStanceB}
          setDebateStanceB={setDebateStanceB}
          debateConviction={debateConviction}
          setDebateConviction={setDebateConviction}
          autopilotRounds={autopilotRounds}
          setAutopilotRounds={setAutopilotRounds}
          refereeRunning={refereeRunning}
          onJudgeDebate={() => void runReferee()}
          onPublishDebateArticle={publishDebateArticle}
          systemPrompt={systemPrompt}
          setSystemPrompt={setSystemPrompt}
          input={input}
          setInput={setInput}
          attachments={attachments.map(preparedToPreview)}
          onRemoveAttachment={removeAttachment}
          onAttachClick={() => fileInputRef.current?.click()}
          onSend={(p) => void send(p)}
          onStop={stopCurrentRun}
          busy={busy}
          autopilotRunning={autopilotRunning}
          canSend={canSend}
          onScan={(w) => void fetchModels(w)}
          onOpenKeys={() => setApiConfigOpen(true)}
          onOpenExport={() => openExport("export")}
          onOpenClear={resetAllChats}
          onOpenHelp={() => setHelpOpen(true)}
          onVoteAb={(id, w) => setWinner(id, w)}
          onJudgeAb={(id) => void runAbReferee(id)}
          onReportAb={(id) => {
            const target = messages.find(
              (msg): msg is Extract<UiMessage, { kind: "ab" }> =>
                msg.id === id && msg.kind === "ab"
            );
            if (!target) return;
            const stamp = new Date()
              .toISOString()
              .replace(/[:.]/g, "-")
              .slice(0, 19);
            downloadChatMarkdown(
              `mattchat-ab-report-${stamp}.md`,
              buildAbReport(target)
            );
            setStatus("Consolidated Two-Stack A/B Report downloaded (.md).");
          }}
          onSwitchClassic={() => switchLayout("classic")}
          lmStudioDefaultBaseUrl={lmStudioDefaultBaseUrl}
          benchContent={benchPanelNode}
          benchCount={benchSlots.length}
        />
        {sharedModals}
      </>
    );
  }

  return (
    <div className={`${styles.shell} ${styles.lcarsShell}`} data-theme="mattchat">
      <aside
        className={`${styles.sidebar} ${
          sidebarOpenMobile ? styles.sidebarOpen : ""
        }`}
      >
        <div className={styles.brand}>
          <div className={styles.brandLeft}>
            {editingName ? (
              <form
                className={styles.brandNameForm}
                onSubmit={(e) => {
                  e.preventDefault();
                  applyClientName(nameDraft);
                }}
              >
                <input
                  ref={nameInputRef}
                  className={styles.brandNameInput}
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  onBlur={() => applyClientName(nameDraft)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setNameDraft(clientName);
                      setEditingName(false);
                    }
                  }}
                  maxLength={48}
                  aria-label="Client name"
                  spellCheck={false}
                />
              </form>
            ) : (
              <button
                type="button"
                className={styles.brandNameBtn}
                onClick={() => {
                  setNameDraft(clientName);
                  setEditingName(true);
                }}
                title="Click to rename this client (your local label)"
              >
                <h1>{displayName}</h1>
                <span className={styles.brandEditHint} aria-hidden>
                  <Icon name="file" size={14} />
                </span>
              </button>
            )}
            <div className={styles.officialBrand} title={`${APP_BRAND} ${appVersionLabel()} · Mascot: Professor Charlie`}>
              <div className={styles.officialBrandRow}>
                <img
                  src="/professor-charlie.png"
                  alt="Professor Charlie — MattChat Mascot"
                  width={34}
                  height={34}
                  className={styles.officialMarkImg}
                />
                <div className={styles.officialBrandText}>
                  <span className={styles.officialName}>{APP_BRAND}</span>
                  <span className={styles.officialMeta}>
                    <span className={styles.officialVersion}>{appVersionLabel()}</span>
                    <span className={styles.officialDot} aria-hidden>
                      ·
                    </span>
                    <span className={styles.officialBuilt}>{appBuiltByLabel()}</span>
                  </span>
                </div>
              </div>
            </div>
            <p className={styles.brandTagline}>{APP_TAGLINE}</p>
            <div
              className={styles.modeToggle}
              role="group"
              aria-label="Interface style"
              style={{ marginTop: 8 }}
            >
              <button
                type="button"
                className={styles.modeBtn}
                onClick={() => switchLayout("bridge")}
              >
                LCARS
              </button>
              <button
                type="button"
                className={`${styles.modeBtn} ${styles.modeBtnActive}`}
                aria-pressed="true"
                onClick={() => switchLayout("classic")}
              >
                Classic
              </button>
            </div>
          </div>
          <span className={styles.portPill}>:{activePort}</span>
        </div>
        <HostStatusBar />

        <div className={styles.section}>
          <div className={styles.sectionTitle}>
            <span>Response speed</span>
          </div>
          <div className={styles.modeToggle}>
            <button
              type="button"
              className={`${styles.modeBtn} ${
                fastMode ? styles.modeBtnActive : ""
              }`}
              onClick={() => setFastMode(true)}
              title="Disable thinking / CoT — target seconds on Metal"
            >
              Fast
            </button>
            <button
              type="button"
              className={`${styles.modeBtn} ${
                !fastMode ? styles.modeBtnActive : ""
              }`}
              onClick={() => setFastMode(false)}
              title="Allow thinking models (slower, minutes on long CoT)"
            >
              Thinking
            </button>
          </div>
          <p className={styles.hint}>
            {fastMode
              ? `Fast: no CoT, max ${FAST_DEFAULTS.maxTokens} tokens.`
              : `Thinking: full CoT, max ${FAST_DEFAULTS.thinkingMaxTokens} tokens.`}
          </p>
        </div>

        <details className={styles.advancedDetails}>
          <summary className={styles.advancedSummary}>
            Advanced Source A{(mode === "ab" || mode === "autopilot") ? " / B" : ""} Settings
          </summary>
          <div className={styles.advancedBody}>
            {renderSourceEditor("a")}
            {(mode === "ab" || mode === "autopilot") && renderSourceEditor("b")}
          </div>
        </details>

        <div className={styles.section}>
          <div className={styles.sectionTitle}>Base system prompt</div>
          <div className={styles.field}>
            <textarea
              rows={3}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
            />
          </div>
        </div>

        {history.length > 0 && (
          <div className={styles.section}>
            <div className={styles.sectionTitle}>
              <span>Recent winners</span>
              <button
                type="button"
                className={styles.linkish}
                onClick={() => {
                  setHistory([]);
                  setStatus("Winner history cleared.");
                }}
                title="Clear A/B winner history only"
              >
                Clear
              </button>
            </div>
            <div className={styles.history}>
              {history.slice(0, 6).map((h, i) => (
                <div
                  key={`${h.id}__${h.at}__${i}`}
                  className={styles.historyItem}
                >
                  <strong>
                    {h.winner === "tie"
                      ? "Tie"
                      : h.winner === "a"
                        ? `A · ${h.aLabel}`
                        : `B · ${h.bLabel}`}
                  </strong>
                  <div>
                    {h.prompt.slice(0, 72)}
                    {h.prompt.length > 72 ? "…" : ""}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {status && <p className={styles.hint}>{status}</p>}
      </aside>

      <main className={styles.main}>
        <div className={styles.topbar}>
          <div className={styles.topbarMeta}>
            {editingChatName ? (
              <form
                className={styles.brandNameForm}
                onSubmit={(e) => {
                  e.preventDefault();
                  setChatName(chatNameDraft.trim().slice(0, 64));
                  setEditingChatName(false);
                }}
              >
                <input
                  autoFocus
                  className={styles.brandNameInput}
                  value={chatNameDraft}
                  placeholder="Chat name (optional)"
                  maxLength={64}
                  aria-label="Chat name"
                  onChange={(e) => setChatNameDraft(e.target.value)}
                  onBlur={() => {
                    setChatName(chatNameDraft.trim().slice(0, 64));
                    setEditingChatName(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setChatNameDraft(chatName);
                      setEditingChatName(false);
                    }
                  }}
                />
              </form>
            ) : (
              <button
                type="button"
                className={styles.brandNameBtn}
                onClick={() => {
                  setChatNameDraft(chatName);
                  setEditingChatName(true);
                }}
                title="Click to rename this chat"
              >
                <h2>
                  {chatName.trim() ||
                    (mode === "single"
                      ? displayName
                      : mode === "ab"
                        ? "A/B Compare"
                        : "Debate A↔B")}
                </h2>
              </button>
            )}
            <div className={styles.topbarSub}>{topSub}</div>
          </div>

          <div
            className={`${styles.sessionTokens} ${
              liveGen?.active ? styles.liveTokensActive : ""
            }`}
            role="status"
            aria-live="polite"
            aria-atomic="true"
            title={
              liveGen?.exact
                ? "Token counts from provider usage"
                : "Session telemetry"
            }
          >
            {liveGen ? (
              <span className={styles.liveSummaryLine}>
                <span className={styles.livePulse} aria-hidden />
                <strong>{liveGen.active ? "Live" : "Last"}</strong>
                <span>{formatTokenCount(liveGen.outTokens)} out</span>
                <span className={styles.liveTps}>
                  {formatTokPerSec(liveGen.tokensPerSec)}
                </span>
                <span>
                  {liveGen.elapsedMs >= 1000
                    ? `${(liveGen.elapsedMs / 1000).toFixed(2)}s`
                    : `${liveGen.elapsedMs}ms`}
                </span>
              </span>
            ) : null}
            <span>
              Session {formatTokenCount(sessionTokenTotals.total)} tok ·{" "}
              {sessionTokenTotals.queries}
            </span>
          </div>

          <div className={styles.topbarSpacer} />

          <div
            className={styles.mainModeBar}
            role="toolbar"
            aria-label="Workspace mode and theme"
          >
            <div className={styles.mainModeGroup} role="group" aria-label="Chat mode">
              <button
                type="button"
                className={`${styles.mainModeBtn} ${
                  mode === "single" ? styles.mainModeBtnActive : ""
                }`}
                aria-pressed={mode === "single"}
                disabled={autopilotRunning}
                onClick={() => setMode("single")}
              >
                Single
              </button>
              <button
                type="button"
                className={`${styles.mainModeBtn} ${
                  mode === "ab" ? styles.mainModeBtnActive : ""
                }`}
                aria-pressed={mode === "ab"}
                disabled={autopilotRunning}
                onClick={() => setMode("ab")}
              >
                A/B
              </button>
              <button
                type="button"
                className={`${styles.mainModeBtn} ${
                  mode === "autopilot" ? styles.mainModeBtnActive : ""
                }`}
                aria-pressed={mode === "autopilot"}
                disabled={autopilotRunning}
                onClick={() => setMode("autopilot")}
                title="Run Session A vs Session B in back-and-forth debate"
              >
                Debate
              </button>
              <button
                type="button"
                className={`${styles.mainModeBtn} ${
                  mode === "bench" ? styles.mainModeBtnActive : ""
                }`}
                aria-pressed={mode === "bench"}
                disabled={autopilotRunning}
                onClick={() => setMode("bench")}
                title="Ask one question to 4–5 models in serial with AI Quality Judge"
              >
                Multi-Model
              </button>
            </div>
            <button
              type="button"
              className={styles.mobileSourcesBtn}
              aria-expanded={sidebarOpenMobile}
              onClick={() => setSidebarOpenMobile((v) => !v)}
            >
              {sidebarOpenMobile ? "Hide Panel" : "Panel"}
            </button>
          </div>
          <div className={styles.topActions}>
            <div className={styles.desktopTopActions}>
              <button
                type="button"
                className={styles.ghostBtn}
                title="Switch to LCARS Bridge Console layout"
                onClick={() => switchLayout("bridge")}
              >
                <Icon name="split" size={14} />
                <span>Bridge</span>
              </button>
              <button
                type="button"
                className={styles.ghostBtn}
                disabled={!sessionMetrics.length && !messages.length}
                title="Export metrics CSV and/or full chat transcript"
                onClick={() => openExport("export")}
              >
                <Icon name="download" size={14} />
                <span>
                  Export
                  {sessionMetrics.length > 0 ? ` (${sessionMetrics.length})` : ""}
                </span>
              </button>
              <ApiKeysButton
                configuredCount={configuredKeysCount}
                onClick={() => setApiConfigOpen(true)}
              />
              <HelpButton onClick={() => setHelpOpen(true)} />
            </div>
            <div className={styles.moreMenuWrap} ref={topMenuRef}>
              <button
                type="button"
                className={styles.iconBtn}
                aria-label="More actions"
                aria-expanded={topMenuOpen}
                aria-haspopup="menu"
                title="More actions (Bridge, Export, Keys, Help, Scan, Clear)"
                onClick={() => setTopMenuOpen((v) => !v)}
              >
                <Icon name="more" size={16} />
              </button>
              {topMenuOpen && (
                <div className={styles.moreMenu} role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    className={`${styles.moreMenuItem} ${styles.mobileOnlyMenuItem}`}
                    disabled={!sessionMetrics.length && !messages.length}
                    onClick={() => {
                      setTopMenuOpen(false);
                      openExport("export");
                    }}
                  >
                    <Icon name="download" size={14} />
                    <span>
                      Export
                      {sessionMetrics.length > 0
                        ? ` (${sessionMetrics.length})`
                        : ""}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={`${styles.moreMenuItem} ${styles.mobileOnlyMenuItem}`}
                    onClick={() => {
                      setTopMenuOpen(false);
                      setApiConfigOpen(true);
                    }}
                  >
                    <Icon name="gear" size={14} />
                    <span>
                      API keys
                      {configuredKeysCount ? ` (${configuredKeysCount})` : ""}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={`${styles.moreMenuItem} ${styles.mobileOnlyMenuItem}`}
                    onClick={() => {
                      setTopMenuOpen(false);
                      setHelpOpen(true);
                    }}
                  >
                    <Icon name="help" size={14} />
                    <span>Help</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.moreMenuItem}
                    disabled={
                      busy ||
                      runtimeA.conn === "loading" ||
                      runtimeB.conn === "loading"
                    }
                    onClick={() => {
                      setTopMenuOpen(false);
                      void fetchModels("a");
                      if (mode === "ab" || mode === "autopilot") {
                        void fetchModels("b");
                      }
                    }}
                  >
                    <Icon name="scan" size={14} />
                    <span>
                      {runtimeA.conn === "loading" ||
                      ((mode === "ab" || mode === "autopilot") &&
                        runtimeB.conn === "loading")
                        ? "Scanning…"
                        : runtimeA.conn === "error" ||
                            ((mode === "ab" || mode === "autopilot") &&
                              runtimeB.conn === "error")
                          ? "Retry scan"
                          : "Scan models"}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={`${styles.moreMenuItem} ${styles.moreMenuDanger}`}
                    disabled={
                      busy && messages.length === 0 && !sessionMetrics.length
                    }
                    onClick={() => {
                      setTopMenuOpen(false);
                      openExport("clear");
                    }}
                  >
                    <Icon name="trash" size={14} />
                    <span>Clear all chats</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.moreMenuItem}
                    onClick={() => {
                      setTopMenuOpen(false);
                      switchLayout("bridge");
                    }}
                  >
                    <Icon name="split" size={14} />
                    <span>Bridge layout</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <section
          className={styles.modelWindowBar}
          aria-label="Active model selection above chat window"
        >
          <div
            className={
              mode === "single"
                ? styles.modelWindowSingle
                : styles.modelWindowGrid
            }
          >
            {renderWindowModelSelector("a")}
            {(mode === "ab" || mode === "autopilot") &&
              renderWindowModelSelector("b")}
          </div>
        </section>

        {mode === "ab" && (
          <section
            className={styles.autopilotBar}
            aria-label="A/B telemetry and AI Referee controls"
          >
            <div className={styles.abSessionBar}>
              <span className={styles.badgeA}>A</span>
              <span className={styles.metric}>
                {shortModel(effectiveModelA)} · Session:{" "}
                {sessionSideTotals.a.total.toLocaleString()} total ·{" "}
                {sessionSideTotals.a.out.toLocaleString()} out (
                {sessionSideTotals.a.queries})
              </span>
              <span className={styles.badgeB}>B</span>
              <span className={styles.metric}>
                {shortModel(effectiveModelB)} · Session:{" "}
                {sessionSideTotals.b.total.toLocaleString()} total ·{" "}
                {sessionSideTotals.b.out.toLocaleString()} out (
                {sessionSideTotals.b.queries})
              </span>
            </div>
            {renderRefereeConfigRow("Side")}
          </section>
        )}

        {mode === "autopilot" && (
          <section
            className={styles.autopilotBar}
            aria-label="Debate session controls"
          >
            <div className={styles.autopilotControls}>
              <label className={styles.autopilotField}>
                <span>Rounds</span>
                <select
                  value={
                    autopilotCustomMode
                      ? "custom"
                      : [0, 1, 2, 3, 4, 5, 6, 8, 10].includes(autopilotRounds)
                        ? String(autopilotRounds)
                        : "custom"
                  }
                  disabled={autopilotRunning}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === "custom") {
                      setAutopilotCustomMode(true);
                      if (autopilotRounds === 0) setAutopilotRounds(7);
                    } else {
                      setAutopilotCustomMode(false);
                      setAutopilotRounds(Number(val));
                    }
                  }}
                >
                  <option value="0">∞ Until Stopped</option>
                  {[1, 2, 3, 4, 5, 6, 8, 10].map((r) => (
                    <option key={r} value={String(r)}>
                      {r} {r === 1 ? "round" : "rounds"} ({r * 2} turns)
                    </option>
                  ))}
                  <option value="custom">Custom…</option>
                </select>
              </label>
              {(autopilotCustomMode ||
                ![0, 1, 2, 3, 4, 5, 6, 8, 10].includes(autopilotRounds)) && (
                <label className={styles.autopilotField}>
                  <span>Count</span>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    className={styles.refereeInput}
                    style={{ width: "68px", minWidth: "68px" }}
                    value={autopilotRounds || 1}
                    disabled={autopilotRunning}
                    onChange={(e) => {
                      const n = Math.max(
                        1,
                        Math.min(50, Math.floor(Number(e.target.value) || 1))
                      );
                      setAutopilotRounds(n);
                    }}
                  />
                </label>
              )}
              <label className={styles.autopilotField}>
                <span>Conviction</span>
                <select
                  value={debateConviction}
                  disabled={autopilotRunning}
                  onChange={(e) =>
                    setDebateConviction(e.target.value as DebateConviction)
                  }
                >
                  {DEBATE_CONVICTION_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className={styles.autopilotField}>
                <span>A Stance</span>
                <input
                  type="text"
                  className={styles.refereeInput}
                  placeholder="Inviolable A position / red lines…"
                  value={debateStanceA}
                  disabled={autopilotRunning}
                  onChange={(e) => setDebateStanceA(e.target.value)}
                />
              </label>
              <label className={styles.autopilotField}>
                <span>B Stance</span>
                <input
                  type="text"
                  className={styles.refereeInput}
                  placeholder="Inviolable B position / red lines…"
                  value={debateStanceB}
                  disabled={autopilotRunning}
                  onChange={(e) => setDebateStanceB(e.target.value)}
                />
              </label>
              <label className={styles.autopilotField}>
                <span>Pace</span>
                <select
                  value={autopilotDelayMs}
                  disabled={autopilotRunning}
                  onChange={(e) => setAutopilotDelayMs(Number(e.target.value))}
                >
                  <option value={300}>Fast (0.3s)</option>
                  <option value={800}>Normal (0.8s)</option>
                  <option value={2000}>Readable (2s)</option>
                </select>
              </label>
              <label
                className={styles.autopilotField}
                title="Automatically run the AI Referee when the debate finishes or when you hit Stop"
              >
                <input
                  type="checkbox"
                  checked={autoJudgeDebate}
                  onChange={(e) => setAutoJudgeDebate(e.target.checked)}
                />
                <span>Auto-judge</span>
              </label>
              <button
                type="button"
                className={styles.smallBtn}
                disabled={
                  !messages.some(
                    (m) =>
                      m.kind === "autopilot" &&
                      !m.error &&
                      Boolean(m.content.trim())
                  )
                }
                onClick={() => publishDebateArticle("html")}
                title="Publish print-ready Debate Article (.html) with Judgment + Full Transcript"
              >
                Publish Article (.html)
              </button>
              <button
                type="button"
                className={styles.smallBtn}
                disabled={
                  !messages.some(
                    (m) =>
                      m.kind === "autopilot" &&
                      !m.error &&
                      Boolean(m.content.trim())
                  )
                }
                onClick={() => publishDebateArticle("md")}
                title="Download Debate Article & Full Transcript as Markdown (.md)"
              >
                Article (.md)
              </button>
              {autopilotProgress && (
                <span className={styles.autopilotStatusPill} role="status">
                  Turn {autopilotProgress.turn}
                  {autopilotProgress.total ? `/${autopilotProgress.total}` : "/∞"} · Session{" "}
                  {autopilotProgress.speaker.toUpperCase()}
                </span>
              )}
            </div>
            <div className={styles.autopilotActions}>
              {autopilotRunning ? (
                <button
                  type="button"
                  className={styles.autopilotStopBtn}
                  onClick={stopAutopilot}
                >
                  Stop Debate
                </button>
              ) : (
                messages.some((m) => m.kind === "autopilot") && (
                  <button
                    type="button"
                    className={styles.ghostBtn}
                    disabled={busy}
                    onClick={() => void runAutopilot("", 2)}
                    title="Run 2 more back-and-forth turns"
                  >
                    Continue +2
                  </button>
                )
              )}
              <button
                type="button"
                className={styles.ghostBtn}
                disabled={!messages.length}
                onClick={() => void copyCapturedTranscript()}
                title="Copy aggregated debate transcript as Markdown"
              >
                {captureCopied ? "Copied!" : "Copy Debate"}
              </button>
              <button
                type="button"
                className={styles.ghostBtn}
                disabled={!messages.length}
                onClick={() => downloadCapturedTranscript()}
                title="Aggregate the debate into a single .md file"
              >
                Aggregate .md
              </button>
              <button
                type="button"
                className={styles.refereeBtn}
                disabled={
                  busy ||
                  autopilotRunning ||
                  refereeRunning ||
                  !messages.some(
                    (m) =>
                      m.kind === "autopilot" && !m.error && Boolean(m.content.trim())
                  )
                }
                onClick={() => void runReferee()}
                title="Aggregate the debate into a single transcript and have the AI Referee judge it"
              >
                {refereeRunning ? (
                  "Judging…"
                ) : (
                  <>
                    <Icon name="scale" size={14} />
                    <span>Judge Debate</span>
                  </>
                )}
              </button>
            </div>
            {renderRefereeConfigRow("Session")}
          </section>
        )}

        <div className={styles.chatArea}>
          {mode === "bench" ? (
            <div style={{ maxWidth: 1280, width: "100%", margin: "0 auto", padding: "12px 16px" }}>
              {benchPanelNode}
            </div>
          ) : messages.length === 0 ? (
            <div className={styles.empty}>
              <img
                src="/professor-charlie.png"
                alt="Professor Charlie — MattChat Mascot"
                width={96}
                height={96}
                className={styles.mascotHeroImg}
              />
              <div
                className={`${styles.lcarsStandbyBadge} ${
                  runtimeA.conn === "ok" || (mode === "ab" && runtimeB.conn === "ok")
                    ? styles.lcarsStandbyReady
                    : runtimeA.conn === "loading" || (mode === "ab" && runtimeB.conn === "loading")
                      ? styles.lcarsStandbyScanning
                      : styles.lcarsStandbyOffline
                }`}
              >
                {runtimeA.conn === "ok" || (mode === "ab" && runtimeB.conn === "ok")
                  ? `${displayName.toUpperCase()} READY`
                  : runtimeA.conn === "loading" || (mode === "ab" && runtimeB.conn === "loading")
                    ? "SCANNING MODELS…"
                    : `${displayName.toUpperCase()} OFFLINE`}
              </div>
              <h3>
                {mode === "single"
                  ? "Select a model above and enter a prompt"
                  : mode === "ab"
                    ? "Select two models above to compare side-by-side"
                    : "Window A vs Window B — Debate Stage"}
              </h3>
              <p>
                {runtimeA.conn !== "ok" && isLmStudio(sourceA.provider)
                  ? runtimeA.message ||
                    "Could not reach LM Studio. Set your host URL below and click Scan."
                  : mode === "single"
                    ? "Attach PDF, DOCX, text, images, audio, or video directly in the composer."
                    : mode === "ab"
                      ? "Pick any two providers or models above and send once to benchmark both."
                      : "Enter a debate topic below or pick a starter — Session A and Session B will debate back and forth until stopped or iteration limit."}
              </p>
              {runtimeA.conn !== "ok" && isLmStudio(sourceA.provider) && (
                <div className={styles.emptyHostRow}>
                  <label className={styles.srOnly} htmlFor="empty-lm-host">
                    LM Studio host
                  </label>
                  <input
                    id="empty-lm-host"
                    type="url"
                    className={styles.emptyHostInput}
                    value={sourceA.baseUrl}
                    placeholder={lmStudioDefaultBaseUrl}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSourceA((prev) => ({ ...prev, baseUrl: val }));
                    }}
                  />
                  <button
                    type="button"
                    className={styles.emptyHostScanBtn}
                    onClick={() => void fetchModels("a")}
                    disabled={runtimeA.conn === "loading"}
                  >
                    {runtimeA.conn === "loading" ? "Scanning…" : "Scan"}
                  </button>
                </div>
              )}
              {mode === "autopilot" && (
                <div className={styles.autopilotStarters}>
                  <div className={styles.starterChips}>
                    {[
                      "Debate whether local open-weights models will beat cloud frontier models by 2027.",
                      "Debate the best architecture for an autonomous Starfleet bridge diagnostic AI.",
                      "Socratic debate: What makes an AI interface genuinely humane?",
                    ].map((topic) => (
                      <button
                        key={topic}
                        type="button"
                        className={styles.starterChip}
                        disabled={busy}
                        onClick={() => setInput(topic)}
                      >
                        {topic}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div
              className={`${styles.messages} ${
                mode === "autopilot" ? styles.messagesDebate : ""
              }`}
            >
              {messages.map((m) => {
                if (m.kind === "user") {
                  return (
                    <div
                      key={m.id}
                      className={`${styles.bubble} ${styles.bubbleUser}`}
                    >
                      {m.attachmentPreviews && m.attachmentPreviews.length > 0 ? (
                        <AttachmentPreviewList
                          items={m.attachmentPreviews}
                          compact
                        />
                      ) : m.attachmentNames && m.attachmentNames.length > 0 ? (
                        <div className={styles.metrics} style={{ marginBottom: 8 }}>
                          {m.attachmentNames.map((n) => (
                            <span key={n} className={styles.metric}>
                              📎 {n}
                            </span>
                          ))}
                        </div>
                      ) : null}
                      {mode === "autopilot" && (
                        <div className={styles.metrics} style={{ marginBottom: 6 }}>
                          <span className={styles.refereeBadge}>DEBATE TOPIC</span>
                          <span className={styles.metric}>
                            Session A ({shortModel(sourceA.model)}) vs Session B (
                            {shortModel(sourceB.model)})
                          </span>
                        </div>
                      )}
                      {m.content}
                      <TimingStrip
                        timing={{ startIso: m.startIso }}
                        compact
                      />
                      <div className={styles.timingNote}>
                        Prompt started (finish stamps on the reply)
                      </div>
                    </div>
                  );
                }
                if (m.kind === "assistant") {
                  const streaming =
                    busy &&
                    !m.timing?.endIso &&
                    Boolean(m.thinkingActive || !m.content?.trim());
                  return (
                    <div
                      key={m.id}
                      className={`${styles.bubble} ${styles.bubbleSingle}`}
                    >
                      {m.sourceLabel && (
                        <div className={styles.metrics} style={{ marginBottom: 8 }}>
                          <span className={styles.metric}>{m.sourceLabel}</span>
                        </div>
                      )}
                      <ThinkingBlock
                        thinking={m.thinking || ""}
                        active={Boolean(m.thinkingActive)}
                        defaultOpen={Boolean(m.thinkingActive)}
                      />
                      {/* Single mode: one full-width output/copy box or error card */}
                      {m.error ? (
                        <ErrorCard
                          model={shortModel(sourceA.model || runtimeA.defaultModelId)}
                          host={sourceA.baseUrl}
                          error={m.error}
                          code={m.errorCode}
                          durationMs={m.timing?.durationMs}
                          onRetry={m.prompt ? () => void send(m.prompt) : undefined}
                          onRescan={() => void fetchModels("a")}
                          disabled={busy}
                        />
                      ) : (
                        <CopyBox
                          text={m.content || ""}
                          label="Output"
                          large
                          markdown
                          streaming={Boolean(streaming)}
                          placeholder={
                            m.thinkingActive
                              ? "Model is thinking…"
                              : streaming
                                ? "Streaming…"
                                : "No output yet"
                          }
                        />
                      )}
                      <TimingStrip timing={m.timing} />
                    </div>
                  );
                }

                if (m.kind === "autopilot") {
                  return (
                    <div
                      key={m.id}
                      className={`${styles.autopilotTurn} ${
                        m.speaker === "a"
                          ? styles.autopilotTurnA
                          : styles.autopilotTurnB
                      }`}
                    >
                      <div className={styles.autopilotTurnHeader}>
                        <div className={styles.autopilotTurnWho}>
                          <span
                            className={
                              m.speaker === "a" ? styles.badgeA : styles.badgeB
                            }
                          >
                            {m.speaker.toUpperCase()}
                          </span>
                          <strong>
                            Turn {m.turn}
                            {m.totalTurns ? `/${m.totalTurns}` : ""} · Window{" "}
                            {m.speaker.toUpperCase()}
                          </strong>
                          <span className={styles.metric}>
                            {shortModel(m.model)}
                          </span>
                          <span className={styles.metric}>{m.label}</span>
                        </div>
                        <div className={styles.metrics}>
                          {m.tokens?.outTokens != null && (
                            <span className={styles.metric}>
                              {m.tokens.outTokens} tok
                            </span>
                          )}
                          {m.tokens?.tokensPerSec != null &&
                            m.tokens.tokensPerSec > 0 && (
                              <span className={styles.metric}>
                                {formatTokPerSec(m.tokens.tokensPerSec)}
                              </span>
                            )}
                          {m.timing?.ttftMs != null && (
                            <span className={styles.metric}>
                              TTFT {formatMs(m.timing.ttftMs)}
                            </span>
                          )}
                          {m.timing?.durationMs != null && (
                            <span className={styles.metric}>
                              {formatMs(m.timing.durationMs)}
                            </span>
                          )}
                        </div>
                      </div>
                      {m.error ? (
                        <ErrorCard
                          model={shortModel(m.model)}
                          error={m.error}
                          durationMs={m.timing?.durationMs}
                          disabled={busy}
                        />
                      ) : (
                        <>
                          <ThinkingBlock
                            thinking={m.thinking || ""}
                            active={Boolean(m.thinkingActive)}
                            defaultOpen={Boolean(m.thinkingActive)}
                          />
                          <CopyBox
                            text={m.content || ""}
                            label={`Turn ${m.turn} · Session ${m.speaker.toUpperCase()}`}
                            markdown
                            streaming={Boolean(m.loading)}
                            placeholder={
                              m.thinkingActive
                                ? "Thinking…"
                                : m.loading
                                  ? "Streaming…"
                                  : "No output yet"
                            }
                          />
                        </>
                      )}
                      <TimingStrip timing={m.timing} />
                    </div>
                  );
                }

                if (m.kind === "referee") {
                  const completedTurns = messages.filter(
                    (t): t is Extract<UiMessage, { kind: "autopilot" }> =>
                      t.kind === "autopilot" && !t.error && Boolean(t.content.trim())
                  );
                  const turnsA = completedTurns.filter((t) => t.speaker === "a");
                  const turnsB = completedTurns.filter((t) => t.speaker === "b");
                  const durA = turnsA.reduce(
                    (acc, t) => acc + (t.timing?.durationMs ?? 0),
                    0
                  );
                  const durB = turnsB.reduce(
                    (acc, t) => acc + (t.timing?.durationMs ?? 0),
                    0
                  );
                  const tokA = turnsA.reduce(
                    (acc, t) =>
                      acc +
                      (t.tokens?.outTokens ?? 0) +
                      (t.tokens?.thinkingTokens ?? 0),
                    0
                  );
                  const tokB = turnsB.reduce(
                    (acc, t) =>
                      acc +
                      (t.tokens?.outTokens ?? 0) +
                      (t.tokens?.thinkingTokens ?? 0),
                    0
                  );
                  const tpsA = durA > 0 && tokA > 0 ? tokA / (durA / 1000) : null;
                  const tpsB = durB > 0 && tokB > 0 ? tokB / (durB / 1000) : null;
                  const debateSpeed = computeSpeedBasis(
                    {
                      label: shortModel(sourceA.model),
                      durationMs: durA > 0 ? durA : null,
                      tokensPerSec: tpsA,
                    },
                    {
                      label: shortModel(sourceB.model),
                      durationMs: durB > 0 ? durB : null,
                      tokensPerSec: tpsB,
                    }
                  );

                  return (
                    <div key={m.id} className={styles.refereeVerdict}>
                      <div className={styles.autopilotTurnHeader}>
                        <div className={styles.autopilotTurnWho}>
                          <span className={styles.refereeBadge}>REFEREE</span>
                          <strong>AI Referee Verdict</strong>
                          <span className={styles.metric}>
                            {shortModel(m.model)}
                          </span>
                          <span className={styles.metric}>{m.sourceLabel}</span>
                          {m.winner && (
                            <span
                              className={
                                m.winner === "a"
                                  ? styles.badgeA
                                  : m.winner === "b"
                                    ? styles.badgeB
                                    : styles.refereeTieBadge
                              }
                            >
                              {m.winner === "tie"
                                ? "Winner: Tie"
                                : `Winner: Session ${m.winner.toUpperCase()} (${shortModel(
                                    m.winner === "a"
                                      ? sourceA.model
                                      : sourceB.model
                                  )})`}
                            </span>
                          )}
                        </div>
                        <div className={styles.metrics}>
                          {m.timing?.ttftMs != null && (
                            <span className={styles.metric}>
                              TTFT {formatMs(m.timing.ttftMs)}
                            </span>
                          )}
                          {m.timing?.durationMs != null && (
                            <span className={styles.metric}>
                              {formatMs(m.timing.durationMs)}
                            </span>
                          )}
                        </div>
                      </div>
                      {completedTurns.length > 0 && (
                        <div className={styles.abSpeedBasis}>
                          <span className={styles.abSpeedBasisTitle}>
                            SPEED & AGGREGATE RESPONSE-TIME EQUATION
                          </span>
                          <div className={styles.abSpeedBasisItems}>
                            <span>{debateSpeed.equationSummary}</span>
                          </div>
                        </div>
                      )}
                      {m.criteria && (
                        <div className={styles.refereeCriteriaNote}>
                          Focus: {m.criteria}
                        </div>
                      )}
                      {m.error ? (
                        <ErrorCard
                          model={shortModel(m.model)}
                          error={m.error}
                          durationMs={m.timing?.durationMs}
                          disabled={busy}
                        />
                      ) : (
                        <>
                          <ThinkingBlock
                            thinking={m.thinking || ""}
                            active={Boolean(m.thinkingActive)}
                            defaultOpen={Boolean(m.thinkingActive)}
                          />
                          <CopyBox
                            text={m.content || ""}
                            label="AI Referee Verdict"
                            markdown
                            frameless
                            streaming={Boolean(m.loading)}
                            placeholder={
                              m.thinkingActive
                                ? "Referee thinking…"
                                : m.loading
                                  ? "Judging aggregated debate…"
                                  : "No verdict yet"
                            }
                          />
                        </>
                      )}
                      {m.aggregatedMarkdown && (
                        <details className={styles.refereeSourceDetails}>
                          <summary className={styles.refereeSourceSummary}>
                            Aggregated Debate File Sent to Referee
                          </summary>
                          <div className={styles.refereeSourceActions}>
                            <button
                              type="button"
                              className={styles.ghostBtn}
                              onClick={() =>
                                downloadCapturedTranscript(m.aggregatedMarkdown)
                              }
                            >
                              Download Source .md
                            </button>
                          </div>
                          <pre className={styles.refereeSourcePre}>
                            {m.aggregatedMarkdown}
                          </pre>
                        </details>
                      )}
                      <TimingStrip timing={m.timing} />
                    </div>
                  );
                }

                // A/B: two locked grid columns — Side A left, Side B right.
                // Each column has exactly one output CopyBox (never both under B).
                const sides = [
                  { side: "a" as const, pane: m.a },
                  { side: "b" as const, pane: m.b },
                ];
                const speedBasis = computeSpeedBasis(
                  {
                    label: shortModel(m.a.model),
                    durationMs: m.a.timing?.durationMs ?? m.a.latencyMs,
                    ttftMs: m.a.timing?.ttftMs ?? m.a.ttftMs,
                    answerTtftMs: m.a.timing?.answerTtftMs,
                    tokensPerSec: m.a.tokens?.tokensPerSec,
                  },
                  {
                    label: shortModel(m.b.model),
                    durationMs: m.b.timing?.durationMs ?? m.b.latencyMs,
                    ttftMs: m.b.timing?.ttftMs ?? m.b.ttftMs,
                    answerTtftMs: m.b.timing?.answerTtftMs,
                    tokensPerSec: m.b.tokens?.tokensPerSec,
                  }
                );

                return (
                  <div key={m.id} className={styles.abBlock}>
                    <div className={styles.abGrid}>
                      {sides.map(({ side, pane }) => {
                        const sideTotals =
                          side === "a" ? sessionSideTotals.a : sessionSideTotals.b;
                        return (
                          <section
                            key={`${m.id}-${side}`}
                            className={`${styles.abPane} ${
                              side === "a" ? styles.abPaneA : styles.abPaneB
                            }`}
                            aria-label={`Side ${side.toUpperCase()} output`}
                          >
                            <div className={styles.abHeader}>
                              <div>
                                <strong>
                                  Side {side.toUpperCase()} ·{" "}
                                  {shortModel(
                                    pane.model ||
                                      (side === "a"
                                        ? sourceA.model || runtimeA.defaultModelId
                                        : sourceB.model || runtimeB.defaultModelId)
                                  )}
                                </strong>
                                <div className={styles.metrics}>
                                  <span className={styles.metric}>{pane.label}</span>
                                </div>
                              </div>
                              <div className={styles.metrics}>
                                <span className={styles.metric}>
                                  TTFT {formatMs(pane.ttftMs)}
                                </span>
                                <span className={styles.metric}>
                                  {formatMs(pane.latencyMs)}
                                </span>
                              </div>
                            </div>

                            <div className={styles.abBody}>
                              {pane.error ? (
                                <div className={styles.abBodyError}>{pane.error}</div>
                              ) : (
                                <ThinkingBlock
                                  thinking={pane.thinking || ""}
                                  active={Boolean(pane.thinkingActive)}
                                  defaultOpen={Boolean(pane.thinkingActive)}
                                />
                              )}
                              <TimingStrip timing={pane.timing} />
                              {pane.tokens && (
                                <div className={styles.abTokenStrip}>
                                  <span>
                                    Out:{" "}
                                    <strong>
                                      {formatTokenCount(pane.tokens.outTokens)}
                                    </strong>{" "}
                                    tok
                                  </span>
                                  {(pane.tokens.thinkingTokens ?? 0) > 0 && (
                                    <span>
                                      Think:{" "}
                                      <strong>
                                        {formatTokenCount(pane.tokens.thinkingTokens)}
                                      </strong>
                                    </span>
                                  )}
                                  <span>
                                    Turn Total:{" "}
                                    <strong>
                                      {formatTokenCount(pane.tokens.totalTokens)}
                                    </strong>
                                  </span>
                                  {(pane.tokens.tokensPerSec ?? 0) > 0 && (
                                    <span>
                                      <strong>
                                        {formatTokPerSec(pane.tokens.tokensPerSec)}
                                      </strong>
                                    </span>
                                  )}
                                  <span className={styles.abTokenSession}>
                                    Side {side.toUpperCase()} Session:{" "}
                                    {sideTotals.total.toLocaleString()} total ·{" "}
                                    {sideTotals.out.toLocaleString()} out
                                  </span>
                                </div>
                              )}
                            </div>

                            <div className={styles.abOutput}>
                              {pane.error ? (
                                <ErrorCard
                                  model={shortModel(
                                    pane.model ||
                                      (side === "a"
                                        ? sourceA.model || runtimeA.defaultModelId
                                        : sourceB.model || runtimeB.defaultModelId)
                                  )}
                                  host={side === "a" ? sourceA.baseUrl : sourceB.baseUrl}
                                  error={pane.error}
                                  code={pane.errorCode}
                                  durationMs={pane.latencyMs}
                                  onRetry={m.prompt ? () => void send(m.prompt) : undefined}
                                  onRescan={() => void fetchModels(side)}
                                  disabled={busy}
                                />
                              ) : (
                                <CopyBox
                                  text={pane.text || ""}
                                  label={`Side ${side.toUpperCase()} (${shortModel(
                                    pane.model ||
                                      (side === "a"
                                        ? sourceA.model || runtimeA.defaultModelId
                                        : sourceB.model || runtimeB.defaultModelId)
                                  )}) · output`}
                                  markdown
                                  streaming={Boolean(pane.loading)}
                                  placeholder={
                                    pane.thinkingActive
                                      ? "Thinking…"
                                      : pane.loading
                                        ? "Streaming…"
                                        : "No output yet"
                                  }
                                />
                              )}
                            </div>

                            <div className={styles.abFooter}>
                              <span className={styles.abVoteLabel}>Your Vote:</span>
                              <button
                                type="button"
                                className={`${styles.pickBtn} ${
                                  m.winner === side
                                    ? side === "a"
                                      ? styles.activeA
                                      : styles.activeB
                                    : ""
                                }`}
                                disabled={pane.loading || !!pane.error}
                                onClick={() => setWinner(m.id, side)}
                              >
                                Winner {side.toUpperCase()} ({shortModel(pane.model)})
                              </button>
                              {side === "b" && (
                                <button
                                  type="button"
                                  className={`${styles.pickBtn} ${
                                    m.winner === "tie" ? styles.activeA : ""
                                  }`}
                                  disabled={m.a.loading || m.b.loading}
                                  onClick={() => setWinner(m.id, "tie")}
                                >
                                  Tie
                                </button>
                              )}
                            </div>
                          </section>
                        );
                      })}
                    </div>

                    <div className={styles.abAssessmentBar}>
                      <div className={styles.abSpeedBasis}>
                        <span className={styles.abSpeedBasisTitle}>
                          SPEED & TELEMETRY EQUATION
                        </span>
                        <div className={styles.abSpeedBasisItems}>
                          <span>
                            <strong>{speedBasis.equationSummary}</strong>
                          </span>
                          {speedBasis.durationSummary && (
                            <span>
                              <strong>Total Time:</strong> {speedBasis.durationSummary}
                            </span>
                          )}
                          {speedBasis.throughputSummary && (
                            <span>
                              <strong>Token Speed:</strong>{" "}
                              {speedBasis.throughputSummary}
                            </span>
                          )}
                          {speedBasis.answerTtftSummary && (
                            <span>
                              <strong>Answer TTFT:</strong>{" "}
                              {speedBasis.answerTtftSummary}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className={styles.abReportActions}>
                        <button
                          type="button"
                          className={styles.refereeBtn}
                          disabled={
                            busy ||
                            refereeRunning ||
                            m.a.loading ||
                            m.b.loading
                          }
                          onClick={() => void runAbReferee(m.id)}
                          title="Have the AI Referee judge Side A vs Side B"
                        >
                          {refereeRunning && m.abVerdict?.loading
                            ? "Judging…"
                            : (
                                <>
                                  <Icon name="scale" size={14} />
                                  <span>Judge A/B</span>
                                </>
                              )}
                        </button>
                        <button
                          type="button"
                          className={styles.ghostBtn}
                          disabled={m.a.loading || m.b.loading}
                          onClick={() => {
                            const stamp = new Date()
                              .toISOString()
                              .replace(/[:.]/g, "-")
                              .slice(0, 19);
                            downloadChatMarkdown(
                              `mattchat-ab-report-${stamp}.md`,
                              buildAbReport(m)
                            );
                            setStatus(
                              "Consolidated Two-Stack A/B Report downloaded (.md)."
                            );
                          }}
                          title="Download consolidated Two-Stack A/B Report (.md)"
                        >
                          <Icon name="file" size={14} />
                          <span>Report .md</span>
                        </button>
                      </div>
                    </div>

                    {m.abVerdict && (
                      <div className={styles.refereeVerdict}>
                        <div className={styles.autopilotTurnHeader}>
                          <div className={styles.autopilotTurnWho}>
                            <span className={styles.refereeBadge}>REFEREE</span>
                            <strong>AI Referee Assessment</strong>
                            <span className={styles.metric}>
                              {shortModel(m.abVerdict.model)}
                            </span>
                            <span className={styles.metric}>
                              {m.abVerdict.sourceLabel}
                            </span>
                            {m.abVerdict.winner && (
                              <span
                                className={
                                  m.abVerdict.winner === "a"
                                    ? styles.badgeA
                                    : m.abVerdict.winner === "b"
                                      ? styles.badgeB
                                      : styles.refereeTieBadge
                                }
                              >
                                {m.abVerdict.winner === "tie"
                                  ? "Quality: Tie"
                                  : `Winner: Side ${m.abVerdict.winner.toUpperCase()} (${shortModel(
                                      m.abVerdict.winner === "a"
                                        ? m.a.model
                                        : m.b.model
                                    )})`}
                              </span>
                            )}
                          </div>
                          <div className={styles.metrics}>
                            {m.abVerdict.timing?.ttftMs != null && (
                              <span className={styles.metric}>
                                TTFT {formatMs(m.abVerdict.timing.ttftMs)}
                              </span>
                            )}
                            {m.abVerdict.timing?.durationMs != null && (
                              <span className={styles.metric}>
                                {formatMs(m.abVerdict.timing.durationMs)}
                              </span>
                            )}
                          </div>
                        </div>
                        {m.abVerdict.criteria && (
                          <div className={styles.refereeCriteriaNote}>
                            Focus: {m.abVerdict.criteria}
                          </div>
                        )}
                        {m.abVerdict.error ? (
                          <ErrorCard
                            model={shortModel(m.abVerdict.model)}
                            error={m.abVerdict.error}
                            durationMs={m.abVerdict.timing?.durationMs}
                            disabled={busy}
                          />
                        ) : (
                          <>
                            <ThinkingBlock
                              thinking={m.abVerdict.thinking || ""}
                              active={Boolean(m.abVerdict.thinkingActive)}
                              defaultOpen={Boolean(m.abVerdict.thinkingActive)}
                            />
                            <CopyBox
                              text={m.abVerdict.content || ""}
                              label="AI Referee Assessment"
                              markdown
                              frameless
                              streaming={Boolean(m.abVerdict.loading)}
                              placeholder={
                                m.abVerdict.thinkingActive
                                  ? "Referee thinking…"
                                  : m.abVerdict.loading
                                    ? "Judging A/B comparison…"
                                    : "No assessment yet"
                              }
                            />
                          </>
                        )}
                        <TimingStrip timing={m.abVerdict.timing} />
                      </div>
                    )}

                    <TimingCompare
                      a={m.a.timing}
                      b={m.b.timing}
                      aLabel={m.a.label}
                      bLabel={m.b.label}
                    />
                  </div>
                );
              })}
              <div ref={bottomRef} />
            </div>
          )}
        </div>

        <div className={styles.composer}>
          {attachments.length > 0 && (
            <div className={styles.attachList}>
              <AttachmentPreviewList
                items={attachments.map(preparedToPreview)}
                onRemove={removeAttachment}
              />
            </div>
          )}
          <div className={styles.composerInner}>
            <div className={styles.composerMain}>
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  !sourceA.model && !isLmStudio(sourceA.provider)
                    ? "Select a connected model first…"
                    : "Ask about text, or attach PDF / DOCX / images…"
                }
                onKeyDown={(e) => {
                  if (e.key === "Escape" && (busy || autopilotRunning)) {
                    e.preventDefault();
                    stopCurrentRun();
                    return;
                  }
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send();
                  }
                }}
                onPaste={(e) => {
                  const files = e.clipboardData?.files;
                  if (files && files.length) {
                    e.preventDefault();
                    void prepareFiles(files);
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (e.dataTransfer?.files?.length) {
                    void prepareFiles(e.dataTransfer.files);
                  }
                }}
                onDragOver={(e) => e.preventDefault()}
                disabled={attaching}
                readOnly={busy || autopilotRunning}
              />
              <div className={styles.composerTools}>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".pdf,.docx,.txt,.md,.csv,.json,.xml,.html,.log,.png,.jpg,.jpeg,.gif,.webp,.mp3,.wav,.m4a,.ogg,.flac,.mp4,.webm,.mov,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/*,image/*,audio/*,video/*"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      void prepareFiles(e.target.files);
                      e.target.value = "";
                    }
                  }}
                />
                <button
                  type="button"
                  className={styles.ghostBtn}
                  disabled={busy || attaching}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {attaching ? "Reading…" : "Attach files"}
                </button>
                <button
                  type="button"
                  className={styles.attachHelpBtn}
                  onClick={() => setAttachHelpOpen(true)}
                  title="Attachment guide & Vision Model info"
                  aria-label="Attachment guide and Vision Model info"
                >
                  <Icon name="help" size={14} />
                </button>
                <span className={styles.attachHint}>
                  PDF · DOCX · text · image · audio · video
                </span>
              </div>
            </div>
            <span className={styles.srOnly} aria-live="polite">
              {busy || autopilotRunning ? "Running…" : ""}
            </span>
            {busy || autopilotRunning ? (
              <button
                type="button"
                className={`${styles.sendBtn} ${styles.sendBtnStop}`}
                onClick={stopCurrentRun}
                title="Stop generation (Esc)"
              >
                Stop
              </button>
            ) : (
              <button
                type="button"
                className={styles.sendBtn}
                onClick={() => void send()}
                disabled={!canSend}
              >
                {mode === "ab"
                  ? "Compare"
                  : mode === "autopilot"
                    ? "Start Debate"
                    : mode === "bench"
                      ? `Run ${benchSlots.length} Models`
                      : "Send"}
              </button>
            )}
          </div>
        </div>
      </main>

      {sharedModals}
    </div>
  );
}
