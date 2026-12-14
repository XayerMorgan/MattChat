"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/Icon";
import { useDialog } from "@/lib/useDialog";
import {
  describeCustomBaseUrl,
  describeLmStudioBaseUrl,
  normalizeOpenAIBaseUrl,
} from "@/lib/providers";
import styles from "./KeyManager.module.css";

type KeySlotPublic = {
  id: string;
  name: string;
  description: string;
  needsKey: boolean;
  docsUrl?: string;
  placeholder?: string;
  defaultBaseUrl?: string;
  configured: boolean;
  source: "env" | "file" | "none" | "default";
  maskedKey: string;
  baseUrl: string;
  updatedAt?: string;
  label?: string;
};

type Draft = {
  apiKey: string;
  baseUrl: string;
  label: string;
  dirty?: boolean;
};

type StorageInfo = {
  relativePath: string;
  exists: boolean;
  updatedAt?: string;
  gitignored: boolean;
  note: string;
};

type Props = {
  /** Controlled open (e.g. from top bar). When omitted, manages its own open state. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Render only the panel body (for modal). */
  panelOnly?: boolean;
  /** Fired when keys or configuration are updated. */
  onKeysUpdated?: () => void;
};

export function KeyManager({
  open: openProp,
  onOpenChange,
  panelOnly,
  onKeysUpdated,
}: Props) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = openProp ?? internalOpen;
  const setOpen = (v: boolean | ((prev: boolean) => boolean)) => {
    const next = typeof v === "function" ? v(open) : v;
    onOpenChange?.(next);
    if (openProp === undefined) setInternalOpen(next);
    if (!next) onKeysUpdated?.();
  };

  const [slots, setSlots] = useState<KeySlotPublic[]>([]);
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [status, setStatus] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [globalMsg, setGlobalMsg] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/keys", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load config");
      const list = (json.slots || []) as KeySlotPublic[];
      setSlots(list);
      if (json.storage) setStorage(json.storage as StorageInfo);
      setDrafts((prev) => {
        const next = { ...prev };
        for (const s of list) {
          const keepDirty = Boolean(next[s.id]?.dirty);
          if (!next[s.id] || !keepDirty) {
            next[s.id] = {
              apiKey: "",
              baseUrl: s.baseUrl || s.defaultBaseUrl || "",
              label: s.label || "",
              dirty: false,
            };
          } else if (!next[s.id].baseUrl) {
            next[s.id] = {
              ...next[s.id],
              baseUrl: s.baseUrl || s.defaultBaseUrl || "",
            };
          }
        }
        return next;
      });
    } catch (err) {
      setStatus({
        _: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const setDraft = (id: string, patch: Partial<Draft>) => {
    setDrafts((d) => ({
      ...d,
      [id]: {
        ...(d[id] || { apiKey: "", baseUrl: "", label: "", dirty: false }),
        ...patch,
        dirty: true,
      },
    }));
  };

  const handleInputKeyDown = (e: React.KeyboardEvent, id: string) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void save(id);
    }
  };

  const save = async (id: string, opts?: { clearKey?: boolean }) => {
    setBusyId(id);
    setStatus((s) => ({ ...s, [id]: "Saving…" }));
    try {
      const draft = drafts[id] || { apiKey: "", baseUrl: "", label: "" };
      const slotBefore = slots.find((s) => s.id === id);
      const res = await fetch("/api/keys", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          apiKey: opts?.clearKey ? undefined : draft.apiKey || undefined,
          clearKey: Boolean(opts?.clearKey),
          baseUrl: draft.baseUrl,
          label: draft.label,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Save failed");
      setDrafts((d) => ({
        ...d,
        [id]: {
          apiKey: "",
          baseUrl: d[id]?.baseUrl || "",
          label: d[id]?.label || "",
          dirty: false,
        },
      }));
      await load();
      onKeysUpdated?.();

      const hadKeyBefore =
        slotBefore?.source === "file" || slotBefore?.source === "env";
      const enteredNewKey = Boolean(draft.apiKey?.trim());
      const msg = opts?.clearKey
        ? "Key cleared (file updated)"
        : enteredNewKey || hadKeyBefore
          ? "Saved on this machine (gitignored)"
          : slotBefore?.needsKey
            ? "Base URL updated (no API key set)"
            : "Saved on this machine (gitignored)";

      setStatus((s) => ({
        ...s,
        [id]: msg,
      }));
    } catch (err) {
      setStatus((s) => ({
        ...s,
        [id]: err instanceof Error ? err.message : String(err),
      }));
      throw err;
    } finally {
      setBusyId(null);
    }
  };

  const saveAll = async () => {
    setGlobalMsg("Saving all providers…");
    try {
      const items = slots.map((s) => {
        const draft = drafts[s.id] || { apiKey: "", baseUrl: "", label: "" };
        return {
          id: s.id,
          apiKey: draft.apiKey || undefined,
          baseUrl: draft.baseUrl,
          label: draft.label,
        };
      });

      const res = await fetch("/api/keys", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Save all failed");

      setDrafts((d) => {
        const next = { ...d };
        for (const s of slots) {
          if (next[s.id]) {
            next[s.id] = {
              ...next[s.id],
              apiKey: "",
              dirty: false,
            };
          }
        }
        return next;
      });

      await load();
      onKeysUpdated?.();
      setGlobalMsg(
        `Saved provider configurations to ${
          storage?.relativePath || "config/api-keys.json"
        }.`
      );
    } catch (err) {
      setGlobalMsg(
        `Save all failed: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  };

  const test = async (id: string) => {
    setBusyId(id);
    setStatus((s) => ({ ...s, [id]: "Testing…" }));
    try {
      const draft = drafts[id];
      if (draft?.apiKey?.trim() || draft?.dirty) {
        await save(id);
      }
      const res = await fetch("/api/keys/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const json = await res.json();
      setStatus((s) => ({
        ...s,
        [id]: json.ok
          ? `✓ ${json.message} (${json.latencyMs}ms)`
          : `✗ ${json.message || json.error}`,
      }));
    } catch (err) {
      setStatus((s) => ({
        ...s,
        [id]: err instanceof Error ? err.message : String(err),
      }));
    } finally {
      setBusyId(null);
    }
  };

  const configuredCount = slots.filter((s) => s.configured).length;
  const dirtyCount = Object.values(drafts).filter((d) => d.dirty).length;

  const panel = (
    <div className={panelOnly ? styles.panelModal : styles.panel}>
      <div className={styles.intro}>
        <p>
          <strong>Grok (xAI), OpenAI, Gemini, LM Studio, Custom</strong> — paste
          keys and base URLs here. Saved on{" "}
          <strong>this machine only</strong> (
          <code>config/api-keys.json</code>, gitignored).
        </p>
        <p className={styles.storeLine}>
          Store:{" "}
          <code>{storage?.relativePath || "config/api-keys.json"}</code>
          {storage?.exists
            ? storage.updatedAt
              ? ` · updated ${new Date(storage.updatedAt).toLocaleString()}`
              : " · present"
            : " · not created yet (save once)"}
        </p>
        <p className={styles.storeLine}>
          Priority: <code>.env.local</code> overrides the file when set.
        </p>
      </div>

      <div className={styles.toolbar}>
        <button
          type="button"
          className={styles.primary}
          disabled={loading || busyId !== null}
          onClick={() => void saveAll()}
        >
          Save all
        </button>
        <button
          type="button"
          className={styles.secondary}
          disabled={loading || busyId !== null}
          onClick={() => void load()}
        >
          Reload
        </button>
      </div>
      {globalMsg && <p className={styles.msg}>{globalMsg}</p>}

      {loading && !slots.length && <p className={styles.msg}>Loading…</p>}
      {status._ && <p className={styles.err}>{status._}</p>}

      {slots.map((slot) => {
        const draft = drafts[slot.id] || {
          apiKey: "",
          baseUrl: "",
          label: "",
        };
        const busy = busyId === slot.id;

        return (
          <div
            key={slot.id}
            className={`${styles.card} ${draft.dirty ? styles.cardDirty : ""}`}
          >
            <div className={styles.cardHead}>
              <div>
                <div className={styles.name}>
                  {slot.name}
                  {draft.dirty ? (
                    <span className={styles.unsaved}> · unsaved</span>
                  ) : null}
                </div>
                <div className={styles.desc}>{slot.description}</div>
              </div>
              <span
                className={`${styles.pill} ${
                  slot.configured ? styles.pillOk : styles.pillBad
                }`}
              >
                {slot.source === "env"
                  ? "env"
                  : slot.source === "file"
                    ? "saved"
                    : slot.source === "default"
                      ? "local"
                      : "missing"}
              </span>
            </div>

            {slot.maskedKey && (
              <div className={styles.masked}>
                Active key: <code>{slot.maskedKey}</code>
                {slot.source === "env" ? " (from environment)" : ""}
              </div>
            )}

            <label className={styles.label}>
              API key
              <input
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={
                  slot.maskedKey
                    ? "•••• leave blank to keep current"
                    : slot.placeholder || "paste key"
                }
                value={draft.apiKey}
                onChange={(e) => setDraft(slot.id, { apiKey: e.target.value })}
                onKeyDown={(e) => handleInputKeyDown(e, slot.id)}
                disabled={busy}
              />
            </label>

            <label className={styles.label}>
              Base URL
              {(slot.id === "lmstudio" || slot.id === "custom") && (
                <span className={styles.subLabel}>
                  {" "}
                  ({slot.id === "lmstudio" ? "LM Studio server" : "OpenAI-compatible / CORS server"})
                </span>
              )}
              <input
                type="text"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder={
                  slot.id === "custom"
                    ? "http(s)://host:port/v1 (e.g. http://parley.doit.txstate.edu:1234/v1)"
                    : slot.defaultBaseUrl || "https://…/v1"
                }
                value={draft.baseUrl}
                onChange={(e) => setDraft(slot.id, { baseUrl: e.target.value })}
                onBlur={() => {
                  if (
                    (slot.id === "lmstudio" || slot.id === "custom") &&
                    draft.baseUrl.trim()
                  ) {
                    const n = normalizeOpenAIBaseUrl(draft.baseUrl);
                    if (n && n !== draft.baseUrl) {
                      setDraft(slot.id, { baseUrl: n });
                    }
                  }
                }}
                onKeyDown={(e) => handleInputKeyDown(e, slot.id)}
                aria-describedby={
                  slot.id === "lmstudio" || slot.id === "custom"
                    ? `key-base-url-hint-${slot.id}`
                    : undefined
                }
                disabled={busy}
              />
            </label>
            {(slot.id === "lmstudio" || slot.id === "custom") && (
              <div id={`key-base-url-hint-${slot.id}`} className={styles.urlHint}>
                {(() => {
                  const d =
                    slot.id === "lmstudio"
                      ? describeLmStudioBaseUrl(draft.baseUrl || "")
                      : describeCustomBaseUrl(draft.baseUrl || "");
                  return (
                    <>
                      {d.normalized && (
                        <span className={styles.urlNorm}>→ {d.normalized}</span>
                      )}
                      {d.tips.map((t, i) => (
                        <span key={`tip-${i}`} className={styles.urlTip}>
                          {t}
                        </span>
                      ))}
                    </>
                  );
                })()}
              </div>
            )}

            <label className={styles.label}>
              Label (optional)
              <input
                type="text"
                placeholder="e.g. work key"
                value={draft.label}
                onChange={(e) => setDraft(slot.id, { label: e.target.value })}
                onKeyDown={(e) => handleInputKeyDown(e, slot.id)}
                disabled={busy}
              />
            </label>

            <div className={styles.actions}>
              <button
                type="button"
                className={styles.primary}
                disabled={busy}
                onClick={() => void save(slot.id)}
              >
                Save
              </button>
              <button
                type="button"
                className={styles.secondary}
                disabled={busy}
                onClick={() => void test(slot.id)}
              >
                Test
              </button>
              {(slot.source === "file" || draft.apiKey) && (
                <button
                  type="button"
                  className={styles.danger}
                  disabled={busy}
                  onClick={() => void save(slot.id, { clearKey: true })}
                >
                  Clear key
                </button>
              )}
              {slot.docsUrl && (
                <a
                  className={styles.link}
                  href={slot.docsUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  Docs
                </a>
              )}
            </div>

            {status[slot.id] && (
              <p
                className={
                  status[slot.id].startsWith("✓")
                    ? styles.ok
                    : status[slot.id].startsWith("✗") ||
                        status[slot.id].toLowerCase().includes("fail")
                      ? styles.err
                      : styles.msg
                }
              >
                {status[slot.id]}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );

  const modalRef = useRef<HTMLDivElement>(null);
  useDialog({
    open: Boolean(panelOnly && open),
    onClose: () => setOpen(false),
    containerRef: modalRef,
  });

  if (panelOnly) {
    if (!open) return null;
    return (
      <div
        className={styles.modalBackdrop}
        role="dialog"
        aria-modal="true"
        aria-label="API keys and config"
        onClick={(e) => {
          if (e.target === e.currentTarget) setOpen(false);
        }}
      >
        <div ref={modalRef} className={styles.modal} tabIndex={-1}>
          <div className={styles.modalHead}>
            <div>
              <div className={styles.modalTitle}>API keys &amp; config</div>
              <div className={styles.modalSub}>
                Grok · OpenAI · Gemini · LM Studio · Custom
                {configuredCount
                  ? ` · ${configuredCount} configured`
                  : ""}
                {dirtyCount > 0 ? ` · ${dirtyCount} unsaved` : ""}
              </div>
            </div>
            <button
              type="button"
              className={styles.secondary}
              onClick={() => setOpen(false)}
            >
              Close
            </button>
          </div>
          {panel}
        </div>
      </div>
    );
  }

  return (
    <div className={styles.wrap}>
      <button
        type="button"
        className={styles.headerBtn}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        <span>API keys &amp; config</span>
        <span className={styles.badge}>
          {slots.length ? `${configuredCount}/${slots.length}` : "…"}
          {dirtyCount > 0 ? ` · ${dirtyCount} unsaved` : ""}
        </span>
        <span className={styles.chev}>{open ? "▾" : "▸"}</span>
      </button>
      {open && panel}
    </div>
  );
}

/** Compact icon button for the main top bar */
export function ApiKeysButton({
  configuredCount,
  onClick,
}: {
  configuredCount?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={styles.topBarBtn}
      onClick={onClick}
      title="API keys & hosts"
      aria-label={
        typeof configuredCount === "number"
          ? `API keys and hosts (${configuredCount} configured)`
          : "API keys and hosts"
      }
    >
      <Icon name="gear" size={16} />
      {typeof configuredCount === "number" && configuredCount > 0 ? (
        <span className={styles.topBarCount}>{configuredCount}</span>
      ) : null}
    </button>
  );
}
