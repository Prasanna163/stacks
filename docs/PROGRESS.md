# Progress notes

## 2026-12-19: design

Goal: give an MCP client a list of DOIs and have the PDFs downloaded through the
user's own browser, where MyLOFT is signed in. The LLM sees DOIs, statuses and counts.

What MyLOFT (3.2.58) does, from reading the installed extension:

- It sets a PAC proxy for the institute's subscribed domains and answers the proxy
  login itself. It has no download command that another program can call.
- It counts PDFs and enforces a daily limit set by the institute. Over the limit it
  redirects the tab to its own `pdf-limit-exhausted.html` page.

Decisions:

- A companion extension runs beside MyLOFT in the same browser. It opens the article
  page, finds the PDF link and uses the browser's download API. MyLOFT is not modified,
  and its storage and token are never read.
- The server and the extension talk over a WebSocket on 127.0.0.1. The server accepts
  only the companion extension's fixed origin.
- One paper at a time, a fixed pause between papers, and a daily cap set only by
  environment variable.
- No CAPTCHA solving and no bot-detection workarounds. The queue pauses and the user decides.

## 2026-12-19: first working version

- Built the server (`server/`) and the companion extension (`extension/`).
- Found in testing: requests made with `chrome.downloads` are invisible to other
  extensions' `webRequest` listeners, so MyLOFT would not have counted those PDFs. The
  extension now opens each PDF in a tab first, then saves it.
- Works in Edge 159 with a stand-in for MyLOFT (PAC proxy with a login, PDF counting,
  limit page), and with one real open-access article from PLOS without MyLOFT.

Not tested yet:

- The real MyLOFT extension with a signed-in account.
- Subscribed publishers. The link rules for ScienceDirect, Wiley, ACS, Taylor & Francis,
  SAGE, Science and IEEE come from known URL patterns and have not been run on live pages.

## 2026-12-19: temporary reading

- Expected use is one-off batches of 20 to 25 papers, often to collect data and then
  delete the files. So `open_papers`, `read_paper` and `close_papers` hold a paper only
  while the LLM reads it. `download_papers` still keeps files and never shows their text.
- Only text is extracted. Figures, scans and complex tables may need the PDF itself.
- Fixed: two browsers with the extension used to replace each other's connection and stall
  a download. The first one connected now keeps the link, and others wait.
- The extension is loaded in the real Edge and connects. MyLOFT's proxy was not active at
  that time, so no paper has gone through the real MyLOFT yet.
- MyLOFT has two modes. `SQUID` uses a browser proxy. `REWRITE` moves the tab to
  `www-example-com.<institute host>` and sets no proxy, so "no proxy active" does not mean
  signed out. The extension (0.1.1) now recognises publishers at rewritten addresses.
- First real run: DOIs check out, but Edge's "ask where to save" prompt held the download.
  The extension now opens the PDF in a tab (MyLOFT counts it), reads it itself and sends it
  to the server, so no download prompt appears and nothing touches the Downloads folder.
- The extension no longer waits for pages to finish loading, and reloads itself once when
  its files on disk are newer (from 0.1.3 on).
- Removed: the proxy hint (misleading, and needed a permission), `index.csv`, `READ_MINUTES`.
- Extension 0.1.4 in the real Edge with MyLOFT: three ACS papers (2018, 2019, 2026)
  downloaded in about 8 seconds each, and each file's title matches Crossref.
  ScienceDirect stopped at a human check on the article page, before any PDF was requested.
- ScienceDirect: after the user completed its human check once, the PDF opened in the tab
  but the extension's own request for it was refused. From 0.1.5 the extension then reads
  it from the tab instead. `item.detail` in `data/state.json` records what each attempt
  returned when a paper fails. No tool returns it.
- All 10 test papers (3 ACS, 7 Elsevier) downloaded through the real Edge and MyLOFT. The
  title and DOI in every file match Crossref. Six Elsevier papers took 164 seconds.

Still untested on live pages: Wiley, Taylor & Francis, SAGE, Science, IEEE. Also not
confirmed: that the institute's own counter in MyLOFT goes up by one per paper.

## 2026-12-19: speed

- The user needs it faster than by hand. Of 164 seconds for six papers, 100 were pauses.
  Now up to three publishers run side by side (grouped by DOI prefix), and the pause is 5
  seconds per publisher instead of 20 overall.
- A human check at one publisher no longer stops the others.
- The user asked for real parallel downloads, so each publisher now gets up to three papers
  at once. The first paper goes alone to catch a human check or a missing login.
- Save folder: a batch can name a full folder path, and the default comes from `PAPERS_DIR`.
  Papers already in the state under an older file name are copied to the new folder
  instead of being downloaded again.
- Release layout: `dist/server.js` is a single bundle (`npm run build`), so the Claude plugin
  and `.mcp.json` need no `npm install`. Papers default to `~/Papers/bulk-paper-downloader`
  so that a plugin update cannot delete them. Versions are 0.2.0 everywhere.
- The Claude plugin and marketplace files were written from the official docs. The Claude
  CLI is not installed here, so `claude plugin validate` has not been run.
