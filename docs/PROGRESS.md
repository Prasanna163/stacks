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
