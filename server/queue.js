import crypto from "node:crypto";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { doiPath, fileNameFor, normalizeDoi, verifyDoi } from "./doi.js";

const OUTCOMES = new Set(["downloaded", "no_pdf_found", "no_access", "wrong_article", "failed"]);
// These leave the paper queued, because the next one would hit the same wall.
const PAUSES = new Set(["needs_user", "limit_reached", "browser_disconnected"]);
const FAILURES_BEFORE_PAUSE = 3;
const PUBLISHERS_AT_ONCE = 3;
const PAPERS_AT_ONCE = 3; // per publisher

const today = () => new Date().toLocaleDateString("en-CA");

export class Queue {
  constructor({ bridge, config, reading, verify = verifyDoi, resolver = "https://doi.org/" }) {
    Object.assign(this, { bridge, config, reading, verify, resolver, worker: null, stop: null, inFlight: 0, checking: Promise.resolve() });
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
  async start(inputs, { temporary = false, folder = this.config.papersDir } = {}) {
    if (this.worker) throw new Error("A job is already running. Wait for it or cancel it first.");
    if (!path.isAbsolute(folder)) throw new Error("The folder must be a full path, such as D:\\Papers.");
    // Fails here for a bad folder, before any paper is requested.
    if (!temporary) await fs.mkdir(folder, { recursive: true });
    const items = new Map();
    for (const input of inputs) {
      const doi = normalizeDoi(input);
      const key = doi ?? `invalid:${input}`;
      if (!items.has(key)) items.set(key, { doi: doi ?? String(input).slice(0, 100), status: doi ? "queued" : "invalid_doi" });
    }
    const job = { id: crypto.randomUUID().slice(0, 8), state: "running", temporary, folder, items: [...items.values()] };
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
    this.stop?.abort();
    await this.save();
    return job;
  }

  #run(job) {
    this.stop = new AbortController();
    this.inFlight = 0;
    this.worker = this.#work(job)
      .catch(() => { if (job.state === "running") Object.assign(job, { state: "paused", reason: "internal_error" }); })
      .then(() => this.save())
      .catch(() => {})
      .finally(() => { this.worker = null; });
  }

  /** Publishers run side by side. */
  async #work(job) {
    await this.save();
    const lanes = new Map();
    for (const item of job.items) {
      if (item.status !== "queued") continue;
      // The DOI prefix stands in for the publisher.
      const prefix = item.doi.split("/")[0];
      lanes.set(prefix, [...(lanes.get(prefix) ?? []), item]);
    }
    const waiting = [...lanes.values()];
    const reasons = [];
    await Promise.all(Array.from({ length: PUBLISHERS_AT_ONCE }, async () => {
      while (waiting.length && job.state === "running") reasons.push(await this.#lane(job, waiting.shift()));
    }));
    if (job.state !== "running") return;
    const reason = reasons.find(Boolean);
    Object.assign(job, reason ? { state: "paused", reason } : { state: "finished" });
  }

  /** Returns the reason if this publisher had to stop early. */
  async #lane(job, items) {
    const lane = { items: [...items], failuresInRow: 0, reason: undefined };
    // The first paper goes alone, so a human check or a missing login shows up once and not in three tabs.
    await this.#download(job, lane, 1);
    await Promise.all(Array.from({ length: PAPERS_AT_ONCE }, () => this.#download(job, lane)));
    return lane.reason;
  }

  async #download(job, lane, limit = Infinity) {
    const pauseAll = (reason) => {
      if (job.state !== "running") return;
      Object.assign(job, { state: "paused", reason });
      this.stop.abort();
    };
    const stopped = () => lane.reason || job.state !== "running";
    let visited = 0;
    while (lane.items.length && visited < limit && !stopped()) {
      const item = lane.items.shift();
      // Older entries hold only a file name, which resolves to the default folder.
      const known = path.resolve(this.config.papersDir, this.state.files[item.doi] ?? "");
      if (this.state.files[item.doi] && existsSync(known)) {
        if (!job.temporary && path.dirname(known) === path.resolve(job.folder)) item.status = "already_have";
        else item.status = await this.#keep(await fs.readFile(known), fileNameFor(item.doi), item.doi, job);
        continue;
      }
      // Crossref rejects parallel lookups, so they queue up here.
      const check = await (this.checking = this.checking.then(() => this.verify(item.doi)));
      if (stopped()) return;
      if (check !== "ok") { item.status = check; continue; }
      if (visited) await sleep(this.config.delayMs, null, { signal: this.stop.signal }).catch(() => {});
      if (stopped()) return;
      if (this.remainingToday() <= this.inFlight) return pauseAll("daily_cap");

      visited += 1;
      item.status = "downloading";
      this.inFlight += 1;
      await this.save();
      const result = await this.bridge.fetchPaper({ doi: item.doi, url: this.resolver + doiPath(item.doi) });
      this.inFlight -= 1;
      if (result.pdfRequested) {
        this.remainingToday();
        this.state.usedToday += 1;
      }

      if (PAUSES.has(result.status)) {
        item.status = job.state === "cancelled" ? "cancelled" : "queued";
        // Only this publisher is asking for a human check, so the others can carry on.
        if (result.status === "needs_user") lane.reason = result.status;
        else pauseAll(result.status);
        return;
      }
      item.status = OUTCOMES.has(result.status) ? result.status : "failed";
      // For debugging. It stays in state.json and no tool returns it.
      if (result.detail) item.detail = String(result.detail).slice(0, 300);
      if (item.status === "downloaded") item.status = await this.#keep(result.pdf, fileNameFor(item.doi), item.doi, job);
      await this.save();

      lane.failuresInRow = ["downloaded", "open"].includes(item.status) ? 0 : lane.failuresInRow + 1;
      if (lane.failuresInRow >= FAILURES_BEFORE_PAUSE && lane.items.length) lane.reason ??= "repeated_failures";
    }
  }

  /** Puts a paper in the job's folder or the reading room, if it really is a PDF. */
  async #keep(pdf, name, doi, job) {
    if (!pdf?.subarray(0, 1024).includes("%PDF-")) return "no_access";
    // A job cancelled during this download leaves nothing behind.
    if (job.state === "cancelled") return "cancelled";
    try {
      if (job.temporary) {
        await this.reading.add(doi, pdf);
        return "open";
      }
      const file = path.join(job.folder, name);
      await fs.mkdir(job.folder, { recursive: true });
      await fs.writeFile(file, pdf);
      this.state.files[doi] = file;
      return "downloaded";
    } catch {
      return "failed";
    }
  }
}
