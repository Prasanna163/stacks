import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, run } from "./browser-setup.js";

test("reports pages without access, without a PDF, or for another article", async () => {
  assert.deepEqual((await run(["10.1234/paywall", "10.1234/other", "10.1234/none"])).statuses, ["no_access", "wrong_article", "no_pdf_found"]);
});

test("pauses on a human check and leaves its tab open", async () => {
  assert.equal((await run(["10.1234/captcha", "10.1234/good"])).reason, "needs_user");
  assert.ok(browser.pages().some((p) => p.url().includes("captcha")));
});

test("pauses when MyLOFT shows its limit page, at the article or at the PDF", async () => {
  assert.equal((await run(["10.1234/pdf-limit", "10.1234/good"])).reason, "limit_reached");
  assert.equal((await run(["10.1234/over-limit", "10.1234/good"])).reason, "limit_reached");
});

test("follows MyLOFT to rewritten addresses", async () => {
  assert.deepEqual((await run(["10.1234/rewrite"])).statuses, ["downloaded"]);
});

test("does not wait for a page that never finishes loading", async () => {
  const start = Date.now();
  assert.deepEqual((await run(["10.1234/endless"])).statuses, ["downloaded"]);
  assert.ok(Date.now() - start < 20000);
});

test("reads the PDF from its own tab when the publisher refuses the extension", async () => {
  assert.deepEqual((await run(["10.1234/own-page"])).statuses, ["downloaded"]);
});
