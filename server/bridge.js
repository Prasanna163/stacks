import { EventEmitter } from "node:events";
import { WebSocketServer } from "ws";

/** WebSocket link to the companion extension. Only that extension's origin may connect. */
export class Bridge extends EventEmitter {
  constructor({ port, extensionOrigin }) {
    super();
    Object.assign(this, { port, extensionOrigin, wss: null, socket: null, proxyActive: null });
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
        maxPayload: 64 * 1024,
        // Browsers set Origin themselves, so a web page cannot pass this check.
        verifyClient: ({ origin }) => origin === this.extensionOrigin,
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
    this.proxyActive = null;
    socket.on("error", () => {});
    socket.on("message", (data) => {
      let msg;
      try { msg = JSON.parse(data); } catch { return; }
      if (msg.type === "hello" || msg.type === "ping") {
        this.proxyActive = msg.proxyActive === true;
        this.extensionVersion = /^[\d.]{1,20}$/.test(msg.version) ? msg.version : "older than 0.1.1";
      }
      if (msg.type === "result") this.#settle(msg.id, msg);
      this.emit("message");
    });
    socket.on("close", () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.proxyActive = null;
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
    // The first message also says whether a proxy is active, so wait for that too.
    while (this.proxyActive === null && Date.now() < end) await new Promise((r) => setTimeout(r, 250));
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
