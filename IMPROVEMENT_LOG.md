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

## Metrics Comparison (`BASELINE_SHA: 1b7997a` → Final `v0.4.0`)
| Metric | Baseline (`1b7997a` / `v0.3.0`) | Final (`v0.4.0`) |
|---|---|---|
| Visible Version QC | `v0.3.0` (UI only) | **`v0.4.0`** (`package.json`, `appMeta.ts`, LCARS/Classic headers, Help modal, `/api/status` JSON, enforced by unit test) |
| `tsc --noEmit` | PASS (`0` errors, `2,121 ms`) | PASS (`0` errors) |
| `eslint src` | PASS (`0` errors, `10` warnings: `5` hook deps, `5` `<img>`) | **PASS (`0` errors, `5` warnings: `0` hook deps, `5` `<img>`)** |
| `next build` | PASS (`0` warnings, `16,083 ms`) | PASS (**`0` warnings**) |
| Automated Tests | `14/14` passing (`5` suites, `226 ms`) | **`23/23` passing (`9` suites, `163 ms`)** |
| 10,000-Row Stress Test | None | **`computeBenchLeaderboard` (10k results): `6.5 ms`** |
| Dependencies | `6` runtime, `5` dev | `6` runtime, `5` dev (zero added) |

## Scorecard (1–10, Evidence-Capped)
| Dimension | Baseline | Final | Hard Evidence |
|---|---|---|---|
| 1. Core Value | 8 | 9 | Added Cross-Run Model Leaderboard (`computeBenchLeaderboard`), All-Runs CSV export, 1-click Re-run, Saved Queue Presets, and Sortable Telemetry Matrix; `23/23` tests passing |
| 2. UX & Flow | 8 | 9 | 1-click Re-run cuts 4 steps to 1; Saved Queue Presets eliminate rebuilding 4–6 model lineups; clickable column sorting ranks models instantly |
| 3. Visual Craft | 7 | 7 | Verified LCARS layout (`final_step_16.png`); Leaderboard/Preset/Sort UI verified via `tsc` + `next build` (live visual diff `UNVERIFIED` in headless passes) |
| 4. Sound & Feedback | N/A | N/A | Silent productivity web app |
| 5. Performance | 7 | 8 | Eliminated all `5` `react-hooks/exhaustive-deps` stale-closure/re-render warnings in `page.tsx`; `10,000`-row leaderboard aggregation benchmarked at `6.5 ms` |
| 6. Code & Asset Health | 8 | 9 | `eslint` warnings halved (`10 → 5`, `0` hook warnings), `23/23` tests across `6` core libraries (`multiBench`, `providers`, `thinking`, `debate`, `simpleMarkdown`, `sessionMetrics`) |
| 7. Resilience & Data Safety | 8 | 9 | Hardened `sanitizeHtml` against `<svg>`, `<math>`, `srcdoc`, `vbscript:`, slash-separated handlers; fixed `c++`/symbol code fences; added preset `localStorage` cap & corrupt-JSON recovery + `sessionMetrics` CSV escaping tests |
| 8. Accessibility | 7 | 8 | Added `aria-sort` + keyboard-focusable `<button>` sort headers on Comparative Telemetry Matrix, `aria-label` on preset delete buttons and Leaderboard table |
| 9. Identity | 8 | 8 | Preserved LCARS Bridge console, Professor Charlie mascot, and `v0.4.0` clinical instrument cluster |
| 10. Signature Wow | 8 | 9 | Automatic **Cross-Run Model Leaderboard** aggregating Judge %, Wins, Pass Rate, Avg Time/TTFT/tok/s across multi-prompt runs + 1-click Export All CSV |

## Active Playbook
1. Always run `tsc --noEmit`, `eslint src`, `node --import ./tests/ts-resolve-hook.mjs --test tests/*.test.ts`, and `next build` headlessly before keeping any change.
2. Never use hardcoded loopback URLs (`DEFAULT_LM_STUDIO_BASE_URL`) inside state initializers when `sourceA.baseUrl` is the authoritative host.
3. Keep `page.tsx` lean: new logic goes in `src/lib/` or `src/components/`, never inline bloat.
4. *(Added Pass 1)* Every new pure helper in `src/lib/` MUST ship with a `tests/*.test.ts` test covering empty, malformed, and boundary inputs, run via `node --import ./tests/ts-resolve-hook.mjs --test tests/*.test.ts`.
5. *(Added Pass 2)* For modals/dialogs that reset draft state on open, gate mounting with `if (!open) return null; return <Inner ... />` instead of calling `setState` synchronously inside `useEffect`.
6. *(Added Pass 3)* Render multi-run histories newest-first and guard against accidental duplicate queue entries before long serial runs.
7. *(Added Run 2 / Pass 1)* Every release version bump MUST be validated by an automated test asserting `APP_VERSION === package.json.version` and exposed on `/api/status` so local and LAN builds are self-verifying.
8. *(Added Run 2 / Pass 3)* Pass primitive fields rather than whole state objects into `useEffect`/`useCallback` helpers to satisfy `react-hooks/exhaustive-deps` without introducing unnecessary re-runs.

## Pass History
- **Run 1 · Pass 1 (`a65efe2`, `a914296`, `cd567de`):** Fixed `metadataBase` build warning (`1 → 0`), removed 3 unused variables, added reload-safe Multi-Model persistence + single-slot Retry + live elapsed stopwatch + parsed Quality Judge Scorecard banner, and created `tests/core.test.ts` (`10/10` pass).
- **Run 1 · Pass 2 (`b38e94d`, `e17bee9`):** Eliminated all `10` React 19 ESLint errors (`ExportSessionModal`, `HelpPanel`, `HostStatusBar`, `page.tsx`) + deleted dead `selectOptions` block, bringing `eslint src` to exit `0`; added `Alt+1..4` & `/` keyboard shortcuts, 1-click Copy Report, and RFC-4180 CSV telemetry export (`11/11` pass).
- **Run 1 · Pass 3 (`71c6593`):** Reversed Multi-Model runs to newest-first, added per-run Delete button, duplicate-model queue warning (`findDuplicateBenchSlots`), LCARS shortcut tooltips, and expanded unit tests to `debate.ts` (`14/14` pass).
- **Run 2 · Pass 1 (`f1334c6`):** Hardened `simpleMarkdown.ts` (non-alphanumeric code fences like `c++`, `~~strikethrough~~`, `<svg>`/`<math>`/`srcdoc`/`vbscript:`/slash-event XSS blocking), bumped visible version to `v0.4.0` (`package.json`, `appMeta.ts`, `/api/status`), and shipped the automatic **Cross-Run Model Leaderboard** + **Export All CSV** (`18/18` pass).
- **Run 2 · Pass 2 (`27b8d57`):** Added clickable **Sortable Telemetry Matrix** headers (`sortBenchResults`, null/error pinned to bottom), 1-click **Re-run** button on every benchmark card, and persistent **Saved Queue Presets** (`serializeBenchPresets` / `deserializeBenchPresets`) (`20/20` pass).
- **Run 2 · Pass 3 (final):** Eliminated all `5` `react-hooks/exhaustive-deps` warnings in `src/app/page.tsx` (`eslint` warnings `10 → 5`, `0` hook warnings), added `sessionMetrics` export & `10,000`-row Leaderboard stress tests (`23/23` pass in `163 ms`), and synced `README.md`, `HelpPanel.tsx`, and `IMPROVEMENT_LOG.md`.
