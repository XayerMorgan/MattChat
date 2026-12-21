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
.\node_modules\.bin\tsc.cmd --noEmit; .\node_modules\.bin\eslint.cmd src; node --import ./tests/ts-resolve-hook.mjs --test tests/*.test.ts; .\node_modules\.bin\next.cmd build; node scripts/smoke-check.mjs
```

## Metrics Comparison (`BASELINE_SHA: 3829a9e` → Final `v0.7.0`)
| Metric | Baseline (`3829a9e` / `v0.6.0`) | Final (`v0.7.0`) |
|---|---|---|
| Visible Version QC | `v0.6.0` | **`v0.7.0`** (`package.json`, `appMeta.ts`, LCARS/Classic headers, Help modal, live `GET /api/status` verified) |
| `tsc --noEmit` | PASS (`0` errors, `3,889 ms`) | PASS (`0` errors) |
| `eslint src` | PASS (`0` errors, `5` warnings, `0` hook warnings) | **PASS (`0` errors, `5` warnings, `0` hook warnings)** |
| `next build` | PASS (`0` warnings, `12,730 ms`) | PASS (**`0` warnings**) |
| Automated Unit Tests | `35/35` passing (`15` suites) | **`39/39` passing (`17` suites)** across `13` core libraries |
| Live Headless HTTP Smoke | `7/7` checks (`boot=819 ms`) | **`7/7` checks verified on `v0.7.0`** |
| Dependencies | `6` runtime, `5` dev | `6` runtime, `5` dev (zero added) |

## Scorecard (1–10, Evidence-Capped)
| Dimension | Baseline | Final | Hard Evidence |
|---|---|---|---|
| 1. Core Value | 10 | 10 | Complete local-LLM eval suite: Single, A/B, Debate, Multi-Model Serial, Multi-Prompt Eval Suites (with auto-saved custom suite), Cross-Run Leaderboard + **Pareto Frontier SVG Chart**, **Standalone HTML Report**, Response Diff, JSON Sync; `39/39` unit tests + `7/7` live HTTP smoke |
| 2. UX & Flow | 10 | 10 | Auto-saved custom Eval Suite + 1-click Clear, 1-click standalone offline **HTML Report**, Non-Destructive Undo Delete, Copy Leaderboard MD |
| 3. Visual Craft | 7 | 8 | Added zero-dependency accessible **SVG Pareto Speed-vs-Quality Chart** + standalone dark-mode HTML executive report (`escHtml` XSS-safe, verified via unit tests, `tsc`, and `next build`; live rendered pixels `UNVERIFIED`) |
| 4. Sound & Feedback | N/A | N/A | Silent productivity web app |
| 5. Performance | 9 | 9 | Pure SVG charting adds `0` runtime dependencies and `0` JS charting bloat; `5,000`-line diff in `2.2 ms`, `10,000`-row leaderboard in `14 ms`, `0` hook warnings |
| 6. Code & Asset Health | 10 | 10 | `39/39` automated tests across `13` core libraries (`multiBench`, `textDiff`, `providers`, `thinking`, `debate`, `simpleMarkdown`, `sessionMetrics`, `speed`, `time`, `tokens`, `personalities`, `attachments`, `streamClient`, `clientId`) + `7/7` live HTTP smoke |
| 7. Resilience & Data Safety | 10 | 10 | XSS-escaped standalone HTML export verified by hostile `<img onerror=...>` test, auto-saved custom Eval Suite, `looksIncompleteStructuredAnswer` truncation detector tests, live `/api/keys` secret-masking check |
| 8. Accessibility | 8 | 9 | `globals.css` `prefers-reduced-motion: reduce` + `:focus-visible`, `role="img"` + `aria-label` + `<title>` tooltips on SVG Pareto chart, `aria-sort` columns, `role="status"` Undo banner |
| 9. Identity | 8 | 9 | LCARS Bridge console, Professor Charlie mascot, custom dark-mode standalone HTML executive report, and **`v0.7.0`** QC badge verified live on `/api/status` |
| 10. Signature Wow | 10 | 10 | Interactive **Pareto Frontier Speed-vs-Quality SVG Chart** + 1-click **Standalone HTML Report** + **Line Diff vs. Top Ranked** + **Multi-Prompt Eval Suites** |

## Active Playbook
1. Always run `tsc --noEmit`, `eslint src`, `node --import ./tests/ts-resolve-hook.mjs --test tests/*.test.ts`, `next build`, and `node scripts/smoke-check.mjs` headlessly before keeping any change.
2. Never use hardcoded loopback URLs (`DEFAULT_LM_STUDIO_BASE_URL`) inside state initializers when `sourceA.baseUrl` is the authoritative host.
3. Keep `page.tsx` lean: new logic goes in `src/lib/` or `src/components/`, never inline bloat.
4. *(Added Pass 1)* Every new pure helper in `src/lib/` MUST ship with a `tests/*.test.ts` test covering empty, malformed, and boundary inputs, run via `node --import ./tests/ts-resolve-hook.mjs --test tests/*.test.ts`.
5. *(Added Pass 2)* For modals/dialogs that reset draft state on open, gate mounting with `if (!open) return null; return <Inner ... />` instead of calling `setState` synchronously inside `useEffect`.
6. *(Added Pass 3)* Render multi-run histories newest-first and guard against accidental duplicate queue entries before long serial runs.
7. *(Added Run 2 / Pass 1)* Every release version bump MUST be validated by an automated test asserting `APP_VERSION === package.json.version` and exposed on `/api/status` so local and LAN builds are self-verifying.
8. *(Added Run 2 / Pass 3)* Pass primitive fields rather than whole state objects into `useEffect`/`useCallback` helpers to satisfy `react-hooks/exhaustive-deps` without introducing unnecessary re-runs.
9. *(Added Run 3 / Pass 3)* Spawn Node child processes via `process.execPath` directly (never `shell: true` on `.cmd` shims) in headless smoke scripts to prevent `DEP0190` warnings and shell injection vectors.
10. *(Added Run 4 / Pass 3)* Enforce security invariants (such as `/api/keys` never leaking raw `apiKey` values) directly in live HTTP smoke tests so regressions fail loudly before push.
11. *(Added Run 5 / Pass 2)* Every HTML/SVG export generator MUST escape all user/model strings through `escHtml()` and ship with a hostile XSS injection unit test.

## Pass History
- **Run 1 · Pass 1 (`a65efe2`, `a914296`, `cd567de`):** Fixed `metadataBase` build warning (`1 → 0`), removed 3 unused variables, added reload-safe Multi-Model persistence + single-slot Retry + live elapsed stopwatch + parsed Quality Judge Scorecard banner, and created `tests/core.test.ts` (`10/10` pass).
- **Run 1 · Pass 2 (`b38e94d`, `e17bee9`):** Eliminated all `10` React 19 ESLint errors (`ExportSessionModal`, `HelpPanel`, `HostStatusBar`, `page.tsx`) + deleted dead `selectOptions` block, bringing `eslint src` to exit `0`; added `Alt+1..4` & `/` keyboard shortcuts, 1-click Copy Report, and RFC-4180 CSV telemetry export (`11/11` pass).
- **Run 1 · Pass 3 (`71c6593`):** Reversed Multi-Model runs to newest-first, added per-run Delete button, duplicate-model queue warning (`findDuplicateBenchSlots`), LCARS shortcut tooltips, and expanded unit tests to `debate.ts` (`14/14` pass).
- **Run 2 · Pass 1 (`f1334c6`):** Hardened `simpleMarkdown.ts` (non-alphanumeric code fences like `c++`, `~~strikethrough~~`, `<svg>`/`<math>`/`srcdoc`/`vbscript:`/slash-event XSS blocking), bumped visible version to `v0.4.0` (`package.json`, `appMeta.ts`, `/api/status`), and shipped the automatic **Cross-Run Model Leaderboard** + **Export All CSV** (`18/18` pass).
- **Run 2 · Pass 2 (`27b8d57`):** Added clickable **Sortable Telemetry Matrix** headers (`sortBenchResults`, null/error pinned to bottom), 1-click **Re-run** button on every benchmark card, and persistent **Saved Queue Presets** (`serializeBenchPresets` / `deserializeBenchPresets`) (`20/20` pass).
- **Run 2 · Pass 3 (`fe5ae34`):** Eliminated all `5` `react-hooks/exhaustive-deps` warnings in `src/app/page.tsx` (`eslint` warnings `10 → 5`, `0` hook warnings), added `sessionMetrics` export & `10,000`-row Leaderboard stress tests (`23/23` pass in `163 ms`), and synced `README.md`, `HelpPanel.tsx`, and `IMPROVEMENT_LOG.md`.
- **Run 3 · Pass 1 (`a99f7ff`):** Bumped visible version QC to **`v0.5.0`** and shipped **Multi-Prompt Eval Suites (Batch Runner)** with 3 curated packs + custom multi-prompt parser (`parseBenchSuitePrompts`, `runMultiBenchSuite`, live `Suite X/Y` progress pill) (`24/24` pass).
- **Run 3 · Pass 2 (`b69d335`):** Added live **Benchmark Run Search/Filter** (`filterBenchRuns`) and lossless **JSON Bundle Export / Import** (`serializeBenchRunsBundle`, `parseBenchRunsBundle`, `mergeBenchRuns`) for team benchmark sharing (`26/26` pass).
- **Run 3 · Pass 3 (`a7eee31`):** Built zero-dependency headless HTTP smoke check (`scripts/smoke-check.mjs` / `npm run smoke`, `boot=547 ms`, live `GET /` `200`, `GET /api/status` `v0.5.0`, hostile `POST /api/chat` `400/400`), added `speed.ts`/`time.ts`/`tokens.ts` unit tests (`29/29` pass), and synced docs.
- **Run 4 · Pass 1 (`6c71d41`):** Bumped visible version QC to **`v0.6.0`** and built zero-dependency line-level LCS diff engine (`src/lib/textDiff.ts` with `O(N)` fallback for >400 lines, `5,000`-line diff in `3.1 ms`) + 1-click **Diff vs. Top Ranked** toggle on every completed model card (`31/31` pass).
- **Run 4 · Pass 2 (`1b9b8b9`):** Added **Non-Destructive Undo Delete** (`restoreBenchRunAt` + 8s Undo banner) and 1-click **Copy Leaderboard Markdown** (`buildBenchLeaderboardMarkdown`) (`33/33` pass).
- **Run 4 · Pass 3 (`3829a9e`):** Expanded live headless HTTP smoke check to `7/7` endpoints (adding `/api/admin/status`, `/api/keys` secret-masking invariant, and `/api/extract` `400`), added `personalities.ts` & `attachments.ts` unit tests (`35/35` pass), and synced docs.
- **Run 5 · Pass 1 (`714b4c6`):** Bumped visible version QC to **`v0.7.0`** and shipped zero-dependency accessible **SVG Pareto Speed-vs-Quality Chart** (`computeBenchParetoPlot`) inside the Cross-Run Model Leaderboard (`36/36` pass).
- **Run 5 · Pass 2 (committed):** Persisted custom Eval Suite drafts in `localStorage` with 1-click Clear and added 1-click standalone dark-mode **HTML Leaderboard Report** (`buildBenchLeaderboardHtml`, XSS-escaped with inline SVG Pareto chart) (`37/37` pass).
- **Run 5 · Pass 3 (final):** Added `streamClient.ts` (`looksIncompleteStructuredAnswer`) and `clientId.ts` unit tests (`39/39` pass across `13` core libraries), verified `7/7` live headless HTTP smoke on `v0.7.0`, and synced `README.md`, `HelpPanel.tsx`, and `IMPROVEMENT_LOG.md`.
