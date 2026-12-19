// Runs the real companion extension in a throwaway Edge profile, beside a stand-in for MyLOFT,
// against a made-up publisher that can be reached only through a proxy with a login.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before } from "node:test";
import { chromium } from "playwright";
import { Bridge } from "../server/bridge.js";
import { config as base } from "../server/config.js";
import { Queue } from "../server/queue.js";

export { base };

// Each test file gets its own port, so the files can run at the same time.
const PORT = 47200 + (process.pid % 1000);
const here = path.dirname(fileURLToPath(import.meta.url));
export let dir, browser, bridge;
let proxy, port;
let served = 0;

const article = (doi, extra) => `<title>An article</title><meta name="citation_doi" content="${doi}">${extra}`;
const pages = {
  "/10.1234/good": article("10.1234/good", '<meta name="citation_pdf_url" content="/files/good.pdf">'),
  "/10.1234/late": article("10.1234/late", `<script>setTimeout(() => document.body.innerHTML = '<a href="/files/late.pdf">Download PDF</a>', 3000)</script><body></body>`),
  "/10.1234/interim": article("10.1234/interim", '<meta name="citation_pdf_url" content="/interim">'),
  "/10.1234/attached": article("10.1234/attached", '<meta name="citation_pdf_url" content="/files/attached.pdf">'),
  "/10.1234/pdf-limit": article("10.1234/pdf-limit", '<meta name="citation_pdf_url" content="/files/over-limit.pdf">'),
  "/10.1234/rewrite": article("10.1234/rewrite", '<a href="http://publisher.test/files/pdfft-attached.pdf">Open</a>'),
  "/10.1234/endless": article("10.1234/endless", '<meta name="citation_pdf_url" content="/files/endless.pdf"><img src="/never">'),
  "/10.1234/own-page": article("10.1234/own-page", '<meta name="citation_pdf_url" content="/files/own-page.pdf">'),
  "/interim": '<script>location.href = "/files/interim.pdf"</script>',
  "/10.1234/paywall": article("10.1234/paywall", '<meta name="citation_pdf_url" content="/buy">'),
  "/buy": "<title>Buy this article</title>",
  "/10.1234/other": article("10.1234/something-else", '<meta name="citation_pdf_url" content="/files/other.pdf">'),
  "/10.1234/none": article("10.1234/none", "<p>Abstract only</p>"),
  "/10.1234/captcha": "<title>Just a moment...</title>",
  "/10.1234/over-limit": "<title>x</title>",
};

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "bpd-browser-"));
  proxy = http.createServer((req, res) => {
    if (req.headers["proxy-authorization"] !== `Basic ${Buffer.from("user:secret").toString("base64")}`) {
      return res.writeHead(407, { "Proxy-Authenticate": 'Basic realm="t"' }).end();
    }
    const { hostname, pathname } = new URL(req.url);
    // Reachable only at the rewritten address.
    if (hostname === "publisher.test" && /rewrite|pdfft/.test(pathname)) return res.writeHead(403).end();
    if (pathname === "/never") return;
    // After the tab has opened it, only requests from that page work.
    if (pathname === "/files/own-page.pdf" && served++ && !req.headers.referer) return res.writeHead(403, { "Content-Type": "text/html" }).end("refused");
    if (pathname.startsWith("/files/")) return res.writeHead(200, {
      "Content-Type": "application/pdf",
      ...(pathname.includes("attached") && { "Content-Disposition": "attachment; filename=article.pdf" }),
    }).end("%PDF-1.4\n%%EOF");
    res.writeHead(pages[pathname] ? 200 : 404, { "Content-Type": "text/html" }).end(pages[pathname] ?? "");
  });
  await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
  port = proxy.address().port;

  const ours = path.join(dir, "extension");
  const fake = path.join(dir, "fake-myloft");
  await fs.cp(path.join(here, "../extension"), ours, { recursive: true });
  await fs.cp(path.join(here, "fake-myloft"), fake, { recursive: true });
  const background = path.join(ours, "background.js");
  await fs.writeFile(background, (await fs.readFile(background, "utf8")).replace(":47163", `:${PORT}`));
  const script = path.join(fake, "background.js");
  await fs.writeFile(script, (await fs.readFile(script, "utf8")).replace("__PROXY_PORT__", port));
  await fs.mkdir(path.join(dir, "profile/Default"), { recursive: true });
  await fs.writeFile(path.join(dir, "profile/Default/Preferences"), JSON.stringify({ download: { default_directory: path.join(dir, "downloads"), prompt_for_download: true } }));

  bridge = new Bridge({ ...base, port: PORT, expectedVersion: undefined });
  await bridge.listen();
  browser = await chromium.launchPersistentContext(path.join(dir, "profile"), {
    channel: process.env.TEST_BROWSER ?? "msedge",
    headless: process.env.HEADED !== "1",
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [`--disable-extensions-except=${ours},${fake}`, `--load-extension=${fake},${ours}`],
  });
  // Playwright redirects downloads to files without names. Put the browser's normal behavior back.
  const cdp = await browser.newCDPSession(browser.pages()[0]);
  await cdp.send("Browser.setDownloadBehavior", { behavior: "default" });
  assert.ok(await bridge.waitForExtension(20000), "extension did not connect");
});

after(async () => {
  await browser?.close();
  await bridge?.close();
  proxy?.close();
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
});

export const run = async (dois) => {
  const config = { papersDir: path.join(dir, "papers"), stateFile: path.join(dir, "state.json"), maxPerDay: 50, delayMs: 1 };
  const queue = new Queue({ bridge, config, resolver: "http://publisher.test/", verify: async () => "ok" });
  const job = await queue.start(dois);
  await queue.worker;
  return { state: job.state, reason: job.reason, statuses: job.items.map((i) => i.status) };
};
