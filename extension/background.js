import { inspectPage } from "./page.js";

const SERVER = "ws://127.0.0.1:47163";
const PAGE_TIMEOUT = 45000;
const DOWNLOAD_TIMEOUT = 90000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// MyLOFT may move a link to another host, but it keeps the path and query.
const samePath = (a, b) => {
  const [x, y] = [new URL(a), new URL(b)];
  return x.pathname + x.search === y.pathname + y.search;
};
let socket = null;

// --- Link to the local MCP server ---

async function proxyActive() {
  // Not levelOfControl: it says "controllable" when MyLOFT was installed before this extension.
  const { value } = await chrome.proxy.settings.get({});
  return value.mode === "pac_script" || value.mode === "fixed_servers";
}

function badge(text, title) {
  chrome.action.setBadgeText({ text });
  chrome.action.setTitle({ title: `Bulk Paper Downloader: ${title}` });
}

function connect() {
  if (socket) return;
  const ws = new WebSocket(SERVER);
  socket = ws;
  let heartbeat;
  const send = async (type) => {
    const active = await proxyActive();
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, proxyActive: active, version: chrome.runtime.getManifest().version }));
  };
  ws.onopen = () => {
    badge("on", "connected");
    send("hello");
    // Traffic at least every 30 seconds also keeps this service worker alive.
    heartbeat = setInterval(() => send("ping"), 20000);
  };
  ws.onclose = () => {
    clearInterval(heartbeat);
    if (socket === ws) socket = null;
    badge("", "waiting for the MCP server");
  };
  ws.onmessage = async ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.type !== "fetch") return;
    let result;
    try { result = await fetchPaper(msg); } catch { result = { status: "failed", pdfRequested: true }; }
    // Only a status and the saved file's path leave the browser.
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "result", id: msg.id, ...result }));
  };
}

chrome.runtime.onInstalled.addListener(connect);
chrome.runtime.onStartup.addListener(connect);
chrome.alarms.onAlarm.addListener(connect);
chrome.alarms.create("connect", { periodInMinutes: 0.5 });
connect();

// --- Downloading one paper ---

async function fetchPaper({ doi, url, filename }) {
  const tab = await chrome.tabs.create({ url, active: false });
  let keepTab = false;
  try {
    const result = await fromArticlePage(tab.id, doi, filename);
    keepTab = result.status === "needs_user";
    if (keepTab) {
      badge("!", "a page needs your attention");
      await chrome.tabs.update(tab.id, { active: true });
    }
    return result;
  } finally {
    if (!keepTab) await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

async function fromArticlePage(tabId, doi, filename) {
  let page = await settledPage(tabId, doi);
  // Some publishers add the PDF link with a script after the page has loaded.
  for (let i = 0; i < 5 && page.ok && !page.isPdf && !page.challenge && !page.pdfUrl; i++) {
    await sleep(2000);
    page = await settledPage(tabId, doi);
  }
  if (page.limit) return { status: "limit_reached" };
  if (!page.ok) return { status: "failed" };
  if (page.isPdf) return save(page.url, filename);
  if (page.challenge) return { status: "needs_user" };
  if (page.wrongArticle) return { status: "wrong_article" };
  if (!page.pdfUrl) return { status: "no_pdf_found" };
  return { ...(await openPdf(tabId, doi, page.pdfUrl, filename)), pdfRequested: true };
}

/**
 * Opens the PDF in the tab first, as a person would. MyLOFT counts PDFs and enforces the
 * institute's daily limit on page loads only. It cannot see requests made by chrome.downloads,
 * so downloading the link directly would slip past that limit.
 */
async function openPdf(tabId, doi, pdfUrl, filename) {
  // Some publishers send the PDF as an attachment, so opening the link starts a download by itself.
  let attachment;
  const onCreated = (item) => { if (samePath(item.url, pdfUrl)) attachment ??= item.id; };
  chrome.downloads.onCreated.addListener(onCreated);
  try {
    await chrome.tabs.update(tabId, { url: pdfUrl });
    await sleep(1000);
    const page = await settledPage(tabId, doi, () => attachment !== undefined);
    if (page.limit) return { status: "limit_reached" };
    if (attachment !== undefined) return finished(attachment);
    if (page.isPdf) return save(page.url, filename);
    if (page.challenge) return { status: "needs_user" };
    return { status: page.ok ? "no_access" : "failed" };
  } finally {
    chrome.downloads.onCreated.removeListener(onCreated);
  }
}

/** Waits until the tab has stopped loading and redirecting, then inspects it. */
async function settledPage(tabId, doi, stopEarly = () => false) {
  const end = Date.now() + PAGE_TIMEOUT;
  let last = "";
  let stableSince = Date.now();
  let tab;
  while (Date.now() < end) {
    if (tab && stopEarly()) break;
    tab = await chrome.tabs.get(tabId);
    if (tab.url !== last || tab.status !== "complete") {
      last = tab.url;
      stableSince = Date.now();
    } else if (Date.now() - stableSince > 1500) break;
    await sleep(250);
  }
  if (/^(chrome-)?extension:/.test(tab.url)) return { ok: false, limit: tab.url.includes("pdf-limit-exhausted") };
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: inspectPage, args: [doi] });
    return { ok: Boolean(result), url: tab.url, ...result };
  } catch {
    return { ok: false };
  }
}

/** Saves a PDF that is already open in a tab. */
async function save(url, filename) {
  return finished(await chrome.downloads.download({ url, filename: `bulk-paper-downloader/${filename}`, conflictAction: "uniquify", saveAs: false }));
}

async function finished(id) {
  const end = Date.now() + DOWNLOAD_TIMEOUT;
  let item;
  do {
    await sleep(300);
    [item] = await chrome.downloads.search({ id });
  } while (item?.state === "in_progress" && Date.now() < end);
  if (item?.state === "in_progress") await chrome.downloads.cancel(id);
  if (item?.state !== "complete") return { status: "failed", pdfRequested: true };
  return { status: "downloaded", file: item.filename, pdfRequested: true };
}
