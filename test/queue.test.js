import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { Queue } from "../server/queue.js";
import { ReadingRoom } from "../server/reading.js";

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
      const body = await respond(request.doi, requests.length);
      if (typeof body !== "string") return body;
      return { status: "downloaded", pdf: Buffer.from(body), pdfRequested: true };
    },
  };
  const reading = new ReadingRoom({ dir: path.join(dir, "data/reading"), minutes: 5 });
  const make = () => new Queue({ bridge, config, reading, verify: async (doi) => (doi.includes("fake") ? "doi_not_found" : "ok") });
  return { queue: make(), make, config, requests, reading };
}
const statuses = (job) => job.items.map((i) => i.status);

test("downloads, skips duplicates and bad DOIs, and checks the file is a PDF", async () => {
  const { queue, config, requests } = await setup((doi) => (doi.endsWith("html") ? "<html>" : "%PDF-1.7 x"));
  const job = await queue.start(["10.1234/a", "https://doi.org/10.1234/A", "nonsense", "10.1234/fake", "10.1234/html"]);
  await queue.worker;
  assert.deepEqual(statuses(job), ["downloaded", "invalid_doi", "doi_not_found", "no_access"]);
  assert.equal(job.state, "finished");
  assert.deepEqual(await fs.readdir(config.papersDir), ["10.1234_a.pdf"]);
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

test("papers run in parallel, within the limits per publisher and per day", async () => {
  const busy = {};
  const most = {};
  const firstAlone = {};
  let total = 0;
  let mostInTotal = 0;
  const { queue, requests } = await setup(async (doi) => {
    const prefix = doi.split("/")[0];
    busy[prefix] = (busy[prefix] ?? 0) + 1;
    most[prefix] = Math.max(most[prefix] ?? 0, busy[prefix]);
    mostInTotal = Math.max(mostInTotal, ++total);
    await new Promise((r) => setTimeout(r, 30));
    firstAlone[prefix] ??= busy[prefix] === 1;
    busy[prefix]--;
    total--;
    return "%PDF-1.7";
  }, { maxPerDay: 17 });
  const job = await queue.start([1, 2, 3].flatMap((p) => Array.from({ length: 6 }, (_, i) => `10.100${p}/${i}`)));
  await queue.worker;
  assert.deepEqual(Object.values(most), [3, 3, 3]);
  assert.deepEqual(Object.values(firstAlone), [true, true, true]);
  assert.ok(mostInTotal > 3);
  assert.equal(requests.length, 17, "the daily cap must hold with downloads in flight");
  assert.equal(job.reason, "daily_cap");
  assert.equal(statuses(job).filter((s) => s === "downloaded").length, 17);
});

test("Crossref lookups never overlap", async () => {
  const { queue } = await setup(() => "%PDF-1.7");
  let running = 0;
  queue.verify = async () => {
    assert.equal(++running, 1);
    await new Promise((r) => setTimeout(r, 5));
    running--;
    return "ok";
  };
  const job = await queue.start(["10.1001/a", "10.1001/b", "10.1001/c", "10.1002/a", "10.1003/a"]);
  await queue.worker;
  assert.equal(job.state, "finished");
});

test("a human check at one publisher does not hold up the others", async () => {
  const { queue } = await setup((doi) => (doi.startsWith("10.1001") ? { status: "needs_user" } : "%PDF-1.7"));
  const job = await queue.start(["10.1001/a", "10.1001/b", "10.1002/a", "10.1002/b"]);
  await queue.worker;
  assert.deepEqual(statuses(job), ["queued", "queued", "downloaded", "downloaded"]);
  assert.equal(job.reason, "needs_user");
});

test("papers can go to another folder, and are copied there when already downloaded", async () => {
  const { queue, config, requests } = await setup(() => "%PDF-1.7");
  const folder = path.join(config.papersDir, "../elsewhere");
  queue.state.files["10.1234/old"] = "10.1234_old.pdf"; // the format before folders could be chosen
  await fs.mkdir(config.papersDir);
  await fs.writeFile(path.join(config.papersDir, "10.1234_old.pdf"), "%PDF-1.7");
  const job = await queue.start(["10.1234/old", "10.1234/new"], { folder });
  await queue.worker;
  assert.deepEqual(statuses(job), ["downloaded", "downloaded"]);
  assert.deepEqual(requests, ["10.1234/new"]);
  assert.deepEqual((await fs.readdir(folder)).sort(), ["10.1234_new.pdf", "10.1234_old.pdf"]);
  const again = await queue.start(["10.1234/new"], { folder });
  await queue.worker;
  assert.deepEqual(statuses(again), ["already_have"]);
  await assert.rejects(queue.start(["10.1234/x"], { folder: "papers" }), /full path/);
});

test("saves that overlap do not collide", async () => {
  const { queue } = await setup(() => "%PDF-1.7");
  await Promise.all(Array.from({ length: 20 }, () => queue.save()));
});

test("three failures in a row pause the job", async () => {
  const { queue, requests } = await setup(() => ({ status: "no_access", pdfRequested: true }));
  const job = await queue.start(Array.from({ length: 12 }, (_, i) => `10.1234/${i}`));
  await queue.worker;
  assert.equal(job.reason, "repeated_failures");
  assert.ok(requests.length <= 5, `${requests.length} papers were tried`);
  assert.ok(statuses(job).includes("queued"));
});

test("cancel interrupts the wait between papers", async () => {
  const { queue, requests } = await setup(() => "%PDF-1.7", { delayMs: 60000 });
  const job = await queue.start(["10.1234/a", "10.1234/b"]);
  while (queue.state.usedToday === 0) await new Promise((r) => setTimeout(r, 5));
  await queue.cancel();
  await queue.worker;
  assert.deepEqual(statuses(job), ["downloaded", "cancelled"]);
  assert.equal(requests.length, 1);
});

// A minimal PDF with one line of text on each page.
function pdf(...lines) {
  const kids = lines.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  const objects = [`<</Type/Catalog/Pages 2 0 R>>`, `<</Type/Pages/Count ${lines.length}/Kids[${kids}]>>`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
  for (const line of lines) {
    const stream = `BT /F1 12 Tf 20 100 Td (${line}) Tj ET`;
    objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 900 200]/Resources<</Font<</F1 3 0 R>>>>/Contents ${objects.length + 2} 0 R>>`, `<</Length ${stream.length}>>stream\n${stream}\nendstream`);
  }
  let out = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => { const at = out.length; out += `${i + 1} 0 obj${body}endobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  return `${out}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
}

test("temporary papers can be read, then leave nothing on disk", async () => {
  const { queue, config, reading } = await setup(() => pdf("First page", "Second page"));
  const job = await queue.start(["10.1234/a", "10.1234/b"], { temporary: true });
  await queue.worker;
  assert.deepEqual(statuses(job), ["open", "open"]);
  const all = await reading.read("10.1234/a");
  assert.equal(all.text, "[Page 1]\nFirst page\n\n[Page 2]\nSecond page");
  assert.equal(all.nextPage, null);
  assert.equal((await reading.read("10.1234/a", 2)).text, "[Page 2]\nSecond page");

  assert.equal(await reading.close(["10.1234/a"]), 1);
  await assert.rejects(reading.read("10.1234/a"), /not open/);
  assert.equal(await reading.close(), 1);
  assert.deepEqual(await fs.readdir(reading.dir), []);
  await assert.rejects(fs.access(config.papersDir));
});

test("long papers are returned in parts", async () => {
  const { queue, reading } = await setup(() => pdf("a".repeat(40), "b".repeat(40)));
  await queue.start(["10.1234/a"], { temporary: true });
  await queue.worker;
  reading.maxChars = 60;
  const part = await reading.read("10.1234/a");
  assert.equal(part.nextPage, 2);
  assert.equal((await reading.read("10.1234/a", part.nextPage)).nextPage, null);
});

test("papers kept for the user are not readable, and reading one does not delete it or fetch it again", async () => {
  const { queue, config, reading, requests } = await setup(() => pdf("Text"));
  await queue.start(["10.1234/a"]);
  await queue.worker;
  await assert.rejects(reading.read("10.1234/a"), /not open/);
  await queue.start(["10.1234/a"], { temporary: true });
  await queue.worker;
  await reading.read("10.1234/a");
  reading.clear();
  assert.equal(requests.length, 1);
  await fs.access(path.join(config.papersDir, "10.1234_a.pdf"));
});

test("open papers are deleted when their time is up", async () => {
  const { queue, reading } = await setup(() => pdf("Text"));
  reading.minutes = 0.002;
  await queue.start(["10.1234/a"], { temporary: true });
  await queue.worker;
  const deadline = Date.now() + 3000;
  while (reading.size && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
  assert.equal(reading.size, 0);
  assert.deepEqual(await fs.readdir(reading.dir), []);
});
