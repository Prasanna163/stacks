import { rmSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { extractText } from "unpdf";
import { fileNameFor } from "./doi.js";

/** Papers held only while the LLM reads them. Each file is deleted on request, on a timer, or at exit. */
export class ReadingRoom {
  constructor({ dir, minutes, maxChars = 60000 }) {
    Object.assign(this, { dir, minutes, maxChars });
    this.open = new Map();
  }

  get size() { return this.open.size; }

  async add(doi, source) {
    await fs.mkdir(this.dir, { recursive: true });
    const file = path.join(this.dir, fileNameFor(doi));
    await fs.copyFile(source, file);
    clearTimeout(this.open.get(doi)?.timer);
    const timer = setTimeout(() => this.close([doi]).catch(() => {}), this.minutes * 60000).unref();
    this.open.set(doi, { file, timer });
  }

  async read(doi, firstPage = 1) {
    const entry = this.open.get(doi);
    if (!entry) throw new Error("This paper is not open for reading. Open it with open_papers first.");
    // verbosity 0 stops PDF.js logging to stdout, which carries the MCP protocol.
    const data = new Uint8Array(await fs.readFile(entry.file));
    const { totalPages, text } = await extractText({ data, verbosity: 0 });
    if (firstPage > totalPages) throw new Error(`This paper has ${totalPages} pages.`);
    const pages = [];
    let length = 0;
    for (let n = firstPage; n <= totalPages; n++) {
      const page = text[n - 1];
      if (pages.length && length + page.length > this.maxChars) break;
      pages.push(`[Page ${n}]\n${page}`);
      length += page.length;
    }
    const next = firstPage + pages.length;
    return { totalPages, nextPage: next <= totalPages ? next : null, hasText: text.some((t) => t.trim()), text: pages.join("\n\n") };
  }

  /** Deletes the given papers, or all of them. Returns how many were deleted. */
  async close(dois = [...this.open.keys()]) {
    let closed = 0;
    for (const doi of dois) {
      const entry = this.open.get(doi);
      if (!entry) continue;
      await fs.rm(entry.file, { force: true, maxRetries: 3 });
      clearTimeout(entry.timer);
      this.open.delete(doi);
      closed++;
    }
    return closed;
  }

  /** Synchronous so that it can run while the process exits. Also clears files left by a crash. */
  clear() {
    for (const { timer } of this.open.values()) clearTimeout(timer);
    this.open.clear();
    rmSync(this.dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
