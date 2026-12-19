// Manual check against a real open-access article: node test/live.js [doi ...]
// Uses a throwaway Edge profile without MyLOFT. It runs the real MCP server over stdio.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dois = process.argv.slice(2).length ? process.argv.slice(2) : ["10.1371/journal.pone.0000308", "10.1234/not-a-real-doi-xyz"];
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bpd-live-"));
// Not the normal port, so the person's own browser never joins in.
const PORT = 48000 + (process.pid % 1000);
const client = new Client({ name: "live-check", version: "1" });
await client.connect(new StdioClientTransport({
  command: process.execPath, args: [path.join(root, "server/index.js")],
  env: { ...process.env, PAPERS_DIR: path.join(dir, "papers"), BPD_DATA_DIR: path.join(dir, "data"), DELAY_SECONDS: "10", BPD_PORT: String(PORT) },
}));
const call = async (name, args = {}) => (await client.callTool({ name, arguments: args })).content[0].text;
const ext = path.join(dir, "extension");
await fs.cp(path.join(root, "extension"), ext, { recursive: true });
const background = path.join(ext, "background.js");
await fs.writeFile(background, (await fs.readFile(background, "utf8")).replace(":47163", `:${PORT}`));
const browser = await chromium.launchPersistentContext(path.join(dir, "profile"), {
  channel: "msedge", headless: process.env.HEADED !== "1", ignoreDefaultArgs: ["--disable-extensions"],
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
try {
  await (await browser.newCDPSession(browser.pages()[0])).send("Browser.setDownloadBehavior", { behavior: "default" });
  console.log((await client.listTools()).tools.map((t) => t.name).join(", "));
  console.log(await call("check_setup"));
  console.log(await call("download_papers", { dois }));
  let progress;
  do {
    await new Promise((r) => setTimeout(r, 1000));
    progress = JSON.parse(await call("get_progress"));
  } while (progress.state === "running");
  console.log(progress);
  // The same article again, for reading only.
  await call("open_papers", { dois: [dois[0]] });
  while (JSON.parse(await call("get_progress")).state === "running") await new Promise((r) => setTimeout(r, 500));
  const { text, ...info } = JSON.parse(await call("read_paper", { doi: dois[0] }));
  console.log(info, `${text.length} characters, starting: ${text.slice(0, 80)}`);
  console.log("reading folder while open:", await fs.readdir(path.join(dir, "data/reading")));
  if (process.env.SKIP_CLOSE !== "1") console.log(await call("close_papers"));
  for (const f of await fs.readdir(path.join(dir, "papers")).catch(() => [])) console.log(f, (await fs.stat(path.join(dir, "papers", f))).size);
} finally {
  await browser.close();
  await client.close();
  console.log("reading folder after exit:", await fs.readdir(path.join(dir, "data/reading")).catch(() => "gone"));
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
