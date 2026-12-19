import crypto from "node:crypto";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { doiPath, fileNameFor, normalizeDoi, verifyDoi } from "./doi.js";

const OUTCOMES = new Set(["downloaded", "no_pdf_found", "no_access", "wrong_article", "failed"]);
// These stop the queue and leave the paper queued, because the next paper would hit the same wall.
const PAUSES = new Set(["needs_user", "limit_reached", "browser_disconnected"]);
const FAILURES_BEFORE_PAUSE = 3;

const today = () => new Date().toLocaleDateString("en-CA");
const csv = (s) => `"${String(s).replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;

export class Queue {
  constructor({ bridge, config, reading, verify = verifyDoi, resolver = "https://doi.org/" }) {
    Object.assign(this, { bridge, config, reading, verify, resolver, worker: null, wake: null });
    this.state = { day: today(), usedToday: 0, files: {}, jobs: [] };
  }

  async load() {
    if (this.worker) return;
    try {
      this.state = JSON.parse(await fs.readFile(this.config.stateFile, "utf8"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    for (const job of this.state.jobs) {
      for (const item of job.items) if (item.status === "downloading") item.status = "queued";
      if (job.state === "running") Object.assign(job, { state: "paused", reason: "server_restarted" });
    }
  }

  /** Saves one at a time, because a cancel can arrive while the worker is saving. */
  save() {
    this.saving = (this.saving ?? Promise.resolve()).catch(() => {}).then(() => this.#write());
    return this.saving;
  }

  async #write() {
    await fs.mkdir(path.dirname(this.config.stateFile), { recursive: true });
    const tmp = `${this.config.stateFile}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(this.state, null, 1));
    await fs.rename(tmp, this.config.stateFile);
  }

  remainingToday() {
    if (this.state.day !== today()) Object.assign(this.state, { day: today(), usedToday: 0 });
    return Math.max(0, this.config.maxPerDay - this.state.usedToday);
  }

  get active() { return this.worker !== null; }

  /** With temporary set, papers go to the reading room and are never saved to the papers folder. */
  async start(inputs, { temporary = false } = {}) {
    if (this.worker) throw new Error("A job is already running. Wait for it or cancel it first.");
    const items = new Map();
    for (const input of inputs) {
      const doi = normalizeDoi(input);
      const key = doi ?? `invalid:${input}`;
      if (!items.has(key)) items.set(key, { doi: doi ?? String(input).slice(0, 100), status: doi ? "queued" : "invalid_doi" });
    }
    const job = { id: crypto.randomUUID().slice(0, 8), state: "running", temporary, items: [...items.values()] };
    this.state.jobs = [...this.state.jobs.slice(-49), job];
    this.#run(job);
    return job;
  }

  find(id) {
    const job = id ? this.state.jobs.find((j) => j.id === id) : this.state.jobs.at(-1);
    if (!job) throw new Error("No such job.");
    return job;
  }

  resume(id) {
    const job = this.find(id);
    if (this.worker) throw new Error("A job is already running.");
    if (job.state !== "paused") throw new Error(`This job is ${job.state}, so it cannot be resumed.`);
    Object.assign(job, { state: "running", reason: undefined });
    this.#run(job);
    return job;
  }

  async cancel(id) {
    const job = this.find(id);
    if (job.state === "finished") return job;
    job.state = "cancelled";
    for (const item of job.items) if (item.status === "queued") item.status = "cancelled";
    this.wake?.();
    await this.save();
    return job;
  }

  #run(job) {
    this.worker = this.#work(job)
      .catch(() => { if (job.state === "running") Object.assign(job, { state: "paused", reason: "internal_error" }); })
      .then(() => this.save())
      .catch(() => {})
      .finally(() => { this.worker = null; });
  }

  async #work(job) {
    await this.save();
    const pause = (reason) => Object.assign(job, { state: "paused", reason });
    let failuresInRow = 0;
    let visited = false;
    for (const item of job.items) {
      if (job.state !== "running") return;
      if (item.status !== "queued") continue;

      const known = this.state.files[item.doi];
      if (known && existsSync(path.join(this.config.papersDir, known))) {
        if (job.temporary) await this.reading.add(item.doi, path.join(this.config.papersDir, known));
        item.status = job.temporary ? "open" : "already_have";
        continue;
      }
      const check = await this.verify(item.doi);
      if (job.state !== "running") return;
      if (check.status !== "ok") { item.status = check.status; continue; }
      if (this.remainingToday() === 0) return pause("daily_cap");
      if (visited) await this.#sleep(this.config.delayMs);
      if (job.state !== "running") return;

      visited = true;
      item.status = "downloading";
      await this.save();
      const name = fileNameFor(item.doi);
      const result = await this.bridge.fetchPaper({ doi: item.doi, url: this.resolver + doiPath(item.doi), filename: name });
      if (result.pdfRequested) {
        this.remainingToday();
        this.state.usedToday += 1;
      }

      if (PAUSES.has(result.status)) {
        item.status = job.state === "running" ? "queued" : "cancelled";
        if (job.state === "running") pause(result.status);
        return;
      }
      item.status = OUTCOMES.has(result.status) ? result.status : "failed";
      if (item.status === "downloaded") item.status = await this.#keep(result.file, name, item.doi, check.title, job);
      await this.save();

      failuresInRow = ["downloaded", "open"].includes(item.status) ? 0 : failuresInRow + 1;
      if (failuresInRow >= FAILURES_BEFORE_PAUSE && job.items.some((i) => i.status === "queued")) {
        return pause("repeated_failures");
      }
    }
    if (job.state === "running") job.state = "finished";
  }

  /** Moves a finished download into the papers folder or the reading room, if it really is a PDF. */
  async #keep(file, name, doi, title, job) {
    try {
      if (typeof file !== "string") return "failed";
      const handle = await fs.open(file);
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(1024), 0, 1024, 0).finally(() => handle.close());
      if (!buffer.subarray(0, bytesRead).includes("%PDF-")) return "no_access";
      if (job.temporary) {
        // A job cancelled during this download leaves nothing behind.
        if (job.state === "running") await this.reading.add(doi, file);
        await fs.unlink(file);
        return job.state === "running" ? "open" : "cancelled";
      }
      await fs.mkdir(this.config.papersDir, { recursive: true });
      const target = path.join(this.config.papersDir, name);
      // Copy then delete, because the browser's download folder may be on another drive.
      await fs.copyFile(file, target);
      await fs.unlink(file);
      this.state.files[doi] = name;
      const index = path.join(this.config.papersDir, "index.csv");
      if (!existsSync(index)) await fs.writeFile(index, "doi,title,file,downloaded\n");
      await fs.appendFile(index, [doi, title, name, new Date().toISOString()].map(csv).join(",") + "\n");
      return "downloaded";
    } catch {
      return "failed";
    }
  }

  #sleep(ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);
      this.wake = () => { clearTimeout(timer); resolve(); };
    }).finally(() => { this.wake = null; });
  }
}
