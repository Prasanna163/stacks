# Bulk paper downloader

An MCP server that takes a list of DOIs and downloads the papers through your own
browser, where you are signed in to MyLOFT. It works in two ways:

- **Keep**: save the PDFs to a folder for you. The LLM sees only DOIs, statuses and counts.
- **Read**: open papers for the LLM to assess or take data from, then delete them.
  Nothing goes to your papers folder.

The LLM never sees your login or the publisher's pages in either mode.

## What "temporary" covers

Papers opened for reading are deleted from this computer when the LLM closes them, after
two hours, or when the MCP server stops. Text that the LLM has read is different: it was
sent to the LLM's provider and stays in that conversation's history. Delete the
conversation too if it must not remain, and check the provider's retention terms. Some
publisher licences also restrict giving their papers to AI tools, so check that as well.

## Before you use it

Publisher licences and library policies often forbid automated or bulk downloading, and
a publisher can cut off a whole institute for it. Check your library's policy first, and
keep batches small. The tool:

- opens one paper at a time, with a fixed pause in between
- has a daily cap that only you can change
- opens every PDF in a tab, so MyLOFT counts it and its daily limit still applies
- stops at MyLOFT's limit page or a CAPTCHA, and does not try to get around either

## Setup

1. Run `npm install` in this folder.
2. In the browser where MyLOFT is installed, open `edge://extensions` (or
   `chrome://extensions`, `brave://extensions`), turn on Developer mode, choose
   **Load unpacked**, and pick the `extension` folder.
3. Sign in to MyLOFT as usual.
4. Add the server to your MCP client. Claude Code picks up `.mcp.json` when you open this
   folder. To have it everywhere, run this from this folder:

   ```powershell
   claude mcp add --scope user bulk-paper-downloader -- node "$PWD\server\index.js"
   ```

5. Ask Claude to check the setup, then give it your DOIs.

In the browser's download settings, turn off "Ask me what to do with each download", or
it will ask about every paper. Papers are saved in `papers/`, with a list in
`papers/index.csv`.

## Settings

Set these as environment variables in the MCP client's config. No tool can change them.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PAPERS_DIR` | `papers` in this folder | Where papers are saved |
| `MAX_PER_DAY` | 40 | PDFs requested per day (at most 200) |
| `READ_MINUTES` | 120 | How long a paper opened for reading may stay (5 to 1440) |
| `DELAY_SECONDS` | 20 | Pause between papers (at least 10) |

## Statuses

| Status | Meaning |
| --- | --- |
| `downloaded`, `already_have` | The PDF is in the papers folder |
| `open` | The paper can be read now, until it is closed |
| `invalid_doi`, `doi_not_found` | Not a DOI, or not registered with Crossref or doi.org |
| `doi_check_failed` | Crossref or doi.org could not be reached |
| `no_pdf_found` | The article page had no PDF link that the extension recognises |
| `no_access` | The PDF link led to something else, such as a purchase page |
| `wrong_article` | The page belongs to a different DOI |
| `failed` | The page or the download did not finish |

## Tests

```powershell
npm test
npm run test:browser
node test/live.js
```

`test:browser` runs the extension in throwaway Edge profiles beside a stand-in for
MyLOFT. `test/live.js` downloads one open-access article from PLOS.
