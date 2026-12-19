import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { base, bridge, browser, dir, run } from "./browser-setup.js";

test("downloads through the signed-in proxy, and the stand-in for MyLOFT still counts each PDF", async () => {
  const result = await run(["10.1234/good", "10.1234/late", "10.1234/interim", "10.1234/attached"]);
  assert.deepEqual(result.statuses, ["downloaded", "downloaded", "downloaded", "downloaded"]);
  assert.deepEqual((await fs.readdir(path.join(dir, "papers"))).filter((f) => f.endsWith(".pdf")), ["10.1234_attached.pdf", "10.1234_good.pdf", "10.1234_interim.pdf", "10.1234_late.pdf"]);
  const worker = browser.serviceWorkers().find((w) => !w.url().startsWith(base.extensionOrigin));
  const counted = await worker.evaluate(() => globalThis.pdfs);
  for (const file of ["/files/good.pdf", "/files/late.pdf", "/files/interim.pdf", "/files/attached.pdf"]) {
    assert.equal(counted.filter((f) => f === file).length, 1, `${file} should be counted once`);
  }
  assert.equal(bridge.proxyActive, true);
});
