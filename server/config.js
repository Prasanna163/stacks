import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const dataDir = path.resolve(process.env.BPD_DATA_DIR ?? path.join(root, "data"));

function number(name, fallback, min, max) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isFinite(value)) throw new Error(name + " must be a number");
  return Math.min(max, Math.max(min, value));
}

// These are set by the person in the MCP client config. No tool can change them.
export const config = {
  papersDir: path.resolve(process.env.PAPERS_DIR ?? path.join(root, "papers")),
  stateFile: path.join(dataDir, "state.json"),
  readingDir: path.join(dataDir, "reading"),
  maxPerDay: number("MAX_PER_DAY", 40, 1, 200),
  delayMs: number("DELAY_SECONDS", 20, 10, 3600) * 1000,
  // The extension always uses 47163. Only test/live.js sets another port, to stay away from the real browser.
  port: number("BPD_PORT", 47163, 1024, 65535),
  expectedVersion: JSON.parse(fs.readFileSync(path.join(root, "extension/manifest.json"), "utf8")).version,
  // Derived from the public key in extension/manifest.json, so it is the same on every install.
  extensionOrigin: "chrome-extension://nhfdahokmgehdgmechjdboogppahpfgh",
};
