import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { Queue } from "../server/queue.js";

const dirs = [];
after(() => Promise.all(dirs.map((d) => fs.rm(d, { recursive: true, force: true }))));

async function setup(respond, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bpd-"));
  dirs.push(dir);
  const config = { papersDir: path.join(dir, "papers"), stateFile: path.join(dir, "data/state.json"), maxPerDay: 10, delayMs: 1, ...options };
  const requests = [];
  const bridge = {
    async fetchPaper(request) {
      requests.push(request.doi);
      const body = respond(request.doi, requests.length);
      if (typeof body !== "string") return body;
      const file = path.join(dir, "download.pdf");
      await fs.writeFile(file, body);
      return { status: "downloaded", file, pdfRequested: true };
    },
  };
  const make = () => new Queue({ bridge, config, verify: async (doi) => ({ status: doi.includes("fake") ? "doi_not_found" : "ok", title: "=A title" }) });
  return { queue: make(), make, config, requests };
}
const statuses = (job) => job.items.map((i) => i.status);

test("downloads, skips duplicates and bad DOIs, and checks the file is a PDF", async () => {
  const { queue, config, requests } = await setup((doi) => (doi.endsWith("html") ? "<html>" : "%PDF-1.7 x"));
  const job = await queue.start(["10.1234/a", "https://doi.org/10.1234/A", "nonsense", "10.1234/fake", "10.1234/html"]);
  await queue.worker;
  assert.deepEqual(statuses(job), ["downloaded", "invalid_doi", "doi_not_found", "no_access"]);
  assert.equal(job.state, "finished");
  assert.deepEqual(await fs.readdir(config.papersDir), ["10.1234_a.pdf", "index.csv"]);
  assert.match(await fs.readFile(path.join(config.papersDir, "index.csv"), "utf8"), /"10\.1234\/a","'=A title"/);
  const again = await queue.start(["10.1234/a"]);
  await queue.worker;
  assert.deepEqual(statuses(again), ["already_have"]);
  assert.equal(requests.length, 2);
});

test("the daily cap pauses the job and survives a restart", async () => {
  const { queue, make, requests } = await setup(() => "%PDF-1.7", { maxPerDay: 2 });
  const job = await queue.start(["10.1234/a", "10.1234/b", "10.1234/c"]);
  await queue.worker;
  assert.equal(job.reason, "daily_cap");
  const second = make();
  await second.load();
  assert.equal(second.remainingToday(), 0);
  second.resume(job.id);
  await second.worker;
  assert.equal(second.find(job.id).reason, "daily_cap");
  assert.equal(requests.length, 2);
});

for (const reason of ["needs_user", "limit_reached", "browser_disconnected"]) {
  test(`${reason} pauses, and resuming retries the same paper`, async () => {
    const { queue, requests } = await setup((_, n) => (n === 1 ? { status: reason } : "%PDF-1.7"));
    const job = await queue.start(["10.1234/a", "10.1234/b"]);
    await queue.worker;
    assert.equal(job.reason, reason);
    assert.deepEqual(statuses(job), ["queued", "queued"]);
    queue.resume();
    await queue.worker;
    assert.deepEqual(statuses(job), ["downloaded", "downloaded"]);
    assert.deepEqual(requests, ["10.1234/a", "10.1234/a", "10.1234/b"]);
  });
}

test("three failures in a row pause the job", async () => {
  const { queue, requests } = await setup(() => ({ status: "no_access", pdfRequested: true }));
  const job = await queue.start(["10.1234/a", "10.1234/b", "10.1234/c", "10.1234/d"]);
  await queue.worker;
  assert.equal(job.reason, "repeated_failures");
  assert.equal(requests.length, 3);
});

test("cancel interrupts the wait between papers", async () => {
  const { queue, requests } = await setup(() => "%PDF-1.7", { delayMs: 60000 });
  const job = await queue.start(["10.1234/a", "10.1234/b"]);
  while (!queue.wake) await new Promise((r) => setTimeout(r, 5));
  await queue.cancel();
  await queue.worker;
  assert.deepEqual(statuses(job), ["downloaded", "cancelled"]);
  assert.equal(requests.length, 1);
});
