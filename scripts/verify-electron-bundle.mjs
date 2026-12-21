#!/usr/bin/env node
/**
 * Headless verification of the packaged Electron standalone server.
 * Runs the EXACT same command electron/main.cjs uses (MattChat.exe with
 * ELECTRON_RUN_AS_NODE=1 on resources/standalone/server.js) on port 3198,
 * verifies GET /api/status returns 200 OK + matching version, and exits cleanly.
 */

import { spawn } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const exePath = path.resolve("dist-electron/win-unpacked/MattChat.exe");
const standaloneDir = path.resolve("dist-electron/win-unpacked/resources/standalone");
const serverEntry = path.join(standaloneDir, "server.js");

assert.ok(existsSync(exePath), `Missing ${exePath}`);
assert.ok(existsSync(serverEntry), `Missing ${serverEntry}`);
assert.ok(
  existsSync(path.join(standaloneDir, "node_modules", "next")),
  "Missing bundled standalone/node_modules/next"
);

const PORT = 3198;
const BASE = `http://127.0.0.1:${PORT}`;

const proc = spawn(exePath, [serverEntry], {
  cwd: standaloneDir,
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    NODE_ENV: "production",
    PORT: String(PORT),
    HOSTNAME: "127.0.0.1",
  },
  stdio: ["ignore", "pipe", "pipe"],
  windowsHide: true,
});

let stderr = "";
proc.stderr?.on("data", (d) => {
  stderr += d.toString();
});

try {
  const t0 = performance.now();
  let ok = false;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/status`);
      if (res.ok) {
        const json = await res.json();
        assert.equal(json.brand, "MattChat");
        assert.equal(json.version, pkg.version);
        ok = true;
        break;
      }
    } catch {
      /* booting */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  assert.ok(ok, `Packaged Electron server failed to boot.\n${stderr}`);

  const home = await fetch(`${BASE}/`);
  assert.equal(home.status, 200);
  const bootMs = Math.round(performance.now() - t0);
  console.log(
    `ELECTRON BUNDLE VERIFIED: MattChat.exe (ELECTRON_RUN_AS_NODE=1) booted standalone server in ${bootMs}ms · GET / (200) · /api/status (v${pkg.version})`
  );
} finally {
  proc.kill();
}
