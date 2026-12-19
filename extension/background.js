import { inspectPage, readOpenPdf } from "./page.js";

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

function badge(text, title) {
  chrome.action.setBadgeText({ text });
  chrome.action.setTitle({ title: `Bulk Paper Downloader: ${title}` });
}

function connect() {
  if (socket) return;
  const ws = new WebSocket(SERVER);
  socket = ws;
  let heartbeat;
  const hello = () => ws.send(JSON.stringify({ type: "hello", version: chrome.runtime.getManifest().version }));
  ws.onopen = () => {
    badge("on", "connected");
    hello();
    // Traffic at least every 30 seconds also keeps this service worker alive.
    heartbeat = setInterval(hello, 20000);
  };
  ws.onclose = () => {
    clearInterval(heartbeat);
    if (socket === ws) socket = null;
    badge("", "waiting for the MCP server");
  };
  ws.onmessage = async ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.type === "reload") return chrome.runtime.reload();
    if (msg.type !== "fetch") return;
    let result;
    try { result = await fetchPaper(msg); } catch { result = { status: "failed", pdfRequested: true }; }
    if (ws.readyState !== WebSocket.OPEN) return;
    // Only a status or the PDF itself leaves the browser, and only to the local server.
    if (result.pdf) ws.send(new Blob([Uint32Array.of(msg.id), result.pdf]));
    else ws.send(JSON.stringify({ type: "result", id: msg.id, ...result }));
  };
}

chrome.runtime.onInstalled.addListener(connect);
chrome.runtime.onStartup.addListener(connect);
chrome.alarms.onAlarm.addListener(connect);
chrome.alarms.create("connect", { periodInMinutes: 0.5 });
connect();

// --- Downloading one paper ---

async function fetchPaper({ doi, url }) {
  const tab = await chrome.tabs.create({ url, active: false });
  let keepTab = false;
  try {
    const result = await fromArticlePage(tab.id, doi);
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

async function fromArticlePage(tabId, doi) {
  const page = await waitForPage(tabId, doi, (p) => p.pdfUrl || p.wrongArticle);
  if (page.limit) return { status: "limit_reached" };
  if (!page.ok) return { status: "failed" };
  if (page.isPdf) return { ...(await readPdf(page.url, tabId)), pdfRequested: true };
  if (page.challenge) return { status: "needs_user" };
  if (page.wrongArticle) return { status: "wrong_article" };
  if (!page.pdfUrl) return { status: "no_pdf_found" };
  return { ...(await openPdf(tabId, doi, page.pdfUrl)), pdfRequested: true };
}

/**
 * Opens the PDF in the tab first, as a person would. MyLOFT counts PDFs and enforces the
 * institute's daily limit on page loads only. It cannot see requests made by this extension,
 * so fetching the link without opening it would slip past that limit.
 */
async function openPdf(tabId, doi, pdfUrl) {
  // Some publishers send the PDF as an attachment, so opening the link starts a browser download. Stop that one.
  let attachment;
  const onCreated = (item) => {
    if (!samePath(item.url, pdfUrl)) return;
    attachment ??= item.finalUrl || item.url;
    chrome.downloads.cancel(item.id).then(() => chrome.downloads.erase({ id: item.id })).catch(() => {});
  };
  chrome.downloads.onCreated.addListener(onCreated);
  try {
    await chrome.tabs.update(tabId, { url: pdfUrl });
    const page = await waitForPage(tabId, doi, () => attachment);
    if (page.limit) return { status: "limit_reached" };
    if (attachment) return readPdf(attachment);
    if (page.isPdf) return readPdf(page.url, tabId);
    if (page.challenge) return { status: "needs_user" };
    return { status: page.ok ? "no_access" : "failed", detail: "no PDF opened" };
  } finally {
    chrome.downloads.onCreated.removeListener(onCreated);
  }
}

/**
 * Inspects the tab until it has what is needed. Publisher pages may keep loading trackers for
 * minutes, so a finished load is not required. A page with nothing useful gets 10 quiet seconds
 * to change, and a human check gets 15 seconds to pass by itself.
 */
async function waitForPage(tabId, doi, ready) {
  const end = Date.now() + PAGE_TIMEOUT;
  let url, quietSince, challengeSince;
  let page = { ok: false };
  while (Date.now() < end) {
    const tab = await chrome.tabs.get(tabId);
    if (/^(chrome-)?extension:/.test(tab.url)) return { ok: false, limit: tab.url.includes("pdf-limit-exhausted") };
    const now = Date.now();
    if (tab.url !== url || tab.status !== "complete") [url, quietSince] = [tab.url, now];
    const result = await chrome.scripting
      .executeScript({ target: { tabId }, func: inspectPage, args: [doi], injectImmediately: true })
      .then(([r]) => r?.result, () => null);
    page = { ok: Boolean(result), url: tab.url, ...result };
    if (page.isPdf || ready(page)) return page;
    challengeSince = page.challenge ? challengeSince ?? now : undefined;
    if (page.challenge ? now - challengeSince > 15000 : now - quietSince > 10000) return page;
    await sleep(500);
  }
  return page;
}

/** Reads a PDF that has just been opened in a tab. Not chrome.downloads: the browser may ask where to save each file. */
async function readPdf(url, tabId) {
  const tried = [];
  const isPdf = async (source, response, blob) => {
    tried.push(`${source} ${response.status} ${blob.type.slice(0, 40)} ${blob.size}`);
    return (await blob.slice(0, 1024).text()).includes("%PDF-");
  };
  try {
    const response = await fetch(url, { credentials: "include", signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT) });
    const pdf = await response.blob();
    if (await isPdf("extension", response, pdf)) return { status: "downloaded", pdf };
  } catch (error) { tried.push(`extension ${error.name}`); }

  // Some publishers refuse a second request from outside the page, so read it from the tab that shows it.
  if (tabId !== undefined) {
    try {
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: readOpenPdf });
      const pdf = await (await fetch(result.data)).blob();
      if (await isPdf("tab", result, pdf)) return { status: "downloaded", pdf };
    } catch (error) { tried.push(`tab ${error.name}`); }
  }
  return { status: "no_access", detail: tried.join("; ") };
}
