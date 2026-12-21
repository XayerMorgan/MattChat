# MattChat

<p align="center">
  <img src="public/social-preview.jpg" alt="MattChat" width="720" />
</p>

Local web chat client for a **shared LM Studio server** (and optional cloud APIs), with side-by-side **A/B testing**, **Debate**, and **Multi-Model Serial Evaluation** with an **AI Quality Judge**.

## How this is meant to work

### Pattern A — Local clients (default / team install)

```text
  Each person's laptop runs MattChat → http://localhost:3000
                 │
                 ▼
  Shared Mac Studio LM Studio → http://host:1234/v1
```

| Piece | Who runs it | Where |
|--------|-------------|--------|
| **MattChat** | Each person | Their own Mac / Linux / Windows PC |
| **LM Studio** | Lab / host | One Mac Studio, port **1234** |

### Pattern B — Shared MattChat server (optional later)

Run MattChat **once** on the Mac Studio; everyone opens `http://studio-ip:3000`.

```bash
./scripts/start-server-mac.sh   # MATTCHAT_HOST_MODE=server, max 100 connections
```

| Mode | Env | Capacity | UI badge |
|------|-----|----------|----------|
| **Local** | `MATTCHAT_HOST_MODE=local` | default 32 | Local |
| **Server** | `MATTCHAT_HOST_MODE=server` | **100** concurrent streams | Server · n/100 |

Status API: `GET /api/status` · Admin: `GET /api/admin/status`  
Details: **[docs/SERVER.md](./docs/SERVER.md)**

You do **not** share HTML only. Clients either install the app (A) or use the shared server URL (B).

---

## Quick start (any client)

### 1. Prerequisites

- **Node.js 18+** (20 LTS recommended) — [nodejs.org](https://nodejs.org)
- Network path to the LM Studio host (same LAN / LAN / VPN)
- **Git** (or download a ZIP of this repo)

```bash
node -v   # should print v18+ or v20+
```

### 2. Install & run

**macOS**

```bash
git clone https://github.com/XayerMorgan/MattChat.git
cd MattChat
chmod +x scripts/*.sh
./scripts/start-mac.sh
```

**Linux**

```bash
git clone https://github.com/XayerMorgan/MattChat.git
cd MattChat
chmod +x scripts/*.sh
./scripts/start-linux.sh
```

**Windows (PowerShell)**

```powershell
git clone https://github.com/XayerMorgan/MattChat.git
cd MattChat
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned   # once if scripts are blocked
.\scripts\start-windows.ps1
```

Or double-click `scripts\start-windows.cmd`.

Open: **http://localhost:3000**

### 3. Point at your shared LM Studio host

In MattChat → Source A:

| Field | Value |
|--------|--------|
| Provider | **LM Studio** |
| Base URL | `http://127.0.0.1:1234/v1` (same machine) **or** your shared host, e.g. `http://203.0.113.10:1234/v1` |

Docs use **fake** hosts (`lmstudio.example.com`, `203.0.113.10`) — substitute your real hostname/IP.

Then **Scan** → select the **● loaded** model → **Send**.

To make that the default every time, edit `.env.local` (created on first start):

```bash
# example only — replace with your real host
LM_STUDIO_BASE_URL=http://203.0.113.10:1234/v1
```

---

## Start scripts

| OS | Command |
|----|---------|
| macOS | `./scripts/start-mac.sh` |
| Linux | `./scripts/start-linux.sh` |
| Windows | `.\scripts\start-windows.ps1` or `scripts\start-windows.cmd` |

What the scripts do:

1. Check Node.js version  
2. `npm install` on first run  
3. Copy `.env.local.example` → `.env.local` if needed  
4. Start MattChat on **http://localhost:3000**

Optional flags (Mac/Linux): `--public` bind LAN; `--share` temporary tunnel.  
Windows: `-Public`, `-Share`.  

**Normal team use does not need those flags** — everyone runs MattChat on `localhost` and only the **Base URL** points at the Mac Studio.

Health check (Mac/Linux):

```bash
./scripts/check-env.sh
```

---

## Mac Studio (LM Studio host) checklist

Whoever administers the shared box should:

1. Install and open **LM Studio**
2. Download / load the model users should chat with
3. **Developer → Local Server → Start** (port **1234**)
4. Enable **Serve on Local Network** (or equivalent)
5. Allow firewall inbound **TCP 1234**
6. Confirm hostname resolves for clients, e.g.  
   `http://lmstudio.example.com:1234/v1`

From any client machine:

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://lmstudio.example.com:1234/v1/models
# expect 200
```

---

## Docs

| Doc | Purpose |
|-----|---------|
| **[SETUP.md](./SETUP.md)** | Full install (Mac / Linux / Windows), env, troubleshooting |
| **[BUDDY.md](./BUDDY.md)** | Short handoff for a teammate (“clone, run, point here”) |
| **[docs/SERVER.md](./docs/SERVER.md)** | Multi-user Mac Studio hosting, capacity, admin API |

---

## Features (short)

- **Single**, **Compare A·B**, **Debate** (with **Custom Persona Embodiment**, per-side **Inviolable Stances / Red Lines**, **No-Consensus Conviction Mode**, **10+ back-and-forth rounds**, and 1-click **Publish Debate Article (.html / .md)** with Judgment + Full Transcript), and **Multi-Model Serial** modes (LCARS Bridge + Classic layouts)
- **Multi-Model Serial Evaluation & Eval Suites** — ask one question or batch-run curated/custom **Multi-Prompt Eval Suites** across 2–6 models (default 4, one-click Fill 4 / Fill 5, plus **Saved Queue Presets**) running strictly in serial so LM Studio swaps weights cleanly without VRAM contention
- **Sortable Telemetry Matrix, Cross-Run Leaderboard & AI Quality Judge** — sort every run by Total Time, TTFT, tok/s, Thinking tokens, Output tokens, or Words; automatically rank models across multiple runs in a **Cross-Run Model Leaderboard**; score every model on Time & Efficiency, Level of Thinking, Output Quality, and Comprehensiveness
- **One-click Re-run, Filter, Export & Team JSON Sync** — filter saved runs by prompt/model/provider, re-run any past prompt against your current queue, copy/download Comparative Reports (`.md`), single-run or **All-Runs CSV**, or **Export/Import JSON** benchmark bundles across machines
- Streaming + TTFT / duration timing
- LM Studio local or remote; optional xAI / OpenAI / Gemini / custom
- Attachments (PDF, DOCX, text, images, audio, video)
- Fast mode vs. Thinking mode (full chain-of-thought capture on reasoning models)

### Multi-Model Serial Evaluation (4–5+ Models)

1. Open **`04 MULTI-MODEL`** on the LCARS rail (or press **`Alt+4`**).
2. Click **Scan LM Studio** and use **Fill 4** / **Fill 5** (or pick models per slot, including mixed cloud/local providers). Save named lineups as **Queue Presets** for 1-click switching. Duplicate selections in the queue are flagged automatically.
3. Choose a **Quality Judge** model and optionally enable **Thinking Mode** to capture reasoning traces.
4. Send one prompt — or open **Eval Suites** to batch-run a curated 3-prompt pack or auto-saved custom multi-prompt suite serially. MattChat runs each model in serial with a live elapsed stopwatch, renders newest runs first with a **searchable** history bar, **sortable** Comparative Telemetry Matrix + **2×2 / Full Width / Tabbed** views, 1-click **Response Diff vs. Top Ranked**, surfaces a **Top Ranked** Judge Scorecard banner, aggregates 2+ runs into a **Cross-Run Model Leaderboard** with a **Pareto Speed-vs-Quality SVG Chart**, 1-click **Copy Leaderboard** Markdown, and standalone **HTML Report**, lets you **Re-run** prompts, **Retry** any single failed/skipped model, or **Undo Delete**, persists your queue/presets/runs safely across reloads, and supports 1-click **Copy Report**, **Report .md**, **CSV**, **Export All CSV**, and **Export / Import JSON** bundles.

### Keyboard Shortcuts

- **`Alt+1` / `Alt+2` / `Alt+3` / `Alt+4`** — switch between Chat, Compare A·B, Debate, and Multi-Model
- **`/`** — focus the prompt composer
- **`?`** — open in-app Help
- **`Esc`** — stop active generation or close open dialogs

---

## API & config panel

In the sidebar open **API & config**:

- Save API keys + base URLs per provider (LM Studio, xAI, OpenAI, Gemini, …)
- **Save** / **Save all** / **Test** connectivity
- Stored on disk at `config/api-keys.json` (**gitignored**, never uploaded)

Optional env overrides (also gitignored via `.env*`):

| Variable | Provider |
|----------|----------|
| `XAI_API_KEY` | Grok / SpaceXAI |
| `OPENAI_API_KEY` | OpenAI |
| `GEMINI_API_KEY` | Gemini |
| `CUSTOM_BASE_URL` | Other OpenAI-compatible servers |

**Priority:** process env → `config/api-keys.json` → built-in defaults (LM Studio only).

---

## npm commands (if you prefer)

```bash
npm install
cp .env.local.example .env.local   # Windows: copy .env.local.example .env.local
npm run dev                        # http://localhost:3000
npm test                           # run automated unit tests (node --test)
npm run lint                       # ESLint check
npm run build && npm run smoke     # production build + headless HTTP smoke check
npm start                          # production-style local run
```

---

## Desktop App (Electron — Windows & macOS)

MattChat ships with a self-contained Electron desktop wrapper (`electron/main.cjs`, `electron/preload.cjs`) that bundles the standalone Next.js server using Electron's embedded Node runtime — end-users do **not** need Node.js installed. API keys are saved per-user in `%APPDATA%\MattChat\config\api-keys.json` (Windows) or `~/Library/Application Support/MattChat/config/api-keys.json` (macOS).

```bash
# Run desktop app against a running local server (http://localhost:3000)
npm run electron:dev

# Package Windows installers (.exe NSIS + portable .exe → dist-electron/)
npm run electron:build:win

# Package macOS bundles (.dmg + .zip for arm64 & x64 → dist-electron/, run on macOS)
npm run electron:build:mac
```
