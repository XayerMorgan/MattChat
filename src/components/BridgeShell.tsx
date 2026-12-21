"use client";

import { useMemo, useRef, useState, type ReactNode } from "react";
import { CopyBox } from "@/components/CopyBox";
import { ErrorCard } from "@/components/ErrorCard";
import { Icon } from "@/components/Icon";
import { ThinkingBlock } from "@/components/ThinkingBlock";
import { TimingCompare, TimingStrip } from "@/components/TimingStrip";
import { appVersionLabel } from "@/lib/appMeta";
import {
  AttachmentPreviewList,
  type AttachmentPreviewItem,
} from "@/components/AttachmentPreview";
import {
  PROVIDER_META,
  displayModelName,
  isLoadedModelId,
  isLmStudio,
  type ProviderId,
  type SourceConfig,
} from "@/lib/providers";
import { PERSONALITIES, randomPersonality } from "@/lib/personalities";
import {
  DEBATE_CONVICTION_OPTIONS,
  type DebateConviction,
} from "@/lib/debate";
import { formatTokenCount } from "@/lib/tokens";
import type { TimingStamp } from "@/lib/time";
import type { QueryMetric } from "@/lib/sessionMetrics";
import styles from "./BridgeShell.module.css";

type Mode = "single" | "ab" | "autopilot" | "bench";
type ConnState = "idle" | "loading" | "ok" | "error";

export type BridgeRuntime = {
  models: string[];
  modelDetails: Array<{ id: string; loaded?: boolean; displayName?: string }>;
  defaultModelId: string;
  conn: ConnState;
  message: string;
  hasLoadState?: boolean;
};

export type BridgePane = {
  text: string;
  thinking?: string;
  thinkingActive?: boolean;
  label: string;
  model: string;
  latencyMs?: number;
  ttftMs?: number | null;
  error?: string;
  errorCode?: number;
  loading: boolean;
  tokens?: { outTokens: number; tokensPerSec: number };
  timing?: TimingStamp;
};

export type BridgeMessage =
  | {
      id: string;
      kind: "user";
      content: string;
      attachmentPreviews?: AttachmentPreviewItem[];
      attachmentNames?: string[];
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
      streaming?: boolean;
    }
  | {
      id: string;
      kind: "ab";
      prompt: string;
      a: BridgePane;
      b: BridgePane;
      winner?: "a" | "b" | "tie";
      abVerdict?: {
        model: string;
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
      tokens?: { outTokens: number; tokensPerSec: number };
      timing?: TimingStamp;
    }
  | {
      id: string;
      kind: "referee";
      model: string;
      content: string;
      thinking?: string;
      thinkingActive?: boolean;
      error?: string;
      loading: boolean;
      timing?: TimingStamp;
    };

type Props = {
  clientName: string;
  onClientNameChange: (name: string) => void;
  chatName: string;
  onChatNameChange: (name: string) => void;
  mode: Mode;
  setMode: (m: Mode) => void;
  sourceA: SourceConfig;
  setSourceA: (fn: (prev: SourceConfig) => SourceConfig) => void;
  sourceB: SourceConfig;
  setSourceB: (fn: (prev: SourceConfig) => SourceConfig) => void;
  runtimeA: BridgeRuntime;
  runtimeB: BridgeRuntime;
  messages: BridgeMessage[];
  sessionMetrics: QueryMetric[];
  sessionTokenTotals: { total: number; completion: number; queries: number };
  fastMode: boolean;
  setFastMode: (v: boolean) => void;
  personalityA: string;
  setPersonalityA: (v: string) => void;
  personalityB: string;
  setPersonalityB: (v: string) => void;
  customPersonalityA: string;
  setCustomPersonalityA: (v: string) => void;
  customPersonalityB: string;
  setCustomPersonalityB: (v: string) => void;
  debateStanceA: string;
  setDebateStanceA: (v: string) => void;
  debateStanceB: string;
  setDebateStanceB: (v: string) => void;
  debateConviction: DebateConviction;
  setDebateConviction: (v: DebateConviction) => void;
  autopilotRounds: number;
  setAutopilotRounds: (v: number) => void;
  refereeRunning: boolean;
  onJudgeDebate: () => void;
  onPublishDebateArticle: (format: "html" | "md") => void;
  systemPrompt: string;
  setSystemPrompt: (v: string) => void;
  input: string;
  setInput: (v: string) => void;
  attachments: AttachmentPreviewItem[];
  onRemoveAttachment: (id: string) => void;
  onAttachClick: () => void;
  onSend: (overridePrompt?: string) => void;
  onStop: () => void;
  busy: boolean;
  autopilotRunning: boolean;
  canSend: boolean;
  onScan: (which: "a" | "b") => void;
  onOpenKeys: () => void;
  onOpenExport: () => void;
  onOpenClear: () => void;
  onOpenHelp: () => void;
  onVoteAb: (msgId: string, winner: "a" | "b" | "tie") => void;
  onJudgeAb: (msgId: string) => void;
  onReportAb: (msgId: string) => void;
  onSwitchClassic: () => void;
  lmStudioDefaultBaseUrl: string;
  benchContent?: ReactNode;
  benchCount?: number;
};

function fmtMs(ms?: number | null): string {
  if (ms == null || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function Sparkline({ values }: { values: number[] }) {
  const slice = values.slice(-5);
  const padded = Array.from({ length: 5 - slice.length }, () => 0).concat(slice);
  const max = Math.max(...padded, 1);
  return (
    <span className={styles.sparkline} aria-hidden="true">
      {padded.map((v, idx) => {
        const h = Math.max(3, Math.round((v / max) * 16));
        return (
          <span
            key={idx}
            className={`${styles.sparkBar} ${
              idx === padded.length - 1 ? styles.sparkBarLast : ""
            }`}
            style={{ height: `${h}px` }}
          />
        );
      })}
    </span>
  );
}

export function BridgeShell(props: Props) {
  const {
    clientName,
    onClientNameChange,
    chatName,
    onChatNameChange,
    mode,
    setMode,
    sourceA,
    setSourceA,
    sourceB,
    setSourceB,
    runtimeA,
    runtimeB,
    messages,
    sessionMetrics,
    sessionTokenTotals,
    fastMode,
    setFastMode,
    personalityA,
    setPersonalityA,
    personalityB,
    setPersonalityB,
    customPersonalityA,
    setCustomPersonalityA,
    customPersonalityB,
    setCustomPersonalityB,
    debateStanceA,
    setDebateStanceA,
    debateStanceB,
    setDebateStanceB,
    debateConviction,
    setDebateConviction,
    autopilotRounds,
    setAutopilotRounds,
    refereeRunning,
    onJudgeDebate,
    onPublishDebateArticle,
    systemPrompt,
    setSystemPrompt,
    input,
    setInput,
    attachments,
    onRemoveAttachment,
    onAttachClick,
    onSend,
    onStop,
    busy,
    autopilotRunning,
    canSend,
    onScan,
    onOpenKeys,
    onOpenExport,
    onOpenClear,
    onOpenHelp,
    onVoteAb,
    onJudgeAb,
    onReportAb,
    onSwitchClassic,
    lmStudioDefaultBaseUrl,
    benchContent,
    benchCount,
  } = props;

  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [inspTarget, setInspTarget] = useState<"a" | "b">("a");
  const inspRef = useRef<HTMLElement>(null);

  const activeSource = inspTarget === "a" ? sourceA : sourceB;
  const setActiveSource = inspTarget === "a" ? setSourceA : setSourceB;
  const activeRuntime = inspTarget === "a" ? runtimeA : runtimeB;

  const lastAnsweredModel = useMemo(() => {
    let a = "";
    let b = "";
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const msg = messages[i];
      if (!a && msg.kind === "ab" && msg.a.model) a = msg.a.model;
      if (!b && msg.kind === "ab" && msg.b.model) b = msg.b.model;
      if (!a && msg.kind === "autopilot" && msg.speaker === "a" && msg.model) a = msg.model;
      if (!b && msg.kind === "autopilot" && msg.speaker === "b" && msg.model) b = msg.model;
      if (a && b) break;
    }
    return { a, b };
  }, [messages]);

  const effectiveRuntimeB =
    runtimeB.models.length === 0 && sourceB.provider === sourceA.provider
      ? runtimeA
      : runtimeB;

  const modelNameA = displayModelName(
    sourceA.model ||
      runtimeA.defaultModelId ||
      runtimeA.modelDetails.find((m) => m.loaded)?.id ||
      runtimeA.models[0] ||
      lastAnsweredModel.a ||
      "no model"
  );
  const modelNameB = displayModelName(
    sourceB.model ||
      effectiveRuntimeB.defaultModelId ||
      effectiveRuntimeB.modelDetails.find((m) => m.loaded)?.id ||
      effectiveRuntimeB.models[0] ||
      lastAnsweredModel.b ||
      "no model"
  );

  const cluster = useMemo(() => {
    const recent = sessionMetrics.slice(-5);
    const last = recent[recent.length - 1];
    const ttftSeries = recent.map((m) => m.ttftMs ?? 0);
    const durSeries = recent.map((m) => m.latencyMs ?? 0);
    const tokSeries = recent.map((m) => m.completionTokens ?? 0);
    const speedSeries = recent.map((m) =>
      m.latencyMs && m.completionTokens
        ? Math.round((m.completionTokens / m.latencyMs) * 1000)
        : 0
    );
    const lastSpeed = speedSeries[speedSeries.length - 1] || 0;
    return {
      ttft: fmtMs(last?.ttftMs),
      speed: lastSpeed > 0 ? `${lastSpeed}` : "—",
      total: fmtMs(last?.latencyMs),
      tokens:
        sessionTokenTotals.total > 0
          ? formatTokenCount(sessionTokenTotals.total)
          : "0",
      ttftSeries,
      speedSeries,
      durSeries,
      tokSeries,
    };
  }, [sessionMetrics, sessionTokenTotals.total]);

  const modeTitle =
    chatName.trim() ||
    (mode === "single"
      ? "Chat"
      : mode === "ab"
        ? "Compare A·B"
        : mode === "bench"
          ? "Multi-Model Serial"
          : "Debate");

  const inspectorContent = (
    <>
      <div className={styles.inspSection}>
        <div className={styles.inspHead}>
          <span>
            {mode === "single" ? "Source" : `Source ${inspTarget.toUpperCase()}`}
          </span>
          {mode !== "single" && (
            <div className={styles.dockSeg}>
              <button
                type="button"
                className={`${styles.dockSegBtn} ${
                  inspTarget === "a" ? styles.dockSegActive : ""
                }`}
                onClick={() => setInspTarget("a")}
              >
                A
              </button>
              <button
                type="button"
                className={`${styles.dockSegBtn} ${
                  inspTarget === "b" ? styles.dockSegActive : ""
                }`}
                onClick={() => setInspTarget("b")}
              >
                B
              </button>
            </div>
          )}
        </div>
        <select
          aria-label="Provider"
          className={styles.inspSelect}
          value={activeSource.provider}
          onChange={(e) => {
            const p = e.target.value as ProviderId;
            const target = inspTarget;
            setActiveSource((prev) => ({
              ...prev,
              provider: p,
              baseUrl:
                p === "lmstudio"
                  ? prev.baseUrl || lmStudioDefaultBaseUrl
                  : "",
              model: p === "lmstudio" ? "" : PROVIDER_META[p].defaultModel,
            }));
            window.setTimeout(() => onScan(target), 50);
          }}
        >
          {(Object.keys(PROVIDER_META) as ProviderId[]).map((pid) => (
            <option key={pid} value={pid}>
              {PROVIDER_META[pid].name}
            </option>
          ))}
        </select>
        {isLmStudio(activeSource.provider) && (
          <input
            type="url"
            aria-label="LM Studio Base URL"
            className={styles.inspInput}
            value={activeSource.baseUrl}
            placeholder={lmStudioDefaultBaseUrl}
            onChange={(e) => {
              const val = e.target.value;
              setActiveSource((prev) => ({ ...prev, baseUrl: val }));
            }}
          />
        )}
        <div className={styles.modelList}>
          {activeRuntime.modelDetails.length > 0 ? (
            activeRuntime.modelDetails.map((m) => {
              const loaded =
                activeRuntime.hasLoadState &&
                isLoadedModelId(
                  m.id,
                  activeRuntime.modelDetails
                    .filter((x) => x.loaded)
                    .map((x) => x.id)
                );
              const selected = activeSource.model === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  className={`${styles.modelItem} ${
                    selected ? styles.modelItemActive : ""
                  }`}
                  onClick={() =>
                    setActiveSource((prev) => ({ ...prev, model: m.id }))
                  }
                >
                  <span>{displayModelName(m.id)}</span>
                  <span className={loaded ? styles.tagLoaded : styles.tagDisk}>
                    {loaded ? "LOADED" : "ON DISK"}
                  </span>
                </button>
              );
            })
          ) : (
            <div className={styles.dockHint}>
              {activeRuntime.message || "Click Scan to list models."}
            </div>
          )}
        </div>
        <div className={styles.inspBtns}>
          <button
            type="button"
            className={styles.inspBtn}
            onClick={() => {
              if (mode === "ab" || mode === "autopilot") {
                onScan("a");
                onScan("b");
              } else {
                onScan(inspTarget);
              }
            }}
            disabled={activeRuntime.conn === "loading"}
          >
            <Icon name="scan" size={14} />
            <span>
              {activeRuntime.conn === "loading"
                ? "Scanning…"
                : mode === "ab" || mode === "autopilot"
                  ? "Scan A & B"
                  : "Scan"}
            </span>
          </button>
          <button
            type="button"
            className={styles.inspBtn}
            onClick={onOpenKeys}
          >
            <Icon name="gear" size={14} />
            <span>Keys &amp; hosts</span>
          </button>
        </div>
      </div>

      <div className={styles.inspSection}>
        <div className={styles.inspHead}>Response</div>
        <div className={styles.dockSeg}>
          <button
            type="button"
            className={`${styles.dockSegBtn} ${
              fastMode ? styles.dockSegActive : ""
            }`}
            aria-pressed={fastMode}
            onClick={() => setFastMode(true)}
          >
            <Icon name="zap" size={12} />
            <span>Fast</span>
          </button>
          <button
            type="button"
            className={`${styles.dockSegBtn} ${
              !fastMode ? styles.dockSegActive : ""
            }`}
            aria-pressed={!fastMode}
            onClick={() => setFastMode(false)}
          >
            <Icon name="brain" size={12} />
            <span>Thinking</span>
          </button>
        </div>
      </div>

      <div className={styles.inspSection}>
        <div className={styles.inspHead}>Names</div>
        <input
          type="text"
          aria-label="Client name"
          className={styles.inspInput}
          value={clientName}
          placeholder="Client name (e.g. MattChat)"
          maxLength={48}
          onChange={(e) => onClientNameChange(e.target.value)}
        />
        <input
          type="text"
          aria-label="Chat name"
          className={styles.inspInput}
          value={chatName}
          placeholder="Chat name (optional)"
          maxLength={64}
          onChange={(e) => onChatNameChange(e.target.value)}
        />
      </div>

      <div className={styles.inspSection}>
        <div className={styles.inspHead}>
          <span>
            {mode === "single"
              ? "Persona"
              : `Persona ${inspTarget.toUpperCase()}`}
          </span>
          <button
            type="button"
            className={styles.debateIconBtn}
            title="Roll a random personality"
            onClick={() => {
              const p = randomPersonality();
              if (mode !== "single" && inspTarget === "b") {
                setPersonalityB(p.id);
              } else {
                setPersonalityA(p.id);
              }
            }}
          >
            <Icon name="sparkles" size={12} />
            <span>Randomize</span>
          </button>
        </div>
        <select
          aria-label="Persona"
          className={styles.inspSelect}
          value={
            mode !== "single" && inspTarget === "b"
              ? personalityB
              : personalityA
          }
          onChange={(e) => {
            if (mode !== "single" && inspTarget === "b") {
              setPersonalityB(e.target.value);
            } else {
              setPersonalityA(e.target.value);
            }
          }}
        >
          {PERSONALITIES.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {(mode !== "single" && inspTarget === "b"
          ? personalityB
          : personalityA) === "custom" && (
          <textarea
            aria-label="Custom persona instructions"
            className={styles.inspTextarea}
            placeholder="Describe how the model should act (tone, style, constraints)…"
            value={
              mode !== "single" && inspTarget === "b"
                ? customPersonalityB
                : customPersonalityA
            }
            onChange={(e) => {
              if (mode !== "single" && inspTarget === "b") {
                setCustomPersonalityB(e.target.value);
              } else {
                setCustomPersonalityA(e.target.value);
              }
            }}
          />
        )}
      </div>

      <div className={styles.inspSection}>
        <div className={styles.inspHead}>System prompt</div>
        <textarea
          aria-label="System prompt"
          className={styles.inspTextarea}
          value={systemPrompt}
          onChange={(e) => setSystemPrompt(e.target.value)}
        />
      </div>

      <div className={styles.inspFooter}>
        <div className={styles.inspTotals}>
          <span>{sessionTokenTotals.queries} queries</span>
          <span>{formatTokenCount(sessionTokenTotals.total)} tok</span>
        </div>
        <div className={styles.inspBtns}>
          <button
            type="button"
            className={styles.inspBtn}
            onClick={onOpenExport}
            disabled={!sessionMetrics.length && !messages.length}
          >
            <Icon name="download" size={14} />
            <span>Export</span>
          </button>
          <button
            type="button"
            className={styles.inspBtn}
            onClick={onOpenClear}
          >
            <Icon name="trash" size={14} />
            <span>Clear</span>
          </button>
        </div>
        <button
          type="button"
          className={styles.classicSwitchBtn}
          onClick={onSwitchClassic}
        >
          Switch to Classic layout
        </button>
      </div>
    </>
  );

  return (
    <div className={styles.shell}>
      {/* Left LCARS Rail */}
      <aside className={styles.rail} aria-label="Bridge navigation">
        <div className={styles.elbow}>
          <span className={styles.elbowWordmark}>
            {(clientName || "MattChat").toUpperCase()}
          </span>
          <span className={styles.elbowSub}>{appVersionLabel()} · LCARS</span>
        </div>

        <nav className={styles.stations} aria-label="Bridge stations">
          <button
            type="button"
            className={`${styles.stationBtn} ${styles.stationAmber} ${
              mode === "single" ? styles.stationActive : ""
            }`}
            aria-pressed={mode === "single"}
            disabled={autopilotRunning}
            onClick={() => setMode("single")}
            title="Single chat (Alt+1)"
          >
            <span className={styles.stationLabelWrap}>
              <span className={styles.stationNum}>01</span>
              <span>CHAT</span>
            </span>
            {mode === "single" && <span className={styles.stationDot} />}
          </button>

          <button
            type="button"
            className={`${styles.stationBtn} ${styles.stationPeach} ${
              mode === "ab" ? styles.stationActive : ""
            }`}
            aria-pressed={mode === "ab"}
            disabled={autopilotRunning}
            onClick={() => setMode("ab")}
            title="Compare Source A vs Source B in parallel (Alt+2)"
          >
            <span className={styles.stationLabelWrap}>
              <span className={styles.stationNum}>02</span>
              <span>COMPARE A·B</span>
            </span>
            {mode === "ab" && <span className={styles.stationDot} />}
          </button>

          <button
            type="button"
            className={`${styles.stationBtn} ${styles.stationLilac} ${
              mode === "autopilot" ? styles.stationActive : ""
            }`}
            aria-pressed={mode === "autopilot"}
            disabled={autopilotRunning}
            onClick={() => setMode("autopilot")}
            title="Autopilot Debate A vs B (Alt+3)"
          >
            <span className={styles.stationLabelWrap}>
              <span className={styles.stationNum}>03</span>
              <span>DEBATE</span>
            </span>
            {mode === "autopilot" && <span className={styles.stationDot} />}
          </button>

          <button
            type="button"
            className={`${styles.stationBtn} ${styles.stationSky} ${
              mode === "bench" ? styles.stationActive : ""
            }`}
            aria-pressed={mode === "bench"}
            disabled={autopilotRunning}
            onClick={() => setMode("bench")}
            title="Ask one question to 4–5 models in serial with AI Quality Judge (Alt+4)"
          >
            <span className={styles.stationLabelWrap}>
              <span className={styles.stationNum}>04</span>
              <span>MULTI-MODEL</span>
            </span>
            {mode === "bench" && <span className={styles.stationDot} />}
          </button>

          <button
            type="button"
            className={`${styles.stationBtn} ${styles.stationSky}`}
            onClick={onOpenKeys}
            title="Configure LM Studio host, API keys, and model sources"
          >
            <span className={styles.stationLabelWrap}>
              <span className={styles.stationNum}>05</span>
              <span>SOURCES</span>
            </span>
          </button>

          <button
            type="button"
            className={`${styles.stationBtn} ${styles.stationLilac}`}
            disabled={!sessionMetrics.length && !messages.length}
            title={
              !sessionMetrics.length && !messages.length
                ? "Nothing to export yet — send a chat first"
                : `Export session (${sessionMetrics.length} metrics, ${messages.length} messages)`
            }
            onClick={onOpenExport}
          >
            <span className={styles.stationLabelWrap}>
              <span className={styles.stationNum}>06</span>
              <span>EXPORT</span>
            </span>
          </button>

          <button
            type="button"
            className={`${styles.stationBtn} ${styles.stationPeach}`}
            onClick={onOpenHelp}
          >
            <span className={styles.stationLabelWrap}>
              <span className={styles.stationNum}>07</span>
              <span>HELP</span>
            </span>
          </button>
        </nav>

        <div className={styles.railSpacer} />

        <div className={styles.railFooter}>
          <div className={styles.charlieRow}>
            <img
              src="/professor-charlie.png"
              alt="Professor Charlie"
              width={40}
              height={40}
              className={styles.charlieImg}
            />
            <div className={styles.charlieMeta}>
              <span className={styles.charlieTitle}>Professor Charlie</span>
              <span className={styles.charlieStatus}>
                <span
                  className={`${styles.statusDot} ${
                    runtimeA.conn === "ok" ? styles.statusDotOk : ""
                  }`}
                />
                <span>{runtimeA.conn === "ok" ? "Ready" : "Offline"}</span>
              </span>
            </div>
          </div>
          <div className={styles.dockSeg} role="group" aria-label="Interface style">
            <button
              type="button"
              className={`${styles.dockSegBtn} ${styles.dockSegActive}`}
              aria-pressed="true"
              style={{ flex: 1, justifyContent: "center" }}
            >
              LCARS
            </button>
            <button
              type="button"
              className={styles.dockSegBtn}
              style={{ flex: 1, justifyContent: "center" }}
              onClick={onSwitchClassic}
            >
              Classic
            </button>
          </div>
        </div>
      </aside>

      {/* Main Center */}
      <main className={styles.main}>
        {/* Narrow (<760px) Header */}
        <div className={styles.mobileBar}>
          <div className={styles.mobileTop}>
            <div className={styles.mobileBrand}>
              {(clientName || "MattChat").toUpperCase()}
            </div>
            <div className={styles.mobileIconRow}>
              <button
                type="button"
                className={styles.mobileIconBtn}
                aria-label="Open inspector settings"
                onClick={() => setMobileSheetOpen(true)}
              >
                <Icon name="gear" size={18} />
              </button>
              <button
                type="button"
                className={styles.mobileIconBtn}
                aria-label="Export session"
                onClick={onOpenExport}
              >
                <Icon name="download" size={18} />
              </button>
            </div>
          </div>
          <div className={styles.mobileTabs}>
            <button
              type="button"
              className={`${styles.mobileTab} ${styles.stationAmber}`}
              onClick={() => setMode("single")}
            >
              CHAT
            </button>
            <button
              type="button"
              className={`${styles.mobileTab} ${styles.stationPeach}`}
              onClick={() => setMode("ab")}
            >
              A·B
            </button>
            <button
              type="button"
              className={`${styles.mobileTab} ${styles.stationLilac}`}
              onClick={() => setMode("autopilot")}
            >
              DEBATE
            </button>
            <button
              type="button"
              className={`${styles.mobileTab} ${styles.stationSky}`}
              onClick={() => setMode("bench")}
            >
              MULTI
            </button>
          </div>
        </div>

        {/* Segmented LCARS Arm */}
        <div className={styles.arm} aria-hidden="true">
          <div className={styles.armElbowJoin} />
          <div className={styles.armSeg1} />
          <div className={styles.armSeg2} />
          <div className={styles.armSeg3} />
          <div className={styles.armSeg4} />
          <div className={styles.armEnd} />
        </div>

        {/* Header + Instrument Cluster */}
        <header className={styles.header}>
          <div className={styles.headerLeft}>
            <h1 className={styles.modeTitle}>{modeTitle}</h1>
            {mode === "single" && (
              <div className={styles.modelChip}>
                <span
                  className={`${styles.statusDot} ${
                    runtimeA.conn === "ok" ? styles.statusDotOk : ""
                  }`}
                />
                {runtimeA.models.length > 0 ? (
                  <select
                    aria-label="Model A"
                    className={styles.modelChipSelect}
                    value={sourceA.model || runtimeA.defaultModelId || runtimeA.models[0]}
                    onChange={(e) =>
                      setSourceA((prev) => ({ ...prev, model: e.target.value }))
                    }
                  >
                    {runtimeA.models.map((id) => (
                      <option key={id} value={id}>
                        {displayModelName(id)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span>{modelNameA}</span>
                )}
              </div>
            )}
          </div>

          <div className={styles.cluster} aria-label="Live instrument cluster">
            <div className={styles.instrument}>
              <span className={styles.instLabel}>TTFT</span>
              <div className={styles.instRow}>
                <span className={styles.instVal}>{cluster.ttft}</span>
                <Sparkline values={cluster.ttftSeries} />
              </div>
            </div>
            <div className={styles.instrument}>
              <span className={styles.instLabel}>Speed</span>
              <div className={styles.instRow}>
                <span className={styles.instVal}>{cluster.speed}</span>
                <Sparkline values={cluster.speedSeries} />
              </div>
            </div>
            <div className={styles.instrument}>
              <span className={styles.instLabel}>Total</span>
              <div className={styles.instRow}>
                <span className={styles.instVal}>{cluster.total}</span>
                <Sparkline values={cluster.durSeries} />
              </div>
            </div>
            <div className={styles.instrument}>
              <span className={styles.instLabel}>Tokens</span>
              <div className={styles.instRow}>
                <span className={styles.instVal}>{cluster.tokens}</span>
                <Sparkline values={cluster.tokSeries} />
              </div>
            </div>
          </div>
        </header>

        {(mode === "ab" || mode === "autopilot") && (
          <div className={styles.abModelBar} aria-label="Select Model A and Model B">
            {(["a", "b"] as const).map((side) => {
              const src = side === "a" ? sourceA : sourceB;
              const setSrc = side === "a" ? setSourceA : setSourceB;
              const rawRt = side === "a" ? runtimeA : runtimeB;
              const rt =
                side === "b" &&
                rawRt.models.length === 0 &&
                src.provider === sourceA.provider &&
                runtimeA.models.length > 0
                  ? runtimeA
                  : rawRt;
              const fallbackName = side === "a" ? modelNameA : modelNameB;
              const loadedIds = rt.modelDetails
                .filter((m) => m.loaded)
                .map((m) => m.id);
              return (
                <div
                  key={side}
                  className={`${styles.abModelSlot} ${
                    side === "a" ? styles.abModelSlotA : styles.abModelSlotB
                  }`}
                >
                  <span
                    className={
                      side === "a" ? styles.abSlotBadgeA : styles.abSlotBadgeB
                    }
                  >
                    {side.toUpperCase()}
                  </span>
                  <select
                    aria-label={`Source ${side.toUpperCase()} provider`}
                    className={styles.abSlotProvider}
                    value={src.provider}
                    onChange={(e) => {
                      const p = e.target.value as ProviderId;
                      setSrc((prev) => ({
                        ...prev,
                        provider: p,
                        baseUrl:
                          p === "lmstudio"
                            ? prev.baseUrl || lmStudioDefaultBaseUrl
                            : "",
                        model:
                          p === "lmstudio" ? "" : PROVIDER_META[p].defaultModel,
                      }));
                      window.setTimeout(() => onScan(side), 50);
                    }}
                  >
                    {(Object.keys(PROVIDER_META) as ProviderId[]).map((pid) => (
                      <option key={pid} value={pid}>
                        {PROVIDER_META[pid].shortName}
                      </option>
                    ))}
                  </select>
                  {rt.models.length > 0 ? (
                    <select
                      aria-label={`Model ${side.toUpperCase()}`}
                      className={styles.abSlotSelect}
                      value={src.model || rt.defaultModelId || rt.models[0]}
                      onChange={(e) =>
                        setSrc((prev) => ({ ...prev, model: e.target.value }))
                      }
                    >
                      {rt.models.map((id) => {
                        const loaded =
                          rt.hasLoadState && isLoadedModelId(id, loadedIds);
                        return (
                          <option key={id} value={id}>
                            {loaded ? `● ${displayModelName(id)}` : displayModelName(id)}
                          </option>
                        );
                      })}
                    </select>
                  ) : (
                    <select
                      aria-label={`Model ${side.toUpperCase()}`}
                      className={styles.abSlotSelect}
                      value={src.model || ""}
                      onChange={(e) =>
                        setSrc((prev) => ({ ...prev, model: e.target.value }))
                      }
                    >
                      <option value={src.model || ""}>{fallbackName}</option>
                    </select>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {mode === "autopilot" && (
          <div className={styles.debateBar} aria-label="Debate personas and rounds">
            <div className={styles.debateGroup}>
              <span className={styles.debateLabel}>A Persona</span>
              <select
                aria-label="Debater A personality"
                className={styles.debateSelect}
                value={personalityA}
                disabled={autopilotRunning}
                onChange={(e) => setPersonalityA(e.target.value)}
              >
                {PERSONALITIES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={styles.debateIconBtn}
                disabled={autopilotRunning}
                title="Randomize Debater A personality"
                onClick={() => setPersonalityA(randomPersonality().id)}
              >
                <Icon name="sparkles" size={12} />
              </button>
              {personalityA === "custom" && (
                <input
                  type="text"
                  aria-label="Custom Debater A persona"
                  className={styles.debateSelect}
                  placeholder="Type custom A persona…"
                  value={customPersonalityA}
                  disabled={autopilotRunning}
                  onChange={(e) => setCustomPersonalityA(e.target.value)}
                />
              )}
            </div>

            <div className={styles.debateGroup}>
              <span className={styles.debateLabel}>B Persona</span>
              <select
                aria-label="Debater B personality"
                className={styles.debateSelect}
                value={personalityB}
                disabled={autopilotRunning}
                onChange={(e) => setPersonalityB(e.target.value)}
              >
                {PERSONALITIES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={styles.debateIconBtn}
                disabled={autopilotRunning}
                title="Randomize Debater B personality"
                onClick={() => setPersonalityB(randomPersonality().id)}
              >
                <Icon name="sparkles" size={12} />
              </button>
              {personalityB === "custom" && (
                <input
                  type="text"
                  aria-label="Custom Debater B persona"
                  className={styles.debateSelect}
                  placeholder="Type custom B persona…"
                  value={customPersonalityB}
                  disabled={autopilotRunning}
                  onChange={(e) => setCustomPersonalityB(e.target.value)}
                />
              )}
            </div>

            <div className={styles.debateGroup}>
              <span className={styles.debateLabel}>Stances</span>
              <input
                type="text"
                aria-label="Debater A inviolable stance"
                className={styles.debateSelect}
                placeholder="A inviolable stance / red lines…"
                value={debateStanceA}
                disabled={autopilotRunning}
                onChange={(e) => setDebateStanceA(e.target.value)}
              />
              <input
                type="text"
                aria-label="Debater B inviolable stance"
                className={styles.debateSelect}
                placeholder="B inviolable stance / red lines…"
                value={debateStanceB}
                disabled={autopilotRunning}
                onChange={(e) => setDebateStanceB(e.target.value)}
              />
            </div>

            <div className={styles.debateGroup}>
              <span className={styles.debateLabel}>Conviction</span>
              <select
                aria-label="Debate conviction intensity"
                className={styles.debateSelect}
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
            </div>

            <div className={styles.debateGroup}>
              <span className={styles.debateLabel}>Rounds</span>
              <select
                aria-label="Debate rounds"
                className={styles.debateSelect}
                value={String(autopilotRounds)}
                disabled={autopilotRunning}
                onChange={(e) => setAutopilotRounds(Number(e.target.value))}
              >
                <option value="0">∞ Until Stopped</option>
                {[1, 2, 3, 4, 5, 6, 8, 10].map((r) => (
                  <option key={r} value={String(r)}>
                    {r} round{r === 1 ? "" : "s"} ({r * 2} turns)
                  </option>
                ))}
              </select>
              <button
                type="button"
                className={styles.debateIconBtn}
                disabled={
                  busy ||
                  refereeRunning ||
                  !messages.some(
                    (msg) =>
                      msg.kind === "autopilot" &&
                      !msg.error &&
                      Boolean(msg.content.trim())
                  )
                }
                onClick={onJudgeDebate}
                title="Have the AI Referee judge the debate"
              >
                <Icon name="scale" size={13} />
                <span>{refereeRunning ? "Judging…" : "Judge Debate"}</span>
              </button>
              <button
                type="button"
                className={styles.debateIconBtn}
                disabled={
                  !messages.some(
                    (msg) =>
                      msg.kind === "autopilot" &&
                      !msg.error &&
                      Boolean(msg.content.trim())
                  )
                }
                onClick={() => onPublishDebateArticle("html")}
                title="Publish print-ready Debate Article (.html) with Judgment + Full Transcript"
              >
                <Icon name="file" size={13} />
                <span>Publish Article</span>
              </button>
              <button
                type="button"
                className={styles.debateIconBtn}
                disabled={
                  !messages.some(
                    (msg) =>
                      msg.kind === "autopilot" &&
                      !msg.error &&
                      Boolean(msg.content.trim())
                  )
                }
                onClick={() => onPublishDebateArticle("md")}
                title="Download Debate Article & Transcript as Markdown (.md)"
              >
                <Icon name="download" size={13} />
                <span>Article .md</span>
              </button>
            </div>
          </div>
        )}

        {/* Scrollable Conversation */}
        <div className={styles.chatScroll}>
          <div
            className={
              mode === "ab" || mode === "bench"
                ? styles.chatColWide
                : styles.chatCol
            }
          >
            {mode === "bench" ? (
              benchContent
            ) : messages.length === 0 ? (
              <div className={styles.replyCard}>
                <div className={styles.charlieRow}>
                  <img
                    src="/professor-charlie.png"
                    alt="Professor Charlie"
                    width={64}
                    height={64}
                    className={styles.charlieImg}
                  />
                  <div>
                    <strong>
                      {runtimeA.conn === "ok"
                        ? "Bridge Ready"
                        : "Bridge Offline — check LM Studio host in Inspector"}
                    </strong>
                    <div className={styles.dockHint}>
                      {mode === "single"
                        ? "Enter a prompt below to benchmark TTFT and tokens/s."
                        : mode === "ab"
                          ? "Send once to compare Source A and Source B in parallel."
                          : "Enter a debate topic below or pick a starter to start Session A vs Session B."}
                    </div>
                  </div>
                </div>
                {mode === "autopilot" && (
                  <div className={styles.starterRow}>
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
                )}
              </div>
            ) : (
              messages.map((m) => {
                if (m.kind === "user") {
                  return (
                    <div
                      key={m.id}
                      className={`${styles.userBubble} ${styles.replyAppear}`}
                    >
                      {m.content}
                    </div>
                  );
                }

                if (m.kind === "assistant") {
                  const dur = m.timing?.durationMs ?? 0;
                  const ttft = m.timing?.answerTtftMs ?? m.timing?.ttftMs ?? 0;
                  const ttftPct =
                    dur > 0 && ttft > 0 ? Math.min(95, Math.round((ttft / dur) * 100)) : 0;
                  return (
                    <div
                      key={m.id}
                      className={`${styles.replyCard} ${styles.replyAppear}`}
                    >
                      {m.sourceLabel && (
                        <div className={styles.replyMeta}>
                          <span>{m.sourceLabel}</span>
                        </div>
                      )}
                      {m.error ? (
                        <ErrorCard
                          model={modelNameA}
                          host={sourceA.baseUrl}
                          error={m.error}
                          code={m.errorCode}
                          durationMs={m.timing?.durationMs}
                          onRetry={m.prompt ? () => onSend(m.prompt) : undefined}
                          onRescan={() => onScan("a")}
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
                            label="Output"
                            large
                            markdown
                            frameless
                            streaming={Boolean(m.streaming)}
                          />
                          {dur > 0 && (
                            <div className={styles.ttftBarWrap}>
                              <div className={styles.ttftBar} title={`TTFT ${fmtMs(ttft)} / Total ${fmtMs(dur)}`}>
                                <div
                                  className={styles.ttftSegment}
                                  style={{ width: `${ttftPct}%` }}
                                />
                                <div
                                  className={styles.streamSegment}
                                  style={{ width: `${100 - ttftPct}%` }}
                                />
                              </div>
                            </div>
                          )}
                          <TimingStrip timing={m.timing} />
                        </>
                      )}
                    </div>
                  );
                }

                if (m.kind === "ab") {
                  const maxDur = Math.max(
                    m.a.latencyMs ?? 0,
                    m.b.latencyMs ?? 0,
                    1
                  );
                  const maxTtft = Math.max(m.a.ttftMs ?? 0, m.b.ttftMs ?? 0, 1);
                  return (
                    <div key={m.id} className={styles.replyAppear}>
                      <div className={styles.abPairWrap}>
                        <div className={styles.abScreens}>
                          {(["a", "b"] as const).map((side) => {
                            const pane = side === "a" ? m.a : m.b;
                            return (
                              <section
                                key={side}
                                className={
                                  side === "a" ? styles.screenA : styles.screenB
                                }
                              >
                                <div className={styles.screenHead}>
                                  <span>
                                    Side {side.toUpperCase()} ·{" "}
                                    {displayModelName(
                                      pane.model ||
                                        (side === "a" ? modelNameA : modelNameB)
                                    )}
                                  </span>
                                  <span>{fmtMs(pane.latencyMs)}</span>
                                </div>
                                <div className={styles.raceWrap}>
                                  <div className={styles.raceRow}>
                                    <span>TTFT</span>
                                    <div className={styles.raceTrack}>
                                      <div
                                        className={
                                          side === "a"
                                            ? styles.raceFillA
                                            : styles.raceFillB
                                        }
                                        style={{
                                          width: `${Math.round(
                                            ((pane.ttftMs ?? 0) / maxTtft) * 100
                                          )}%`,
                                        }}
                                      />
                                    </div>
                                    <span>{fmtMs(pane.ttftMs)}</span>
                                  </div>
                                  <div className={styles.raceRow}>
                                    <span>Total</span>
                                    <div className={styles.raceTrack}>
                                      <div
                                        className={
                                          side === "a"
                                            ? styles.raceFillA
                                            : styles.raceFillB
                                        }
                                        style={{
                                          width: `${Math.round(
                                            ((pane.latencyMs ?? 0) / maxDur) * 100
                                          )}%`,
                                        }}
                                      />
                                    </div>
                                    <span>{fmtMs(pane.latencyMs)}</span>
                                  </div>
                                </div>
                                {pane.error ? (
                                  <ErrorCard
                                    model={displayModelName(pane.model)}
                                    host={
                                      side === "a"
                                        ? sourceA.baseUrl
                                        : sourceB.baseUrl
                                    }
                                    error={pane.error}
                                    code={pane.errorCode}
                                    durationMs={pane.latencyMs}
                                    onRetry={() => onSend(m.prompt)}
                                    onRescan={() => onScan(side)}
                                    disabled={busy}
                                  />
                                ) : (
                                  <CopyBox
                                    text={pane.text || ""}
                                    label={`Side ${side.toUpperCase()} output`}
                                    markdown
                                    frameless
                                    streaming={Boolean(pane.loading)}
                                  />
                                )}
                              </section>
                            );
                          })}
                        </div>
                        <TimingCompare
                          a={m.a.timing}
                          b={m.b.timing}
                          aLabel={`Side A · ${displayModelName(m.a.model || modelNameA)}`}
                          bLabel={`Side B · ${displayModelName(m.b.model || modelNameB)}`}
                        />
                      </div>

                      <div className={styles.verdictRibbon} style={{ marginTop: 12 }}>
                        <strong>Telemetry verdict</strong>
                        <div className={styles.verdictBtns}>
                          <button
                            type="button"
                            className={`${styles.voteBtn} ${
                              m.winner === "a" ? styles.voteBtnActive : ""
                            }`}
                            onClick={() => onVoteAb(m.id, "a")}
                          >
                            A wins
                          </button>
                          <button
                            type="button"
                            className={`${styles.voteBtn} ${
                              m.winner === "tie" ? styles.voteBtnActive : ""
                            }`}
                            onClick={() => onVoteAb(m.id, "tie")}
                          >
                            Tie
                          </button>
                          <button
                            type="button"
                            className={`${styles.voteBtn} ${
                              m.winner === "b" ? styles.voteBtnActive : ""
                            }`}
                            onClick={() => onVoteAb(m.id, "b")}
                          >
                            B wins
                          </button>
                          <button
                            type="button"
                            className={styles.voteBtn}
                            onClick={() => onJudgeAb(m.id)}
                          >
                            AI referee
                          </button>
                          <button
                            type="button"
                            className={styles.voteBtn}
                            onClick={() => onReportAb(m.id)}
                          >
                            Report .md
                          </button>
                        </div>
                      </div>
                      {m.abVerdict && (
                        <div className={styles.replyCard} style={{ marginTop: 12 }}>
                          <CopyBox
                            text={m.abVerdict.content || ""}
                            label="AI Referee Assessment"
                            markdown
                            streaming={Boolean(m.abVerdict.loading)}
                          />
                        </div>
                      )}
                    </div>
                  );
                }

                if (m.kind === "autopilot") {
                  const idx = messages.indexOf(m);
                  const prev = idx > 0 ? messages[idx - 1] : null;
                  const next = idx < messages.length - 1 ? messages[idx + 1] : null;

                  // If this is a B turn immediately following an A turn, it was already rendered as the right column of that pair.
                  if (
                    m.speaker === "b" &&
                    prev?.kind === "autopilot" &&
                    prev.speaker === "a"
                  ) {
                    return null;
                  }

                  const pairedB =
                    m.speaker === "a" &&
                    next?.kind === "autopilot" &&
                    next.speaker === "b"
                      ? next
                      : null;

                  const renderTurnCard = (
                    turnMsg: Extract<BridgeMessage, { kind: "autopilot" }>
                  ) => {
                    const roundNum = Math.ceil(turnMsg.turn / 2);
                    const totalR = turnMsg.totalTurns
                      ? Math.ceil(turnMsg.totalTurns / 2)
                      : 0;
                    const who =
                      turnMsg.personaName &&
                      turnMsg.personaName !== "None"
                        ? turnMsg.personaName
                        : `Session ${turnMsg.speaker.toUpperCase()}`;
                    const modelShort = displayModelName(
                      turnMsg.model ||
                        (turnMsg.speaker === "a" ? modelNameA : modelNameB)
                    );
                    return (
                    <section
                      key={turnMsg.id}
                      className={
                        turnMsg.speaker === "a" ? styles.screenA : styles.screenB
                      }
                    >
                      <div className={styles.screenHead}>
                        <span>
                          Round {roundNum}
                          {totalR ? `/${totalR}` : ""} · {who} ({modelShort})
                        </span>
                        <span>{fmtMs(turnMsg.timing?.durationMs)}</span>
                      </div>
                      {turnMsg.error ? (
                        <ErrorCard
                          model={modelShort}
                          error={turnMsg.error}
                          durationMs={turnMsg.timing?.durationMs}
                          disabled={busy}
                        />
                      ) : (
                        <CopyBox
                          text={turnMsg.content || ""}
                          label={`Round ${roundNum} · ${who}`}
                          markdown
                          frameless
                          streaming={Boolean(turnMsg.loading)}
                        />
                      )}
                      {!pairedB && (
                        <TimingStrip
                          timing={turnMsg.timing}
                          tokensPerSec={turnMsg.tokens?.tokensPerSec}
                          outTokens={turnMsg.tokens?.outTokens}
                        />
                      )}
                    </section>
                    );
                  };

                  return (
                    <div
                      key={m.id}
                      className={`${styles.abPairWrap} ${styles.replyAppear}`}
                    >
                      <div className={styles.abScreens}>
                        {renderTurnCard(m)}
                        {pairedB ? renderTurnCard(pairedB) : null}
                      </div>
                      {pairedB && (
                        <TimingCompare
                          a={m.timing}
                          b={pairedB.timing}
                          aLabel={`R${Math.ceil(m.turn / 2)} · ${m.personaName && m.personaName !== "None" ? m.personaName : "A"} (${displayModelName(m.model || modelNameA)})`}
                          bLabel={`R${Math.ceil(pairedB.turn / 2)} · ${pairedB.personaName && pairedB.personaName !== "None" ? pairedB.personaName : "B"} (${displayModelName(pairedB.model || modelNameB)})`}
                        />
                      )}
                    </div>
                  );
                }

                return (
                  <div
                    key={m.id}
                    className={`${styles.replyCard} ${styles.replyAppear}`}
                  >
                    <CopyBox
                      text={m.content || ""}
                      label="AI Referee Verdict"
                      markdown
                      streaming={Boolean(m.loading)}
                    />
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Floating Glass Composer Dock */}
        <div className={styles.dockWrap}>
          <div className={styles.dock}>
            {attachments.length > 0 && (
              <AttachmentPreviewList
                items={attachments}
                onRemove={onRemoveAttachment}
              />
            )}
            <textarea
              className={styles.dockTextarea}
              value={input}
              placeholder="Ask anything, or attach PDF / DOCX / images…"
              onChange={(e) => setInput(e.target.value)}
              readOnly={busy || autopilotRunning}
              onKeyDown={(e) => {
                if (e.key === "Escape" && (busy || autopilotRunning)) {
                  e.preventDefault();
                  onStop();
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  onSend();
                }
              }}
            />
            <div className={styles.dockBar}>
              <div className={styles.dockTools}>
                <button
                  type="button"
                  className={styles.dockBtn}
                  onClick={onAttachClick}
                  disabled={busy}
                >
                  <Icon name="paperclip" size={14} />
                  <span>Attach</span>
                </button>
                <div className={styles.dockSeg}>
                  <button
                    type="button"
                    className={`${styles.dockSegBtn} ${
                      fastMode ? styles.dockSegActive : ""
                    }`}
                    aria-pressed={fastMode}
                    onClick={() => setFastMode(true)}
                  >
                    <Icon name="zap" size={12} />
                    <span>Fast</span>
                  </button>
                  <button
                    type="button"
                    className={`${styles.dockSegBtn} ${
                      !fastMode ? styles.dockSegActive : ""
                    }`}
                    aria-pressed={!fastMode}
                    onClick={() => setFastMode(false)}
                  >
                    <Icon name="brain" size={12} />
                    <span>Thinking</span>
                  </button>
                </div>
                <select
                  aria-label="Persona"
                  className={styles.dockSelect}
                  value={personalityA}
                  onChange={(e) => setPersonalityA(e.target.value)}
                >
                  {PERSONALITIES.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                {personalityA === "custom" && (
                  <input
                    type="text"
                    aria-label="Custom persona"
                    className={styles.dockSelect}
                    placeholder="Type custom persona…"
                    value={customPersonalityA}
                    onChange={(e) => setCustomPersonalityA(e.target.value)}
                  />
                )}
                <span className={styles.dockHint}>
                  ⏎ send · ⇧⏎ new line · Esc stop
                </span>
              </div>

              {busy || autopilotRunning ? (
                <button
                  type="button"
                  className={styles.dockStop}
                  onClick={onStop}
                  aria-label="Stop generation"
                >
                  <Icon name="stop" size={14} />
                  <span className={styles.dockSendLabel}>Stop</span>
                </button>
              ) : (
                <button
                  type="button"
                  className={styles.dockSend}
                  disabled={!canSend}
                  onClick={() => onSend()}
                  aria-label="Send prompt"
                >
                  <span className={styles.dockSendLabel}>
                    {mode === "ab"
                      ? "Compare"
                      : mode === "autopilot"
                        ? "Start Debate"
                        : mode === "bench"
                          ? `Run ${benchCount || 4} Models`
                          : "Send"}
                  </span>
                  <span className={styles.keycap}>⏎</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* Right Inspector */}
      <aside
        ref={inspRef}
        className={styles.inspector}
        aria-label="Source and response inspector"
      >
        {inspectorContent}
      </aside>

      {/* Narrow Mobile Inspector Sheet */}
      {mobileSheetOpen && (
        <div
          className={styles.mobileSheetBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label="Bridge settings"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileSheetOpen(false);
          }}
        >
          <div className={styles.mobileSheet}>
            <div className={styles.inspHead}>
              <span>Settings</span>
              <button
                type="button"
                className={styles.voteBtn}
                onClick={() => setMobileSheetOpen(false)}
              >
                Close
              </button>
            </div>
            {inspectorContent}
          </div>
        </div>
      )}
    </div>
  );
}
