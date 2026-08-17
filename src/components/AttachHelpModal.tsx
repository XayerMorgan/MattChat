"use client";

import styles from "./KeyManager.module.css";

type Props = {
  open: boolean;
  onClose: () => void;
  onOpenFullHelp: () => void;
};

export function AttachHelpModal({ open, onClose, onOpenFullHelp }: Props) {
  if (!open) return null;

  return (
    <div
      className={styles.modalBackdrop}
      role="dialog"
      aria-modal="true"
      aria-label="Attachment and Vision Model Help"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={styles.modal} style={{ maxWidth: "560px" }}>
        <div className={styles.modalHead}>
          <div>
            <div className={styles.modalTitle}>📎 Attachments & Vision Models</div>
            <div className={styles.modalSub}>
              Which models support image, audio, video, and text attachments?
            </div>
          </div>
          <button
            type="button"
            className={styles.secondary}
            onClick={onClose}
          >
            Close
          </button>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "1rem", fontSize: "0.88rem", lineHeight: 1.5 }}>
          <div style={{ padding: "0.75rem", borderRadius: "10px", background: "rgba(122, 162, 255, 0.08)", border: "1px solid rgba(122, 162, 255, 0.2)" }}>
            <strong style={{ color: "#7aa2ff" }}>🖼️ Images & Visuals (PNG, JPG, WebP, GIF)</strong>
            <p style={{ margin: "0.35rem 0 0", color: "var(--text-muted)" }}>
              Requires a <strong>Vision / Multimodal Model (VLM)</strong>. Standard text-only models cannot inspect image pixels.
            </p>
            <div style={{ marginTop: "0.5rem", fontSize: "0.82rem", color: "var(--text)" }}>
              <strong>Examples of Vision Models:</strong>
              <ul style={{ margin: "0.25rem 0 0", paddingLeft: "1.2rem" }}>
                <li><strong>Local (LM Studio):</strong> <code>Qwen 2.5 VL</code>, <code>Llama 3.2 Vision</code>, <code>LLaVA</code></li>
                <li><strong>Cloud APIs:</strong> <code>Grok-2-Vision</code> (xAI), <code>GPT-4o</code> (OpenAI), <code>Gemini 2.5 Flash / Pro</code> (Google)</li>
              </ul>
            </div>
          </div>

          <div style={{ padding: "0.75rem", borderRadius: "10px", background: "rgba(52, 211, 153, 0.08)", border: "1px solid rgba(52, 211, 153, 0.2)" }}>
            <strong style={{ color: "#34d399" }}>📄 PDF, DOCX, TXT, Code, & Markdown</strong>
            <p style={{ margin: "0.35rem 0 0", color: "var(--text-muted)" }}>
              Works with <strong>ALL models</strong> (including local LM Studio)! Text is extracted server-side and automatically appended to prompt context.
            </p>
          </div>

          <div style={{ padding: "0.75rem", borderRadius: "10px", background: "rgba(192, 132, 252, 0.08)", border: "1px solid rgba(192, 132, 252, 0.2)" }}>
            <strong style={{ color: "#c084fc" }}>🎵 Audio & 🎥 Video</strong>
            <p style={{ margin: "0.35rem 0 0", color: "var(--text-muted)" }}>
              Best on native multimodal omni models like <strong>Google Gemini 2.5</strong> or <strong>GPT-4o</strong>. Local LM Studio setups usually require a separate Whisper ASR pipeline.
            </p>
          </div>
        </div>

        <div className={styles.actions} style={{ marginTop: "1.25rem", justifyContent: "space-between" }}>
          <button
            type="button"
            className={styles.secondary}
            onClick={() => {
              onClose();
              onOpenFullHelp();
            }}
          >
            Open full Help Guide 📖
          </button>
          <button
            type="button"
            className={styles.primary}
            onClick={onClose}
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
