import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Papers and state go to the user's home folder, not the install folder, because a plugin install
// can be replaced on update. Set PAPERS_DIR and STACKS_DATA_DIR to change them.
const dataDir = path.resolve(process.env.STACKS_DATA_DIR ?? path.join(os.homedir(), ".stacks"));

function number(name, fallback, min, max) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isFinite(value)) throw new Error(name + " must be a number");
  return Math.min(max, Math.max(min, value));
}

// These are set by the person in the MCP client config. No tool can change them.
export const config = {
  papersDir: path.resolve(process.env.PAPERS_DIR ?? path.join(os.homedir(), "Papers", "stacks")),
  stateFile: path.join(dataDir, "state.json"),
  readingDir: path.join(dataDir, "reading"),
  maxPerDay: number("MAX_PER_DAY", 40, 1, 200),
  delayMs: number("DELAY_SECONDS", 5, 3, 3600) * 1000,
  // The extension always uses 47163. Only test/live.js sets another port, to stay away from the real browser.
  port: number("STACKS_PORT", 47163, 1024, 65535),
  expectedVersion: JSON.parse(fs.readFileSync(path.join(root, "extension/manifest.json"), "utf8")).version,
  // Each source signs the extension with its own key, so each has its own fixed ID.
  extensionOrigins: [
    "chrome-extension://nhfdahokmgehdgmechjdboogppahpfgh", // loaded from this repository, from the key in extension/manifest.json
    "chrome-extension://ilibjhcmkeiomppaeofkigcjkkdjcijl", // Microsoft Edge Add-ons
  ],
};
