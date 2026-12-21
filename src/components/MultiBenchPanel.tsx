"use client";

import { useEffect, useRef, useState } from "react";
import { CopyBox } from "@/components/CopyBox";
import { ErrorCard } from "@/components/ErrorCard";
import { Icon } from "@/components/Icon";
import { ThinkingBlock } from "@/components/ThinkingBlock";
import { TimingStrip } from "@/components/TimingStrip";
import {
  PROVIDER_META,
  displayModelName,
  isLoadedModelId,
  type ProviderId,
  type SourceConfig,
} from "@/lib/providers";
import { computeTextDiff } from "@/lib/textDiff";
import { APP_VERSION } from "@/lib/appMeta";
import {
  BENCH_CUSTOM_SUITE_STORAGE_KEY,
  BENCH_PRESETS_STORAGE_KEY,
  BUILTIN_BENCH_SUITES,
  MAX_BENCH_PRESETS,
  buildBenchLeaderboardHtml,
  buildBenchLeaderboardMarkdown,
  computeBenchHighlights,
  computeBenchLeaderboard,
  computeBenchParetoPlot,
  deserializeBenchPresets,
  filterBenchRuns,
  findDuplicateBenchSlots,
  fmtBenchMs,
  fmtBenchTok,
  fmtBenchTps,
  parseBenchJudgeSummary,
  parseBenchSuitePrompts,
  serializeBenchPresets,
  sortBenchResults,
  type BenchQueuePreset,
  type BenchRun,
  type BenchSlot,
  type BenchSortDir,
  type BenchSortKey,
} from "@/lib/multiBench";
import styles from "./MultiBenchPanel.module.css";

type ModelRow = {
  id: string;
  loaded?: boolean;
};

type Props = {
  slots: BenchSlot[];
  onSlotsChange: (next: BenchSlot[]) => void;
  judgeSource: SourceConfig;
  onJudgeSourceChange: (fn: (prev: SourceConfig) => SourceConfig) => void;
  judgeCriteria: string;
  onJudgeCriteriaChange: (v: string) => void;
  autoJudge: boolean;
  onAutoJudgeChange: (v: boolean) => void;
  fastMode: boolean;
  onFastModeChange: (v: boolean) => void;
  lmStudioModels: ModelRow[];
  lmStudioHasLoadState?: boolean;
  lmStudioBaseUrl: string;
  catalogByProvider: Record<string, ModelRow[]>;
  scanningLm: boolean;
  onScanLm: () => void;
  onScanProvider: (provider: ProviderId, baseUrl?: string) => void;
  runs: BenchRun[];
  running: boolean;
  activeSlotIndex: number;
  judgeRunning: boolean;
  suiteProgress?: { current: number; total: number; name?: string } | null;
  onRunJudge: (runId: string) => void;
  onRetrySlot: (runId: string, slotIndex: number) => void;
  onExportRun: (runId: string) => void;
  onExportCsv: (runId: string) => void;
  onExportAllCsv: () => void;
  onExportRunsJson: () => void;
  onImportRunsJson: (raw: string) => { imported: number; error?: string };
  onCopyRun: (runId: string) => Promise<boolean>;
  onRerunPrompt: (prompt: string) => void;
  onRunSuite: (prompts: string[], suiteName?: string) => void;
  onDeleteRun: (runId: string) => void;
  onRestoreRun: (run: BenchRun, index: number) => void;
  onClearRuns: () => void;
  onPickStarter: (prompt: string) => void;
  onStop: () => void;
};

const STARTERS = [
  "Compare PostgreSQL, SQLite, and DuckDB for a local-first analytics app. Give concrete trade-offs, failure modes, and a clear recommendation.",
  "Explain how KV-cache quantization affects reasoning quality vs. throughput in local LLMs, and when to turn it off.",
  "Design a 30-day rollout plan for an organization adopting local open-weights AI while maintaining strict data privacy.",
];

export function MultiBenchPanel(props: Props) {
  const {
    slots,
    onSlotsChange,
    judgeSource,
    onJudgeSourceChange,
    judgeCriteria,
    onJudgeCriteriaChange,
    autoJudge,
    onAutoJudgeChange,
    fastMode,
    onFastModeChange,
    lmStudioModels,
    lmStudioHasLoadState,
    lmStudioBaseUrl,
    catalogByProvider,
    scanningLm,
    onScanLm,
    onScanProvider,
    runs,
    running,
    activeSlotIndex,
    judgeRunning,
    suiteProgress,
    onRunJudge,
    onRetrySlot,
    onExportRun,
    onExportCsv,
    onExportAllCsv,
    onExportRunsJson,
    onImportRunsJson,
    onCopyRun,
    onRerunPrompt,
    onRunSuite,
    onDeleteRun,
    onRestoreRun,
    onClearRuns,
    onPickStarter,
    onStop,
  } = props;

  const [setupOpen, setSetupOpen] = useState(true);
  const [viewMode, setViewMode] = useState<"grid" | "stack" | "tabs">("grid");
  const [activeTabByRun, setActiveTabByRun] = useState<Record<string, number>>({});
  const [copiedRunId, setCopiedRunId] = useState<string | null>(null);
  const [stepElapsedMs, setStepElapsedMs] = useState(0);
  const [sortByRun, setSortByRun] = useState<
    Record<string, { key: BenchSortKey; dir: BenchSortDir }>
  >({});
  const [presets, setPresets] = useState<BenchQueuePreset[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      return deserializeBenchPresets(window.localStorage.getItem(BENCH_PRESETS_STORAGE_KEY));
    } catch {
      return [];
    }
  });
  const [presetName, setPresetName] = useState("");
  const [suiteOpen, setSuiteOpen] = useState(false);
  const [customSuiteText, setCustomSuiteText] = useState(() => {
    if (typeof window === "undefined") return "";
    try {
      return window.localStorage.getItem(BENCH_CUSTOM_SUITE_STORAGE_KEY) || "";
    } catch {
      return "";
    }
  });
  const [runFilter, setRunFilter] = useState("");
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [leaderboardCopied, setLeaderboardCopied] = useState(false);
  const [deletedUndo, setDeletedUndo] = useState<{ run: BenchRun; index: number } | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const [diffOpenByKey, setDiffOpenByKey] = useState<Record<string, boolean>>({});
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const handleDeleteWithUndo = (runId: string) => {
    const idx = runs.findIndex((r) => r.id === runId);
    if (idx < 0) return;
    const removed = runs[idx];
    onDeleteRun(runId);
    setDeletedUndo({ run: removed, index: idx });
    if (undoTimerRef.current != null) window.clearTimeout(undoTimerRef.current);
    undoTimerRef.current = window.setTimeout(() => {
      setDeletedUndo(null);
      undoTimerRef.current = null;
    }, 8000);
  };

  const handleCopyLeaderboard = async () => {
    const md = buildBenchLeaderboardMarkdown(runs);
    if (!md) return;
    try {
      await navigator.clipboard.writeText(md);
      setLeaderboardCopied(true);
      window.setTimeout(() => setLeaderboardCopied(false), 1800);
    } catch {
      /* ignore clipboard error */
    }
  };

  const handleDownloadLeaderboardHtml = () => {
    const html = buildBenchLeaderboardHtml(runs, APP_VERSION);
    if (!html) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mattchat-leaderboard-${stamp}.html`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const updateCustomSuiteText = (val: string) => {
    setCustomSuiteText(val);
    try {
      window.localStorage.setItem(BENCH_CUSTOM_SUITE_STORAGE_KEY, val);
    } catch {
      /* ignore quota error */
    }
  };
  const customSuitePrompts = parseBenchSuitePrompts(customSuiteText);

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const res = onImportRunsJson(text);
      setImportNotice(
        res.error
          ? res.error
          : `Imported ${res.imported} benchmark run${res.imported === 1 ? "" : "s"}.`
      );
      window.setTimeout(() => setImportNotice(null), 4000);
    } catch {
      setImportNotice("Could not read JSON file.");
      window.setTimeout(() => setImportNotice(null), 4000);
    }
  };

  const persistPresets = (next: BenchQueuePreset[]) => {
    setPresets(next);
    try {
      window.localStorage.setItem(BENCH_PRESETS_STORAGE_KEY, serializeBenchPresets(next));
    } catch {
      /* ignore quota errors */
    }
  };

  const saveCurrentPreset = () => {
    const cleaned = presetName.trim().slice(0, 48) || `Lineup ${presets.length + 1} (${slots.length}m)`;
    const nextPreset: BenchQueuePreset = {
      id: `preset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: cleaned,
      savedIso: new Date().toISOString(),
      slots: slots.map((s) => ({ ...s })),
    };
    const next = [nextPreset, ...presets.filter((p) => p.name.toLowerCase() !== cleaned.toLowerCase())].slice(
      0,
      MAX_BENCH_PRESETS
    );
    persistPresets(next);
    setPresetName("");
  };

  const loadPreset = (preset: BenchQueuePreset) => {
    if (running) return;
    onSlotsChange(
      preset.slots.map((s, idx) => ({
        ...s,
        id: `slot-${Date.now()}-${idx}`,
      }))
    );
  };

  const deletePreset = (id: string) => {
    persistPresets(presets.filter((p) => p.id !== id));
  };

  const toggleSort = (runId: string, key: BenchSortKey) => {
    setSortByRun((prev) => {
      const cur = prev[runId];
      if (cur && cur.key === key) {
        return { ...prev, [runId]: { key, dir: cur.dir === "asc" ? "desc" : "asc" } };
      }
      const defaultDir: BenchSortDir =
        key === "order" || key === "latencyMs" || key === "ttftMs" ? "asc" : "desc";
      return { ...prev, [runId]: { key, dir: defaultDir } };
    });
  };

  useEffect(() => {
    if (!running && !judgeRunning) return;
    const started = Date.now();
    const id = window.setInterval(() => {
      setStepElapsedMs(Date.now() - started);
    }, 250);
    return () => {
      window.clearInterval(id);
      setStepElapsedMs(0);
    };
  }, [running, judgeRunning, activeSlotIndex]);

  const loadedLmIds = lmStudioModels.filter((m) => m.loaded).map((m) => m.id);

  const modelsForProvider = (provider: ProviderId): ModelRow[] => {
    if (provider === "lmstudio") return lmStudioModels;
    return catalogByProvider[provider] || [];
  };

  const updateSlot = (idx: number, patch: Partial<BenchSlot>) => {
    const next = slots.map((s, i) => (i === idx ? { ...s, ...patch } : s));
    onSlotsChange(next);
  };

  const moveSlot = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= slots.length) return;
    const next = [...slots];
    const [item] = next.splice(idx, 1);
    next.splice(target, 0, item);
    onSlotsChange(next);
  };

  const removeSlot = (idx: number) => {
    if (slots.length <= 2) return;
    onSlotsChange(slots.filter((_, i) => i !== idx));
  };

  const addSlot = () => {
    if (slots.length >= 6) return;
    const used = new Set(slots.map((s) => s.model));
    const unusedLm = lmStudioModels.find((m) => !used.has(m.id));
    onSlotsChange([
      ...slots,
      {
        id: `slot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        provider: "lmstudio",
        model: unusedLm?.id || lmStudioModels[0]?.id || "",
        baseUrl: lmStudioBaseUrl,
      },
    ]);
  };

  const autoFillModels = (count: number) => {
    if (!lmStudioModels.length) return;
    const picked = lmStudioModels.slice(0, count);
    const next: BenchSlot[] = Array.from({ length: Math.min(count, Math.max(2, picked.length)) }, (_, i) => ({
      id: slots[i]?.id || `slot-${Date.now()}-${i}`,
      provider: "lmstudio",
      model: picked[i]?.id || "",
      baseUrl: lmStudioBaseUrl,
    }));
    onSlotsChange(next);
  };

  const judgeCatalog = modelsForProvider(judgeSource.provider);
  const latestRun = runs[runs.length - 1];
  const duplicateModels = findDuplicateBenchSlots(slots);
  const orderedRuns = [...runs].reverse();
  const visibleRuns = filterBenchRuns(orderedRuns, runFilter);
  const leaderboard = runs.length >= 2 ? computeBenchLeaderboard(runs) : [];
  const paretoPlot = leaderboard.length >= 2 ? computeBenchParetoPlot(leaderboard) : null;

  return (
    <div className={styles.root}>
      {/* ── Queue & Quality Judge Setup ── */}
      <section className={styles.setupCard} aria-label="Serial Multi-Model Queue">
        <div className={styles.setupHeader}>
          <div className={styles.setupTitleWrap}>
            <span className={styles.serialBadge}>Serial · {slots.length} Models</span>
            <div>
              <div className={styles.setupTitle}>Multi-Model Serial Evaluation</div>
              <div className={styles.setupSub}>
                Ask one question → run models one-by-one → compare telemetry &amp; AI Quality Judge scorecard
              </div>
            </div>
          </div>
          <div className={styles.setupActions}>
            <button
              type="button"
              className={styles.smallBtn}
              disabled={running || scanningLm}
              onClick={onScanLm}
            >
              <Icon name="scan" size={13} />
              <span>{scanningLm ? "Scanning…" : "Scan LM Studio"}</span>
            </button>
            {lmStudioModels.length >= 2 && (
              <>
                <button
                  type="button"
                  className={styles.smallBtn}
                  disabled={running}
                  onClick={() => autoFillModels(4)}
                  title="Fill queue with first 4 scanned LM Studio models"
                >
                  Fill 4
                </button>
                {lmStudioModels.length >= 5 && (
                  <button
                    type="button"
                    className={styles.smallBtn}
                    disabled={running}
                    onClick={() => autoFillModels(5)}
                    title="Fill queue with first 5 scanned LM Studio models"
                  >
                    Fill 5
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              className={styles.smallBtn}
              disabled={running || slots.length >= 6}
              onClick={addSlot}
            >
              + Add Model
            </button>
            <button
              type="button"
              className={`${styles.smallBtn} ${suiteOpen ? styles.smallBtnAccent : ""}`}
              onClick={() => setSuiteOpen((v) => !v)}
              title="Run a multi-prompt Eval Suite serially across your model queue"
            >
              <Icon name="sparkles" size={13} />
              <span>{suiteOpen ? "Hide Eval Suites" : "Eval Suites"}</span>
            </button>
            <button
              type="button"
              className={styles.smallBtn}
              onClick={() => setSetupOpen((v) => !v)}
            >
              {setupOpen ? "Hide Queue" : "Edit Queue"}
            </button>
            <button
              type="button"
              className={styles.smallBtn}
              disabled={running || judgeRunning}
              onClick={() => importInputRef.current?.click()}
              title="Import shared benchmark runs from a MattChat JSON bundle"
            >
              <Icon name="file" size={13} />
              <span>Import JSON</span>
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept="application/json,.json"
              style={{ display: "none" }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                void handleImportFile(file);
              }}
            />
            {runs.length > 0 && (
              <button
                type="button"
                className={styles.smallBtn}
                onClick={onClearRuns}
                title="Reset and clear all chats and benchmark runs"
              >
                <Icon name="trash" size={13} />
                <span>Reset All</span>
              </button>
            )}
          </div>
        </div>

        {suiteOpen && (
          <div className={styles.suiteDrawer} aria-label="Multi-Prompt Eval Suites">
            <div className={styles.suiteHeader}>
              <div>
                <div className={styles.setupTitle}>Multi-Prompt Eval Suites (Batch Runner)</div>
                <div className={styles.setupSub}>
                  Run a pack of prompts serially across your {slots.length}-model queue — results automatically aggregate in the Cross-Run Leaderboard.
                </div>
              </div>
            </div>
            <div className={styles.suitePacksRow}>
              {BUILTIN_BENCH_SUITES.map((suite) => (
                <div key={suite.id} className={styles.suitePackCard}>
                  <div className={styles.suitePackTitle}>{suite.name}</div>
                  <div className={styles.suitePackDesc}>{suite.description}</div>
                  <button
                    type="button"
                    className={`${styles.smallBtn} ${styles.smallBtnAccent}`}
                    disabled={running || judgeRunning}
                    onClick={() => {
                      setSuiteOpen(false);
                      onRunSuite(suite.prompts, suite.name);
                    }}
                  >
                    Run {suite.prompts.length} Prompts
                  </button>
                </div>
              ))}
            </div>
            <div className={styles.suiteCustomWrap}>
              <textarea
                className={styles.suiteTextarea}
                rows={4}
                disabled={running || judgeRunning}
                placeholder="Or paste custom prompts here (one per line, or separate multi-line prompts with a line containing ---)…"
                value={customSuiteText}
                onChange={(e) => updateCustomSuiteText(e.target.value)}
              />
              <div className={styles.suiteCustomActions}>
                <span className={styles.setupSub}>
                  {customSuitePrompts.length > 0
                    ? `${customSuitePrompts.length} prompt${customSuitePrompts.length === 1 ? "" : "s"} detected (max 20 · auto-saved)`
                    : "Enter 2+ prompts to batch-evaluate your queue (auto-saved locally)"}
                </span>
                <div className={styles.runHeaderActions}>
                  {customSuiteText.trim() && (
                    <button
                      type="button"
                      className={styles.smallBtn}
                      disabled={running || judgeRunning}
                      onClick={() => updateCustomSuiteText("")}
                    >
                      Clear
                    </button>
                  )}
                  <button
                    type="button"
                    className={`${styles.smallBtn} ${styles.smallBtnAccent}`}
                    disabled={running || judgeRunning || customSuitePrompts.length === 0}
                    onClick={() => {
                      setSuiteOpen(false);
                      onRunSuite(customSuitePrompts, `Custom Suite (${customSuitePrompts.length})`);
                    }}
                  >
                    Run Custom Suite ({customSuitePrompts.length})
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {setupOpen && (
          <div className={styles.setupBody}>
            {/* Saved Queue Presets */}
            <div className={styles.presetRow}>
              <input
                type="text"
                className={styles.presetInput}
                placeholder="Save lineup as preset (e.g. Fast 4, Reasoning 4)…"
                value={presetName}
                maxLength={48}
                disabled={running}
                onChange={(e) => setPresetName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    saveCurrentPreset();
                  }
                }}
              />
              <button
                type="button"
                className={styles.smallBtn}
                disabled={running || slots.length < 2}
                onClick={saveCurrentPreset}
                title="Save current model queue as a reusable 1-click preset"
              >
                Save Preset
              </button>
              {presets.map((p) => (
                <span key={p.id} className={styles.presetChip}>
                  <button
                    type="button"
                    className={styles.presetLoadBtn}
                    disabled={running}
                    onClick={() => loadPreset(p)}
                    title={`Load ${p.name} (${p.slots.length} models)`}
                  >
                    {p.name} · {p.slots.length}m
                  </button>
                  <button
                    type="button"
                    className={styles.presetDelBtn}
                    disabled={running}
                    onClick={() => deletePreset(p.id)}
                    aria-label={`Delete preset ${p.name}`}
                    title={`Delete preset ${p.name}`}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>

            <div className={styles.slotsGrid}>
              {slots.map((slot, idx) => {
                const catalog = modelsForProvider(slot.provider);
                const hasSelectedInCatalog = catalog.some((m) => m.id === slot.model);
                return (
                  <div key={slot.id} className={styles.slotRow}>
                    <span className={styles.slotOrder}>#{idx + 1}</span>
                    <select
                      aria-label={`Model ${idx + 1} provider`}
                      className={styles.slotProvider}
                      disabled={running}
                      value={slot.provider}
                      onChange={(e) => {
                        const p = e.target.value as ProviderId;
                        const pCatalog = modelsForProvider(p);
                        updateSlot(idx, {
                          provider: p,
                          baseUrl: p === "lmstudio" ? lmStudioBaseUrl : "",
                          model:
                            p === "lmstudio"
                              ? pCatalog[idx % Math.max(1, pCatalog.length)]?.id || ""
                              : pCatalog[0]?.id || PROVIDER_META[p].defaultModel,
                        });
                        if (p !== "lmstudio" && pCatalog.length === 0) {
                          onScanProvider(p);
                        }
                      }}
                    >
                      {(Object.keys(PROVIDER_META) as ProviderId[]).map((pid) => (
                        <option key={pid} value={pid}>
                          {PROVIDER_META[pid].shortName}
                        </option>
                      ))}
                    </select>

                    {catalog.length > 0 ? (
                      <select
                        aria-label={`Model ${idx + 1} id`}
                        className={styles.slotModelSelect}
                        disabled={running}
                        value={slot.model || ""}
                        onChange={(e) => updateSlot(idx, { model: e.target.value })}
                      >
                        {!slot.model && <option value="">Select model…</option>}
                        {slot.model && !hasSelectedInCatalog && (
                          <option value={slot.model}>{displayModelName(slot.model)}</option>
                        )}
                        {catalog.map((m) => {
                          const loaded =
                            slot.provider === "lmstudio" &&
                            lmStudioHasLoadState &&
                            isLoadedModelId(m.id, loadedLmIds);
                          return (
                            <option key={m.id} value={m.id}>
                              {loaded ? `● ${displayModelName(m.id)}` : displayModelName(m.id)}
                            </option>
                          );
                        })}
                      </select>
                    ) : (
                      <input
                        type="text"
                        aria-label={`Model ${idx + 1} id`}
                        className={styles.slotModelInput}
                        disabled={running}
                        placeholder={
                          slot.provider === "lmstudio"
                            ? "Click Scan LM Studio or type model id…"
                            : PROVIDER_META[slot.provider].defaultModel || "model id"
                        }
                        value={slot.model}
                        onChange={(e) => updateSlot(idx, { model: e.target.value })}
                      />
                    )}

                    <div className={styles.slotControls}>
                      <button
                        type="button"
                        className={styles.iconBtn}
                        disabled={running || idx === 0}
                        title="Move earlier in serial order"
                        onClick={() => moveSlot(idx, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className={styles.iconBtn}
                        disabled={running || idx === slots.length - 1}
                        title="Move later in serial order"
                        onClick={() => moveSlot(idx, 1)}
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className={styles.iconBtn}
                        disabled={running || slots.length <= 2}
                        title="Remove model from queue"
                        onClick={() => removeSlot(idx)}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* ── Quality Judge Configuration ── */}
            <div className={styles.judgeConfigBar}>
              <span className={styles.judgeConfigLabel}>
                <Icon name="scale" size={14} />
                <span>Quality Judge</span>
              </span>

              <select
                aria-label="Quality judge provider"
                className={styles.slotProvider}
                disabled={running || judgeRunning}
                value={judgeSource.provider}
                onChange={(e) => {
                  const p = e.target.value as ProviderId;
                  const pCat = modelsForProvider(p);
                  onJudgeSourceChange((prev) => ({
                    ...prev,
                    provider: p,
                    baseUrl: p === "lmstudio" ? lmStudioBaseUrl : "",
                    model:
                      p === "lmstudio"
                        ? loadedLmIds[0] || pCat[0]?.id || ""
                        : pCat[0]?.id || PROVIDER_META[p].defaultModel,
                  }));
                  if (p !== "lmstudio" && pCat.length === 0) {
                    onScanProvider(p);
                  }
                }}
              >
                {(Object.keys(PROVIDER_META) as ProviderId[]).map((pid) => (
                  <option key={pid} value={pid}>
                    {PROVIDER_META[pid].shortName}
                  </option>
                ))}
              </select>

              {judgeCatalog.length > 0 ? (
                <select
                  aria-label="Quality judge model"
                  className={styles.slotModelSelect}
                  style={{ minWidth: 210, maxWidth: 280 }}
                  disabled={running || judgeRunning}
                  value={judgeSource.model || ""}
                  onChange={(e) =>
                    onJudgeSourceChange((prev) => ({ ...prev, model: e.target.value }))
                  }
                >
                  {!judgeSource.model && <option value="">Select judge model…</option>}
                  {judgeSource.model &&
                    !judgeCatalog.some((m) => m.id === judgeSource.model) && (
                      <option value={judgeSource.model}>
                        {displayModelName(judgeSource.model)}
                      </option>
                    )}
                  {judgeCatalog.map((m) => {
                    const loaded =
                      judgeSource.provider === "lmstudio" &&
                      lmStudioHasLoadState &&
                      isLoadedModelId(m.id, loadedLmIds);
                    return (
                      <option key={m.id} value={m.id}>
                        {loaded ? `● ${displayModelName(m.id)}` : displayModelName(m.id)}
                      </option>
                    );
                  })}
                </select>
              ) : (
                <input
                  type="text"
                  aria-label="Quality judge model"
                  className={styles.slotModelInput}
                  style={{ minWidth: 210, maxWidth: 280 }}
                  disabled={running || judgeRunning}
                  placeholder={PROVIDER_META[judgeSource.provider].defaultModel || "Judge model id"}
                  value={judgeSource.model}
                  onChange={(e) =>
                    onJudgeSourceChange((prev) => ({ ...prev, model: e.target.value }))
                  }
                />
              )}

              <input
                type="text"
                aria-label="Judging focus"
                className={styles.judgeCriteriaInput}
                disabled={running || judgeRunning}
                placeholder="Optional judging focus (e.g. reasoning rigor, completeness, code accuracy)…"
                value={judgeCriteria}
                onChange={(e) => onJudgeCriteriaChange(e.target.value)}
              />

              <label className={styles.checkboxLabel}>
                <input
                  type="checkbox"
                  checked={autoJudge}
                  disabled={running}
                  onChange={(e) => onAutoJudgeChange(e.target.checked)}
                />
                <span>Auto-judge when done</span>
              </label>
            </div>

            <div className={styles.infoStrip}>
              <span>
                Models run <strong>strictly in serial</strong> (1 at a time) so LM Studio can swap
                weights cleanly without VRAM contention.
                {duplicateModels.length > 0 && (
                  <strong style={{ color: "var(--warn)", marginLeft: 8 }}>
                    Duplicate in queue: {duplicateModels.join(", ")}
                  </strong>
                )}
              </span>
              <button
                type="button"
                className={`${styles.smallBtn} ${!fastMode ? styles.smallBtnAccent : ""}`}
                disabled={running}
                onClick={() => onFastModeChange(!fastMode)}
                title="Toggle Thinking mode to capture full reasoning traces for the Judge"
              >
                <Icon name={fastMode ? "zap" : "brain"} size={13} />
                <span>
                  {fastMode
                    ? "Fast Mode (click to enable Thinking traces)"
                    : "Thinking Mode ON (capturing reasoning depth)"}
                </span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* ── Live Serial Progress Banner ── */}
      {(running || judgeRunning) && latestRun && (
        <div className={styles.progressBanner} role="status" aria-live="polite">
          <div className={styles.progressTop}>
            <span className={styles.progressTitle}>
              <span className={styles.pulseDot} />
              {suiteProgress && (
                <span className={styles.elapsedPill}>
                  Suite {suiteProgress.current}/{suiteProgress.total}
                </span>
              )}
              <span>
                {judgeRunning
                  ? `Quality Judge evaluating ${latestRun.results.filter((r) => r.status === "done").length} responses (${displayModelName(judgeSource.model) || judgeSource.provider})…`
                  : `Serial Step ${Math.min(activeSlotIndex + 1, latestRun.results.length)} of ${latestRun.results.length} · Running ${displayModelName(latestRun.results[activeSlotIndex]?.model || "") || "model"}…`}
              </span>
              <span className={styles.elapsedPill}>
                {fmtBenchMs(stepElapsedMs)}
              </span>
            </span>
            <button type="button" className={styles.smallBtn} onClick={onStop}>
              <Icon name="stop" size={12} />
              <span>Stop</span>
            </button>
          </div>
          <div className={styles.pipelineRow}>
            {latestRun.results.map((r) => (
              <span
                key={r.slotId}
                className={`${styles.pipeStep} ${
                  r.status === "running"
                    ? styles.pipeRunning
                    : r.status === "done"
                      ? styles.pipeDone
                      : r.status === "error"
                        ? styles.pipeError
                        : ""
                }`}
              >
                <span>#{r.order}</span>
                <span>{displayModelName(r.model) || "model"}</span>
                <span>
                  {r.status === "done"
                    ? `✓ ${fmtBenchMs(r.latencyMs)}`
                    : r.status === "running"
                      ? "● running"
                      : r.status === "error"
                        ? "! err"
                        : "○ queued"}
                </span>
              </span>
            ))}
            <span
              className={`${styles.pipeStep} ${
                latestRun.judge?.status === "running"
                  ? styles.pipeRunning
                  : latestRun.judge?.status === "done"
                    ? styles.pipeDone
                    : latestRun.judge?.status === "error"
                      ? styles.pipeError
                      : ""
              }`}
            >
              <Icon name="scale" size={11} />
              <span>
                Judge{" "}
                {latestRun.judge?.status === "running"
                  ? "● evaluating"
                  : latestRun.judge?.status === "done"
                    ? "✓ done"
                    : "○ queued"}
              </span>
            </span>
          </div>
        </div>
      )}

      {/* ── Empty State with Starter Prompts ── */}
      {runs.length === 0 && (
        <div className={styles.runBlock}>
          <div className={styles.runKicker}>Ready for Serial Benchmark</div>
          <div className={styles.setupSub}>
            Ask one question in the composer below. MattChat will query each of your{" "}
            <strong>{slots.length} models</strong> in serial, record total time, TTFT, throughput,
            and thinking depth, format the results side-by-side, and have your{" "}
            <strong>Quality Judge</strong> score time vs. quality and comprehensiveness.
          </div>
          <div className={styles.starterRow}>
            {STARTERS.map((s) => (
              <button
                key={s}
                type="button"
                className={styles.starterChip}
                disabled={running}
                onClick={() => onPickStarter(s)}
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Cross-Run Model Leaderboard (appears automatically with 2+ runs) ── */}
      {leaderboard.length > 0 && (
        <section className={styles.leaderboardCard} aria-label="Cross-Run Model Leaderboard">
          <div className={styles.leaderboardHead}>
            <div className={styles.setupTitleWrap}>
              <span className={styles.serialBadge}>Leaderboard · {runs.length} Runs</span>
              <div>
                <div className={styles.setupTitle}>Cross-Run Model Leaderboard</div>
                <div className={styles.setupSub}>
                  Aggregated across all {runs.length} saved benchmark runs · ranked by Judge Score, Wins, Pass Rate &amp; Throughput
                </div>
              </div>
            </div>
            <div className={styles.runHeaderActions}>
              <button
                type="button"
                className={styles.smallBtn}
                disabled={running}
                onClick={() => void handleCopyLeaderboard()}
                title="Copy ranked Cross-Run Model Leaderboard as Markdown table"
              >
                <Icon name={leaderboardCopied ? "check" : "copy"} size={13} />
                <span>{leaderboardCopied ? "Copied MD" : "Copy Leaderboard"}</span>
              </button>
              <button
                type="button"
                className={styles.smallBtn}
                disabled={running}
                onClick={handleDownloadLeaderboardHtml}
                title="Download standalone dark-mode HTML Leaderboard + Pareto Chart report"
              >
                <Icon name="file" size={13} />
                <span>HTML Report</span>
              </button>
              <button
                type="button"
                className={styles.smallBtn}
                disabled={running}
                onClick={onExportAllCsv}
                title="Export telemetry from all saved benchmark runs into one CSV file"
              >
                <Icon name="download" size={13} />
                <span>Export All CSV</span>
              </button>
            </div>
          </div>
          <div className={styles.tableWrap}>
            <table className={styles.compTable} aria-label="Cross-run aggregated model metrics">
              <thead>
                <tr>
                  <th>Rank</th>
                  <th>Model</th>
                  <th>Judge Avg</th>
                  <th>Wins</th>
                  <th>Pass Rate</th>
                  <th>Avg Time</th>
                  <th>Avg TTFT</th>
                  <th>Avg Speed</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.map((row, idx) => (
                  <tr key={row.key}>
                    <td style={{ fontFamily: "var(--font-mono)", fontWeight: 700 }}>
                      {idx === 0 ? "★ #1" : `#${idx + 1}`}
                    </td>
                    <td>
                      <div className={styles.modelCell}>
                        <span className={styles.modelCellName}>{row.displayName}</span>
                        <div className={styles.badgeRow}>
                          <span className={styles.provPill}>
                            {PROVIDER_META[row.provider]?.shortName || row.provider}
                          </span>
                          <span className={styles.provPill}>
                            {row.completed}/{row.runs} runs
                          </span>
                        </div>
                      </div>
                    </td>
                    <td>
                      {row.avgJudgePct != null ? (
                        <span className={`${styles.hlBadge} ${idx === 0 ? styles.hlBadgeGreen : styles.hlBadgeBlue}`}>
                          {row.avgJudgePct.toFixed(1)}%
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>{row.judgeWins > 0 ? `${row.judgeWins} 🏆` : "—"}</td>
                    <td>{row.passRate}%</td>
                    <td>{fmtBenchMs(row.avgLatencyMs)}</td>
                    <td>{fmtBenchMs(row.avgTtftMs)}</td>
                    <td>{fmtBenchTps(row.avgTps)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {paretoPlot && (
            <div className={styles.paretoWrap}>
              <div className={styles.paretoMeta}>
                <span>
                  Pareto Frontier · Speed (tok/s) vs. {paretoPlot.yAxisLabel}
                </span>
                <span>
                  ★ Optimal ({paretoPlot.frontier.map((f) => f.displayName).join(", ")})
                </span>
              </div>
              <svg
                className={styles.paretoSvg}
                viewBox="0 0 640 190"
                role="img"
                aria-label={`Speed vs ${paretoPlot.yAxisLabel} Pareto frontier chart`}
              >
                {/* Gridlines */}
                {[0, 25, 50, 75, 100].map((pct) => {
                  const y = 155 - (pct / 100) * 130;
                  return (
                    <g key={pct}>
                      <line x1="48" y1={y} x2="615" y2={y} stroke="var(--border)" strokeDasharray="3 3" strokeWidth="1" />
                      <text x="42" y={y + 4} textAnchor="end" fontSize="10" fill="var(--text-muted)">
                        {pct}%
                      </text>
                    </g>
                  );
                })}
                {/* Axis labels */}
                <text x="330" y="182" textAnchor="middle" fontSize="10" fill="var(--text-muted)">
                  Throughput ({paretoPlot.minTps.toFixed(0)} → {paretoPlot.maxTps.toFixed(0)} tok/s)
                </text>
                {/* Pareto Frontier Polyline */}
                {paretoPlot.frontier.length >= 2 && (
                  <polyline
                    fill="none"
                    stroke="var(--success)"
                    strokeWidth="2"
                    strokeDasharray="5 3"
                    points={paretoPlot.frontier
                      .map((p) => {
                        const cx = 62 + (p.xPct / 100) * 535;
                        const cy = 155 - (p.yPct / 100) * 130;
                        return `${cx.toFixed(1)},${cy.toFixed(1)}`;
                      })
                      .join(" ")}
                  />
                )}
                {/* Model Scatter Points */}
                {paretoPlot.points.map((p) => {
                  const cx = 62 + (p.xPct / 100) * 535;
                  const cy = 155 - (p.yPct / 100) * 130;
                  return (
                    <g key={p.key}>
                      <circle
                        cx={cx}
                        cy={cy}
                        r={p.isPareto ? 6 : 4.5}
                        fill={p.isPareto ? "var(--success)" : "var(--b)"}
                        stroke="var(--bg)"
                        strokeWidth="1.5"
                      >
                        <title>
                          {p.displayName}: {p.tps.toFixed(1)} tok/s · {p.qualityPct.toFixed(1)}% ({p.isPareto ? "Pareto Optimal" : "Dominated"})
                        </title>
                      </circle>
                      <text
                        x={cx + (cx > 500 ? -8 : 8)}
                        y={cy + 3}
                        textAnchor={cx > 500 ? "end" : "start"}
                        fontSize="10.5"
                        fontWeight={p.isPareto ? 700 : 500}
                        fill={p.isPareto ? "var(--text)" : "var(--text-muted)"}
                      >
                        {p.isPareto ? `★ ${p.displayName}` : p.displayName}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          )}
        </section>
      )}

      {/* ── Non-Destructive Undo Banner for Deleted Run ── */}
      {deletedUndo && (
        <div className={styles.runsFilterBar} role="status" aria-live="polite">
          <span className={styles.setupSub} style={{ flex: 1 }}>
            Deleted benchmark run <strong>“{deletedUndo.run.prompt.slice(0, 64)}{deletedUndo.run.prompt.length > 64 ? "…" : ""}”</strong>.
          </span>
          <button
            type="button"
            className={`${styles.smallBtn} ${styles.smallBtnAccent}`}
            onClick={() => {
              if (undoTimerRef.current != null) window.clearTimeout(undoTimerRef.current);
              onRestoreRun(deletedUndo.run, deletedUndo.index);
              setDeletedUndo(null);
            }}
          >
            <Icon name="retry" size={13} />
            <span>Undo Delete</span>
          </button>
          <button
            type="button"
            className={styles.smallBtn}
            onClick={() => {
              if (undoTimerRef.current != null) window.clearTimeout(undoTimerRef.current);
              setDeletedUndo(null);
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ── Completed & Active Benchmark Runs (newest first) ── */}
      {(runs.length > 0 || importNotice) && (
        <div className={styles.runsFilterBar}>
          <input
            type="search"
            aria-label="Filter benchmark runs"
            className={styles.runsFilterInput}
            placeholder="Filter runs by prompt, model, or provider…"
            value={runFilter}
            onChange={(e) => setRunFilter(e.target.value)}
          />
          <span className={styles.setupSub}>
            Showing {visibleRuns.length} of {runs.length} run{runs.length === 1 ? "" : "s"}
          </span>
          {runFilter.trim() && (
            <button
              type="button"
              className={styles.smallBtn}
              onClick={() => setRunFilter("")}
            >
              Clear Filter
            </button>
          )}
          {runs.length > 0 && (
            <button
              type="button"
              className={styles.smallBtn}
              disabled={running}
              onClick={onExportRunsJson}
              title="Download all saved benchmark runs as a portable JSON bundle"
            >
              <Icon name="download" size={13} />
              <span>Export JSON</span>
            </button>
          )}
          {importNotice && (
            <span className={styles.elapsedPill} role="status">
              {importNotice}
            </span>
          )}
        </div>
      )}

      {runs.length > 0 && visibleRuns.length === 0 && (
        <div className={styles.runBlock}>
          <div className={styles.setupSub}>
            No benchmark runs match <strong>“{runFilter.trim()}”</strong>.{" "}
            <button
              type="button"
              className={styles.smallBtn}
              style={{ marginLeft: 8 }}
              onClick={() => setRunFilter("")}
            >
              Clear Filter
            </button>
          </div>
        </div>
      )}

      {visibleRuns.map((run) => {
        const highlights = computeBenchHighlights(run.results);
        const maxTime = Math.max(...run.results.map((r) => r.latencyMs ?? 0), 1);
        const maxTps = Math.max(...run.results.map((r) => r.tokensPerSec ?? 0), 1);
        const completedCount = run.results.filter(
          (r) => r.status === "done" && r.text.trim()
        ).length;
        const activeTab = activeTabByRun[run.id] ?? 0;
        const judgeSummaryTop =
          run.judge?.status === "done"
            ? parseBenchJudgeSummary(run.judge.content)
            : null;
        const baselineSlot = (() => {
          const doneSlots = run.results.filter((x) => x.status === "done" && x.text.trim());
          if (doneSlots.length < 2) return null;
          if (judgeSummaryTop?.topModel) {
            const norm = (s: string) =>
              (displayModelName(s) || s).toLowerCase().replace(/[^a-z0-9]+/g, "");
            const targetNorm = norm(judgeSummaryTop.topModel);
            const matched = doneSlots.find((x) => {
              const xn = norm(x.model);
              return xn === targetNorm || xn.includes(targetNorm) || targetNorm.includes(xn);
            });
            if (matched) return matched;
          }
          return doneSlots[0];
        })();

        return (
          <article key={run.id} className={styles.runBlock}>
            {/* Run Header */}
            <div className={styles.runHeader}>
              <div className={styles.runPromptWrap}>
                <span className={styles.runKicker}>
                  Serial Benchmark · {run.results.length} Models ·{" "}
                  {run.fastMode ? "Fast Mode" : "Thinking Enabled"}
                </span>
                <div className={styles.runPrompt}>{run.prompt}</div>
              </div>
              <div className={styles.runHeaderActions}>
                <button
                  type="button"
                  className={styles.smallBtn}
                  disabled={running || judgeRunning || !run.prompt.trim()}
                  onClick={() => onRerunPrompt(run.prompt)}
                  title="Re-run this exact prompt against the current model queue"
                >
                  <Icon name="retry" size={13} />
                  <span>Re-run</span>
                </button>
                <button
                  type="button"
                  className={`${styles.smallBtn} ${styles.smallBtnAccent}`}
                  disabled={running || judgeRunning || completedCount < 1}
                  onClick={() => onRunJudge(run.id)}
                  title="Have the Quality Judge assess time, thinking depth, quality, and comprehensiveness"
                >
                  <Icon name="scale" size={13} />
                  <span>
                    {judgeRunning && run.judge?.status === "running"
                      ? "Judging…"
                      : run.judge?.status === "done"
                        ? "Re-run Quality Judge"
                        : "Run Quality Judge"}
                  </span>
                </button>
                <button
                  type="button"
                  className={styles.smallBtn}
                  disabled={running}
                  onClick={async () => {
                    const ok = await onCopyRun(run.id);
                    if (ok) {
                      setCopiedRunId(run.id);
                      window.setTimeout(() => {
                        setCopiedRunId((cur) => (cur === run.id ? null : cur));
                      }, 1800);
                    }
                  }}
                  title="Copy full Comparative Report Markdown to clipboard"
                >
                  <Icon name={copiedRunId === run.id ? "check" : "copy"} size={13} />
                  <span>{copiedRunId === run.id ? "Copied" : "Copy Report"}</span>
                </button>
                <button
                  type="button"
                  className={styles.smallBtn}
                  disabled={running}
                  onClick={() => onExportRun(run.id)}
                  title="Download comparative telemetry, AI Judge assessment, and all model responses as Markdown"
                >
                  <Icon name="file" size={13} />
                  <span>Report .md</span>
                </button>
                <button
                  type="button"
                  className={styles.smallBtn}
                  disabled={running}
                  onClick={() => onExportCsv(run.id)}
                  title="Download comparative telemetry metrics as CSV"
                >
                  <Icon name="download" size={13} />
                  <span>CSV</span>
                </button>
                <button
                  type="button"
                  className={styles.smallBtn}
                  disabled={running || judgeRunning}
                  onClick={() => handleDeleteWithUndo(run.id)}
                  title="Delete this benchmark run (with Undo)"
                  aria-label="Delete this benchmark run"
                >
                  <Icon name="trash" size={13} />
                </button>
              </div>
            </div>

            {/* Comparative Telemetry Matrix */}
            {(() => {
              const sortState = sortByRun[run.id] || { key: "order" as BenchSortKey, dir: "asc" as BenchSortDir };
              const sortedResults = sortBenchResults(run.results, sortState.key, sortState.dir);
              const renderSortTh = (label: string, key: BenchSortKey) => {
                const active = sortState.key === key;
                return (
                  <th
                    aria-sort={
                      active ? (sortState.dir === "asc" ? "ascending" : "descending") : "none"
                    }
                  >
                    <button
                      type="button"
                      className={`${styles.sortThBtn} ${active ? styles.sortThActive : ""}`}
                      onClick={() => toggleSort(run.id, key)}
                      title={`Sort by ${label}`}
                    >
                      <span>{label}</span>
                      {active && <span>{sortState.dir === "asc" ? "▲" : "▼"}</span>}
                    </button>
                  </th>
                );
              };
              return (
            <div className={styles.tableWrap}>
              <table className={styles.compTable} aria-label="Comparative model telemetry">
                <thead>
                  <tr>
                    {renderSortTh("#", "order")}
                    <th>Model</th>
                    {renderSortTh("Total Time", "latencyMs")}
                    {renderSortTh("TTFT", "ttftMs")}
                    {renderSortTh("Speed", "tokensPerSec")}
                    {renderSortTh("Thinking", "thinkingTokens")}
                    {renderSortTh("Output", "outTokens")}
                    {renderSortTh("Words", "wordCount")}
                  </tr>
                </thead>
                <tbody>
                  {sortedResults.map((r) => {
                    const timePct =
                      r.latencyMs != null
                        ? Math.max(4, Math.round((r.latencyMs / maxTime) * 100))
                        : 0;
                    const tpsPct =
                      r.tokensPerSec != null && r.tokensPerSec > 0
                        ? Math.max(4, Math.round((r.tokensPerSec / maxTps) * 100))
                        : 0;
                    return (
                      <tr key={r.slotId}>
                        <td style={{ fontFamily: "var(--font-mono)", fontWeight: 700 }}>
                          #{r.order}
                        </td>
                        <td>
                          <div className={styles.modelCell}>
                            <span className={styles.modelCellName}>
                              {displayModelName(r.model) || r.model}
                            </span>
                            <div className={styles.badgeRow}>
                              <span className={styles.provPill}>
                                {PROVIDER_META[r.provider]?.shortName || r.provider}
                              </span>
                              {highlights.fastestTotalId === r.slotId && (
                                <span className={`${styles.hlBadge} ${styles.hlBadgeGreen}`}>
                                  Fastest
                                </span>
                              )}
                              {highlights.highestTpsId === r.slotId && (
                                <span className={`${styles.hlBadge} ${styles.hlBadgeBlue}`}>
                                  Peak tok/s
                                </span>
                              )}
                              {highlights.deepestThinkingId === r.slotId && (
                                <span className={styles.hlBadge}>Deepest Think</span>
                              )}
                              {highlights.mostComprehensiveId === r.slotId && (
                                <span className={styles.hlBadge}>Most Detailed</span>
                              )}
                            </div>
                          </div>
                        </td>
                        <td>
                          <div className={styles.barCell}>
                            <span>
                              {r.status === "running"
                                ? "Running…"
                                : r.status === "queued"
                                  ? "Queued"
                                  : r.status === "error"
                                    ? "Error"
                                    : fmtBenchMs(r.latencyMs)}
                            </span>
                            {timePct > 0 && (
                              <div className={styles.miniBarTrack}>
                                <div
                                  className={styles.miniBarTime}
                                  style={{ width: `${timePct}%` }}
                                />
                              </div>
                            )}
                          </div>
                        </td>
                        <td>{fmtBenchMs(r.answerTtftMs ?? r.ttftMs)}</td>
                        <td>
                          <div className={styles.barCell}>
                            <span>{fmtBenchTps(r.tokensPerSec)}</span>
                            {tpsPct > 0 && (
                              <div className={styles.miniBarTrack}>
                                <div
                                  className={styles.miniBarSpeed}
                                  style={{ width: `${tpsPct}%` }}
                                />
                              </div>
                            )}
                          </div>
                        </td>
                        <td>
                          {r.thinkingTokens != null && r.thinkingTokens > 0
                            ? `${fmtBenchTok(r.thinkingTokens)} tok`
                            : "—"}
                        </td>
                        <td>
                          {r.outTokens != null ? `${fmtBenchTok(r.outTokens)} tok` : "—"}
                        </td>
                        <td>{r.wordCount > 0 ? r.wordCount.toLocaleString() : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
              );
            })()}

            {/* AI Quality Judge Assessment (prominent right under telemetry matrix!) */}
            {run.judge && (() => {
              const judgeSummary =
                run.judge.status === "done"
                  ? parseBenchJudgeSummary(run.judge.content)
                  : null;
              return (
              <section className={styles.judgeCard} aria-label="AI Quality Judge Assessment">
                <div className={styles.judgeHead}>
                  <div className={styles.judgeTitleGroup}>
                    <span className={styles.judgeBadge}>
                      <Icon name="scale" size={12} />
                      <span>Quality Judge</span>
                    </span>
                    <strong>Comparative Assessment (Time · Thinking · Quality · Depth)</strong>
                    <span className={styles.metricPill}>
                      {displayModelName(run.judge.model) || run.judge.provider}
                    </span>
                  </div>
                  {run.judge.timing?.durationMs != null && (
                    <span className={styles.metricPill}>
                      {fmtBenchMs(run.judge.timing.durationMs)}
                    </span>
                  )}
                </div>

                {judgeSummary && (
                  <div className={styles.judgeScoreBanner} aria-label="Judge Scorecard Summary">
                    <span className={styles.judgeWinnerPill}>
                      <Icon name="sparkles" size={12} />
                      <span>
                        Top Ranked: {judgeSummary.topModel} ({judgeSummary.topScore}/{judgeSummary.maxScore})
                      </span>
                    </span>
                    {judgeSummary.rows.map((row) => (
                      <span key={row.model} className={styles.judgeScoreChip}>
                        <span>{row.model}</span>
                        <strong>
                          {row.overall}/{row.maxScore}
                        </strong>
                      </span>
                    ))}
                  </div>
                )}

                {run.judge.error ? (
                  <ErrorCard
                    model={displayModelName(run.judge.model) || run.judge.provider}
                    error={run.judge.error}
                    durationMs={run.judge.timing?.durationMs}
                    onRetry={() => onRunJudge(run.id)}
                    disabled={running || judgeRunning}
                  />
                ) : (
                  <>
                    <ThinkingBlock
                      thinking={run.judge.thinking || ""}
                      active={Boolean(run.judge.thinkingActive)}
                      defaultOpen={Boolean(run.judge.thinkingActive)}
                    />
                    <CopyBox
                      text={run.judge.content || ""}
                      label="AI Quality Judge Assessment"
                      markdown
                      frameless
                      streaming={run.judge.status === "running"}
                      placeholder={
                        run.judge.thinkingActive
                          ? "Quality Judge reasoning…"
                          : "Evaluating comparative responses…"
                      }
                    />
                  </>
                )}
                <TimingStrip timing={run.judge.timing} />
              </section>
              );
            })()}

            {/* Response Comparison View Switcher */}
            <div className={styles.viewBar}>
              <span className={styles.viewBarTitle}>
                Formatted Model Responses ({completedCount}/{run.results.length} complete)
              </span>
              <div className={styles.segmented} role="group" aria-label="Response layout">
                <button
                  type="button"
                  className={`${styles.segBtn} ${viewMode === "grid" ? styles.segBtnActive : ""}`}
                  onClick={() => setViewMode("grid")}
                >
                  2×2 Grid
                </button>
                <button
                  type="button"
                  className={`${styles.segBtn} ${viewMode === "stack" ? styles.segBtnActive : ""}`}
                  onClick={() => setViewMode("stack")}
                >
                  Full Width
                </button>
                <button
                  type="button"
                  className={`${styles.segBtn} ${viewMode === "tabs" ? styles.segBtnActive : ""}`}
                  onClick={() => setViewMode("tabs")}
                >
                  Tabbed
                </button>
              </div>
            </div>

            {viewMode === "tabs" && (
              <div className={styles.tabRow} role="tablist">
                {run.results.map((r, idx) => (
                  <button
                    key={r.slotId}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === idx}
                    className={`${styles.tabBtn} ${
                      activeTab === idx ? styles.tabBtnActive : ""
                    }`}
                    onClick={() =>
                      setActiveTabByRun((prev) => ({ ...prev, [run.id]: idx }))
                    }
                  >
                    <span>#{r.order}</span>
                    <span>{displayModelName(r.model) || r.model}</span>
                    <span className={styles.provPill}>{fmtBenchMs(r.latencyMs)}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Model Response Cards */}
            <div className={viewMode === "grid" ? styles.cardsGrid : styles.cardsStack}>
              {(viewMode === "tabs"
                ? [run.results[activeTab] || run.results[0]].filter(Boolean)
                : run.results
              ).map((r) => (
                <section
                  key={r.slotId}
                  className={`${styles.modelCard} ${
                    r.status === "running" ? styles.modelCardRunning : ""
                  }`}
                >
                  <div className={styles.modelCardHead}>
                    <div className={styles.modelCardTitleGroup}>
                      <span className={styles.slotOrder}>#{r.order}</span>
                      <span className={styles.modelCardName}>
                        {displayModelName(r.model) || r.model}
                      </span>
                      <span className={styles.provPill}>
                        {PROVIDER_META[r.provider]?.shortName || r.provider}
                      </span>
                    </div>
                    <div className={styles.metricPills}>
                      {r.latencyMs != null && (
                        <span className={styles.metricPill}>{fmtBenchMs(r.latencyMs)}</span>
                      )}
                      {r.tokensPerSec != null && r.tokensPerSec > 0 && (
                        <span className={styles.metricPill}>{fmtBenchTps(r.tokensPerSec)}</span>
                      )}
                      {(r.thinkingTokens ?? 0) > 0 && (
                        <span className={styles.metricPill}>
                          Think {fmtBenchTok(r.thinkingTokens)}
                        </span>
                      )}
                      {r.wordCount > 0 && (
                        <span className={styles.metricPill}>
                          {r.wordCount.toLocaleString()}w
                        </span>
                      )}
                      {baselineSlot &&
                        baselineSlot.slotId !== r.slotId &&
                        r.status === "done" &&
                        r.text.trim() && (() => {
                          const diffKey = `${run.id}:${r.slotId}`;
                          const diffOpen = Boolean(diffOpenByKey[diffKey]);
                          const baseName = displayModelName(baselineSlot.model) || `#${baselineSlot.order}`;
                          return (
                            <button
                              type="button"
                              className={`${styles.smallBtn} ${diffOpen ? styles.smallBtnAccent : ""}`}
                              onClick={() =>
                                setDiffOpenByKey((prev) => ({
                                  ...prev,
                                  [diffKey]: !prev[diffKey],
                                }))
                              }
                              title={`Compare line-by-line diff against ${baseName}`}
                            >
                              {diffOpen ? "Hide Diff" : `Diff vs ${baseName}`}
                            </button>
                          );
                        })()}
                    </div>
                  </div>

                  {baselineSlot &&
                    baselineSlot.slotId !== r.slotId &&
                    Boolean(diffOpenByKey[`${run.id}:${r.slotId}`]) &&
                    r.status === "done" &&
                    r.text.trim() && (() => {
                      const diff = computeTextDiff(baselineSlot.text, r.text);
                      const baseName = displayModelName(baselineSlot.model) || `#${baselineSlot.order}`;
                      return (
                        <div className={styles.diffBox} aria-label={`Diff against ${baseName}`}>
                          <div className={styles.diffHeader}>
                            <span>
                              Line Diff vs <strong>{baseName}</strong>
                            </span>
                            <span className={styles.diffStats}>
                              <span>{diff.similarityPct}% match</span>
                              <span className={styles.diffStatAdd}>+{diff.addedCount}</span>
                              <span className={styles.diffStatRem}>-{diff.removedCount}</span>
                            </span>
                          </div>
                          <div className={styles.diffLines}>
                            {diff.lines.slice(0, 180).map((dl, idx) => (
                              <div
                                key={idx}
                                className={`${styles.diffLine} ${
                                  dl.kind === "added"
                                    ? styles.diffLineAdd
                                    : dl.kind === "removed"
                                      ? styles.diffLineRem
                                      : ""
                                }`}
                              >
                                <span className={styles.diffGutter}>
                                  {dl.kind === "added" ? "+" : dl.kind === "removed" ? "-" : " "}
                                </span>
                                <span>{dl.text || " "}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })()}

                  {r.status === "queued" ? (
                    <div className={styles.queuedNote}>
                      Waiting in serial queue (runs after #{r.order - 1})…
                    </div>
                  ) : r.status === "skipped" ? (
                    <div className={styles.queuedNote}>
                      <div>Skipped (run stopped early).</div>
                      <button
                        type="button"
                        className={styles.smallBtn}
                        style={{ marginTop: 8 }}
                        disabled={running || judgeRunning}
                        onClick={() => onRetrySlot(run.id, r.order - 1)}
                      >
                        <Icon name="retry" size={12} />
                        <span>Run this model</span>
                      </button>
                    </div>
                  ) : r.error ? (
                    <ErrorCard
                      model={displayModelName(r.model) || r.model}
                      error={r.error}
                      durationMs={r.latencyMs}
                      onRetry={() => onRetrySlot(run.id, r.order - 1)}
                      disabled={running || judgeRunning}
                    />
                  ) : (
                    <>
                      <ThinkingBlock
                        thinking={r.thinking || ""}
                        active={Boolean(r.thinkingActive)}
                        defaultOpen={Boolean(r.thinkingActive)}
                      />
                      <CopyBox
                        text={r.text || ""}
                        label={`#${r.order} · ${displayModelName(r.model) || r.model}`}
                        markdown
                        frameless
                        streaming={r.status === "running"}
                        placeholder={
                          r.thinkingActive
                            ? "Model is thinking…"
                            : r.status === "running"
                              ? "Loading model & streaming response…"
                              : "No output"
                        }
                      />
                    </>
                  )}
                  <TimingStrip
                    timing={r.timing}
                    tokensPerSec={r.tokensPerSec ?? undefined}
                    outTokens={r.outTokens ?? undefined}
                  />
                </section>
              ))}
            </div>
          </article>
        );
      })}
    </div>
  );
}
