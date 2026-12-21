#!/usr/bin/env node
/**
 * Copies Next.js `output: "standalone"` build + `.next/static` + `public`
 * into `electron-standalone/` for clean packaging by `electron-builder`
 * on both Windows (.exe) and macOS (.dmg / .zip).
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const standaloneSrc = path.join(root, ".next", "standalone");
const staticSrc = path.join(root, ".next", "static");
const publicSrc = path.join(root, "public");
const dest = path.join(root, "electron-standalone");

if (!process.argv.includes("--skip-build")) {
  const nextEntry = path.join(root, "node_modules", "next", "dist", "bin", "next");
  execFileSync(process.execPath, [nextEntry, "build"], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, MATTCHAT_STANDALONE: "1" },
  });
}

if (!fs.existsSync(path.join(standaloneSrc, "server.js"))) {
  console.error(
    "Missing .next/standalone/server.js — run `npm run build` first (with output: 'standalone')."
  );
  process.exit(1);
}

fs.rmSync(dest, { recursive: true, force: true });
fs.cpSync(standaloneSrc, dest, { recursive: true });

if (fs.existsSync(staticSrc)) {
  fs.cpSync(staticSrc, path.join(dest, ".next", "static"), { recursive: true });
}
if (fs.existsSync(publicSrc)) {
  fs.cpSync(publicSrc, path.join(dest, "public"), { recursive: true });
}

console.log(`Prepared Electron standalone bundle at: ${dest}`);
