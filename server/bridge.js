import { WebSocketServer } from "ws";

/** WebSocket link to the companion extension. Only that extension's known origins may connect. */
export class Bridge {
  constructor({ port, extensionOrigins, expectedVersion }) {
    Object.assign(this, { port, extensionOrigins, expectedVersion, wss: null, socket: null, extensionVersion: null });
    this.pending = new Map();
    this.nextId = 1;
  }

  get connected() { return this.socket !== null; }

  listen() {
    if (this.wss) return Promise.resolve();
    this.opening ??= new Promise((resolve, reject) => {
      const wss = new WebSocketServer({
        host: "127.0.0.1",
        port: this.port,
        maxPayload: 200 * 1024 * 1024,
        // Browsers set Origin themselves, so a web page cannot pass this check.
        verifyClient: ({ origin }) => this.extensionOrigins.includes(origin),
      });
      wss.once("listening", () => { this.wss = wss; resolve(); });
      wss.once("error", reject);
      wss.on("connection", (socket) => this.#accept(socket));
    }).finally(() => { this.opening = null; });
    return this.opening;
  }

  #accept(socket) {
    if (this.socket) {
      // A second browser with the extension must not take over in the middle of a paper.
      socket.on("error", () => {});
      return socket.close(1013, "another browser is connected");
    }
    this.socket = socket;
    this.extensionVersion = null;
    socket.on("error", () => {});
    socket.on("message", (data, isBinary) => {
      // A paper: the request's id in 4 bytes, then the PDF.
      if (isBinary) return data.length > 4 && this.#settle(data.readUInt32LE(0), { status: "downloaded", pdfRequested: true, pdf: data.subarray(4) });
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (msg.type === "hello") {
        // Picks up extension updates on disk. Once only, in case the browser loaded it from another folder.
        if (this.expectedVersion && msg.version !== this.expectedVersion && !this.reloadSent && !this.pending.size) {
          this.reloadSent = true;
          return socket.send('{"type":"reload"}');
        }
        this.extensionVersion = /^[\d.]{1,20}$/.test(msg.version) ? msg.version : "unknown";
      }
      if (msg.type === "result") this.#settle(msg.id, msg);
    });
    socket.on("close", () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.extensionVersion = null;
      for (const id of [...this.pending.keys()]) this.#settle(id, { status: "browser_disconnected" });
    });
  }

  #settle(id, result) {
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    clearTimeout(entry.timer);
    entry.resolve(result);
  }

  async waitForExtension(ms) {
    const end = Date.now() + ms;
    while (this.extensionVersion === null && Date.now() < end) await new Promise((r) => setTimeout(r, 250));
    return this.connected;
  }

  fetchPaper(request, timeoutMs = 240000) {
    if (!this.socket) return Promise.resolve({ status: "browser_disconnected" });
    const id = this.nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.#settle(id, { status: "failed", pdfRequested: true }), timeoutMs);
      this.pending.set(id, { resolve, timer });
      this.socket.send(JSON.stringify({ type: "fetch", id, ...request }));
    });
  }

  close() {
    for (const client of this.wss?.clients ?? []) client.terminate();
    const wss = this.wss;
    this.wss = null;
    return new Promise((resolve) => (wss ? wss.close(() => resolve()) : resolve()));
  }
}
