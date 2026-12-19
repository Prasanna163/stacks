// Copies the parts of MyLOFT that matter here: a PAC proxy with a login, and PDF counting.
chrome.proxy.settings.set({
  scope: "regular",
  value: { mode: "pac_script", pacScript: { data: "function FindProxyForURL(url, host) { return shExpMatch(host, '*.test') ? 'PROXY 127.0.0.1:__PROXY_PORT__' : 'DIRECT'; }" } },
});
chrome.webRequest.onAuthRequired.addListener(
  (details, done) => done(details.isProxy ? { authCredentials: { username: "user", password: "secret" } } : {}),
  { urls: ["<all_urls>"] }, ["asyncBlocking"]);
globalThis.pdfs = [];
chrome.webRequest.onHeadersReceived.addListener((details) => {
  const type = details.responseHeaders.find((h) => h.name.toLowerCase() === "content-type")?.value ?? "";
  if (details.statusCode === 200 && type.startsWith("application/pdf")) globalThis.pdfs.push(new URL(details.url).pathname);
  if (details.url.includes("over-limit")) chrome.tabs.update(details.tabId, { url: chrome.runtime.getURL("pdf-limit-exhausted.html") });
}, { urls: ["*://*/*"] }, ["responseHeaders"]);

// MyLOFT's other mode: move the tab to a rewritten host instead of using a proxy.
chrome.webNavigation.onBeforeNavigate.addListener(({ frameId, tabId, url }) => {
  const { hostname, pathname, search } = new URL(url);
  if (frameId === 0 && hostname === "publisher.test" && /rewrite|pdfft/.test(pathname)) {
    chrome.tabs.update(tabId, { url: `http://www-sciencedirect-com.institute.test${pathname}${search}` });
  }
});
