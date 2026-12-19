import assert from "node:assert/strict";
import test from "node:test";
import WebSocket from "ws";
import { Bridge } from "../server/bridge.js";
import { fileNameFor, normalizeDoi, verifyDoi } from "../server/doi.js";

test("normalizeDoi accepts the usual ways of writing a DOI and rejects the rest", () => {
  for (const s of ["10.1038/nature12373", " https://doi.org/10.1038/NATURE12373 ", "doi: 10.1038/nature12373", "http://dx.doi.org/10.1038%2Fnature12373"]) {
    assert.equal(normalizeDoi(s), "10.1038/nature12373");
  }
  for (const s of ["", "nature12373", "10.1038", "10.1038/a b", "https://example.com/10.1038/x", "10.1/%2f%zz"]) assert.equal(normalizeDoi(s), null);
});

test("file names are safe and stay distinct", () => {
  assert.equal(fileNameFor("10.1038/nature12373"), "10.1038_nature12373.pdf");
  const a = fileNameFor("10.1002/(sici)1<1::aid>3.0.co;2-a");
  const b = fileNameFor("10.1002/(sici)1<1:;aid>3.0.co;2-a");
  assert.match(a, /^[a-z0-9._()-]+\.pdf$/);
  assert.notEqual(a, b);
  assert.doesNotMatch(fileNameFor("10.1000/../../x"), /[\\/]/);
});

test("verifyDoi separates missing DOIs from failed lookups", async () => {
  const reply = (status, body) => ({ ok: status === 200, status, json: async () => body });
  const via = (...replies) => verifyDoi("10.1/x", async () => replies.shift() ?? assert.fail("extra request"));
  assert.deepEqual(await via(reply(200)), "ok");
  assert.deepEqual(await via(reply(404), reply(200, { responseCode: 1 })), "ok");
  assert.deepEqual(await via(reply(404), reply(404, { responseCode: 100 })), "doi_not_found");
  assert.deepEqual(await via(reply(503)), "doi_check_failed");
  assert.deepEqual(await verifyDoi("10.1/x", async () => { throw new Error("offline"); }), "doi_check_failed");
});

test("the bridge only accepts the companion extension", async () => {
  const bridge = new Bridge({ port: 0, extensionOrigins: ["chrome-extension://good", "chrome-extension://store"] });
  await bridge.listen();
  const url = `ws://127.0.0.1:${bridge.wss.address().port}`;
  const open = (origin) => new Promise((resolve) => {
    const ws = new WebSocket(url, { origin });
    ws.on("open", () => resolve(true));
    ws.on("error", () => resolve(false));
  });
  assert.equal(await open("https://evil.example"), false);
  assert.equal(await open(undefined), false);
  assert.equal(await open("chrome-extension://other"), false);
  assert.equal(await open("chrome-extension://good"), true);
  bridge.socket.terminate();
  while (bridge.socket) await new Promise((r) => setTimeout(r, 10));
  assert.equal(await open("chrome-extension://store"), true);

  const first = bridge.socket;
  const answer = bridge.fetchPaper({ doi: "10.1/x" });
  const second = new WebSocket(url, { origin: "chrome-extension://good" });
  assert.equal(await new Promise((resolve) => second.on("close", resolve)), 1013);
  assert.equal(bridge.socket, first, "a second browser took over");
  first.terminate();
  assert.deepEqual(await answer, { status: "browser_disconnected" });
  await bridge.close();
});
