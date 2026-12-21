#!/usr/bin/env node
/**
 * Headless end-to-end HTTP smoke check for MattChat production build (`next start`).
 * Starts the server on an ephemeral port (default 3199), verifies live SSR + API
 * contract & version QC, then shuts down cleanly with zero desktop interruption.
 */

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const PORT = Number(process.env.SMOKE_PORT || 3199);
const BASE = `http://127.0.0.1:${PORT}`;
const pkg = JSON.parse(readFileSync("package.json", "utf8"));

const nextEntry = "node_modules/next/dist/bin/next";

const server = spawn(process.execPath, [nextEntry, "start", "-p", String(PORT), "-H", "127.0.0.1"], {
  stdio: ["ignore", "pipe", "pipe"],
  windowsHide: true,
});

let logs = "";
server.stdout?.on("data", (d) => {
  logs += d.toString();
});
server.stderr?.on("data", (d) => {
  logs += d.toString();
});

async function waitForReady(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/status`);
      if (res.ok) return;
    } catch {
      /* still booting */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for Next.js server on ${BASE}.\nLogs:\n${logs}`);
}

function shutdown() {
  if (process.platform === "win32" && server.pid) {
    spawn("taskkill", ["/PID", String(server.pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
  } else {
    server.kill("SIGTERM");
  }
}

try {
  const t0 = performance.now();
  await waitForReady();
  const bootMs = Math.round(performance.now() - t0);

  // 1. Live SSR HTML check
  const homeRes = await fetch(`${BASE}/`);
  assert.equal(homeRes.status, 200, "GET / should return 200");
  const html = await homeRes.text();
  assert.match(html, /MattChat/, "SSR HTML should contain MattChat branding");

  // 2. Live /api/status version QC check
  const statusRes = await fetch(`${BASE}/api/status`);
  assert.equal(statusRes.status, 200, "GET /api/status should return 200");
  const statusJson = await statusRes.json();
  assert.equal(statusJson.brand, "MattChat");
  assert.equal(statusJson.version, pkg.version, "API version must match package.json");

  // 3. Hostile /api/chat malformed JSON check
  const badJsonRes = await fetch(`${BASE}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{not valid json",
  });
  assert.equal(badJsonRes.status, 400, "Malformed JSON should return 400");

  // 4. Hostile /api/chat empty messages check
  const emptyMsgRes = await fetch(`${BASE}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      source: { provider: "lmstudio", model: "test" },
      messages: [{ role: "user", content: "   " }],
    }),
  });
  assert.equal(emptyMsgRes.status, 400, "Empty messages should return 400");

  // 5. Live /api/admin/status capacity check
  const adminRes = await fetch(`${BASE}/api/admin/status`);
  assert.equal(adminRes.status, 200, "GET /api/admin/status should return 200 in local mode");
  const adminJson = await adminRes.json();
  assert.equal(typeof adminJson.activeConnections, "number");
  assert.equal(typeof adminJson.maxConnections, "number");
  assert.ok(Array.isArray(adminJson.connections));

  // 6. Live /api/keys security invariant check (masked only, never raw apiKey)
  const keysRes = await fetch(`${BASE}/api/keys`);
  assert.equal(keysRes.status, 200, "GET /api/keys should return 200");
  const keysJson = await keysRes.json();
  assert.equal(keysJson.ok, true);
  assert.equal(keysJson.storage?.gitignored, true);
  assert.ok(Array.isArray(keysJson.slots));
  for (const slot of keysJson.slots) {
    assert.equal("apiKey" in slot, false, "GET /api/keys must never leak raw apiKey");
  }

  // 7. Hostile /api/extract missing file check
  const emptyForm = new FormData();
  const extractRes = await fetch(`${BASE}/api/extract`, {
    method: "POST",
    body: emptyForm,
  });
  assert.equal(extractRes.status, 400, "POST /api/extract without file should return 400");

  console.log(
    `SMOKE PASS (7/7): boot=${bootMs}ms · GET / (200) · /api/status (v${statusJson.version}) · /api/admin/status (200) · /api/keys (masked) · /api/chat (400/400) · /api/extract (400)`
  );
} finally {
  shutdown();
}
