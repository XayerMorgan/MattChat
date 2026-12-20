# MattChat — Improvement Log

## North Star
> MattChat wins when a local/lab AI user goes from opening `http://localhost:3000` to running a live chat, A/B comparison, or 4-model serialized quality benchmark against LM Studio with clinical timing and zero configuration friction in under 60 seconds.

## Track & Target Audience
- **Project:** MattChat (`next` 16.2.11, React 19, TypeScript 5)
- **Track:** `WEB/APP`
- **Target Audience:** Local AI builders, researchers, and lab/team users running LM Studio (local or shared LAN server) and optional cloud APIs (Gemini, OpenAI, xAI, Custom) who want privacy-first local execution, crisp telemetry, and multi-model comparative evaluation.

## Protected Strengths (Do Not Break)
1. **LCARS Bridge Console + Classic Dual Layout** (`BridgeShell.tsx`, `page.tsx`, Professor Charlie mascot).
2. **Local-First LM Studio Safety:** Single, A/B, and Debate pin to already-loaded LM Studio models (never forcing unwanted model loads); Multi-Model Serial Evaluation explicitly opts into `allowModelLoad: true` for serialized JIT swapping.
3. **Clinical Streaming & Telemetry:** NDJSON `/api/chat` streaming, TTFT / Answer TTFT / tok/s, Thinking/Reasoning trace separation (`ThinkingSplitter`), auto-continue on truncation.
4. **Zero-Secret Git Hygiene:** API keys stored in gitignored `config/api-keys.json` or `.env.local`.

## Verify Command
```powershell
.\node_modules\.bin\tsc.cmd --noEmit; .\node_modules\.bin\eslint.cmd src; node --import ./tests/ts-resolve-hook.mjs --test tests/core.test.ts; .\node_modules\.bin\next.cmd build
```

## Metrics Comparison (`BASELINE_SHA: e601288` → Final)
| Metric | Baseline (`e601288`) | Final |
|---|---|---|
| `tsc --noEmit` | PASS (`0` errors, `1,305 ms`) | PASS (`0` errors) |
| `eslint src` | **FAIL** (`24` problems: `10` errors, `14` warnings) | **PASS** (`10` problems: **`0` errors**, `10` warnings) |
| `next build` | PASS (`8,448 ms`, `1` warning: missing `metadataBase`) | PASS (**`0` warnings**) |
| Automated Tests | `0` tests (`0` files) | **`14/14` passing** (`5` suites, `~137 ms`) |
| Dependencies | `6` runtime, `5` dev | `6` runtime, `5` dev (zero added) |

## Scorecard (1–10, Evidence-Capped)
| Dimension | Baseline | Final | Hard Evidence |
|---|---|---|---|
| 1. Core Value | 7 | 8 | Single, A/B, Debate, and Multi-Model Serial Evaluation + single-slot Retry + CSV/Markdown/Clipboard export; `14/14` unit tests passing |
| 2. UX & Flow | 6 | 8 | Added `Alt+1..4` & `/` shortcuts, newest-first benchmark runs, per-run delete, duplicate-model warning, 1-click Copy Report, and live elapsed stopwatch |
| 3. Visual Craft | 7 | 7 | Verified LCARS layout (`final_step_16.png`); Pass 1–3 UI additions (`judgeScoreBanner`, `elapsedPill`) verified via `tsc` + `next build` (live visual diff `UNVERIFIED` in headless passes) |
| 4. Sound & Feedback | N/A | N/A | Silent productivity web app |
| 5. Performance | 6 | 7 | Eliminated all 10 React 19 `set-state-in-effect` cascading-render and `react-hooks/purity` errors (`eslint` exit `0`), `next build` passes with `0` warnings |
| 6. Code & Asset Health | 5 | 8 | `eslint` errors `10 → 0`, warnings `14 → 10`, dead code removed (`MODALITY_SUPPORT`, `hasRealKey`, `meta`, `selectOptions`), `14/14` automated tests added across 4 core libraries |
| 7. Resilience & Data Safety | 5 | 8 | `localStorage` persistence for Multi-Model queue/runs with quota clamping (`32k` chars, max `8` runs), corrupt JSON recovery, and mid-run reload recovery tested in `tests/core.test.ts` |
| 8. Accessibility | 6 | 7 | Added `Alt+1..4` and `/` keyboard shortcuts, station button shortcut tooltips, `aria-label` on new action buttons, `role="status"` live progress |
| 9. Identity | 8 | 8 | Preserved LCARS Bridge console, Professor Charlie mascot, and clinical instrument cluster |
| 10. Signature Wow | 7 | 8 | Live serial elapsed stopwatch + parsed **Top Ranked** AI Quality Judge Scorecard banner + 1-click Copy/MD/CSV export |

## Active Playbook
1. Always run `tsc --noEmit`, `eslint src`, `node --import ./tests/ts-resolve-hook.mjs --test tests/core.test.ts`, and `next build` headlessly before keeping any change.
2. Never use hardcoded loopback URLs (`DEFAULT_LM_STUDIO_BASE_URL`) inside state initializers when `sourceA.baseUrl` is the authoritative host.
3. Keep `page.tsx` lean: new logic goes in `src/lib/` or `src/components/`, never inline bloat.
4. *(Added Pass 1)* Every new pure helper in `src/lib/` MUST ship with a `tests/*.test.ts` test covering empty, malformed, and boundary inputs, run via `node --import ./tests/ts-resolve-hook.mjs --test tests/*.test.ts`.
5. *(Added Pass 2)* For modals/dialogs that reset draft state on open, gate mounting with `if (!open) return null; return <Inner ... />` instead of calling `setState` synchronously inside `useEffect`.
6. *(Added Pass 3)* Render multi-run histories newest-first and guard against accidental duplicate queue entries before long serial runs.

## Pass History
- **Pass 1 (`a65efe2`, `a914296`, `cd567de`):** Fixed `metadataBase` build warning (`1 → 0`), removed 3 unused variables, added reload-safe Multi-Model persistence + single-slot Retry + live elapsed stopwatch + parsed Quality Judge Scorecard banner, and created `tests/core.test.ts` (`10/10` pass).
- **Pass 2 (`b38e94d`, `e17bee9`):** Eliminated all `10` React 19 ESLint errors (`ExportSessionModal`, `HelpPanel`, `HostStatusBar`, `page.tsx`) + deleted dead `selectOptions` block, bringing `eslint src` to exit `0`; added `Alt+1..4` & `/` keyboard shortcuts, 1-click Copy Report, and RFC-4180 CSV telemetry export (`11/11` pass).
- **Pass 3 (`71c6593`):** Reversed Multi-Model runs to newest-first, added per-run Delete button, duplicate-model queue warning (`findDuplicateBenchSlots`), LCARS shortcut tooltips, and expanded unit tests to `debate.ts` (`14/14` pass).
