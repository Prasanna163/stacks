# Bulk paper downloader

Give your AI assistant a list of DOIs. It downloads the PDFs through your own browser,
where you are already signed in to your library (for example MyLOFT). The assistant
receives DOIs, statuses and counts. It never sees your login or the publisher's pages.
If you ask it to read papers without keeping them, it reads them and then deletes them.

Works with Claude Code, VS Code (Copilot agent mode) and Codex. Any other MCP client can
use it too.

## Before you use it

Publisher licences and library policies often forbid automated or bulk downloading, and a
publisher can cut off a whole institute for it. Check your library's policy first. The tool:

- downloads at most three papers at once from a publisher, and at most three publishers at once
- waits a few seconds before each paper from the same publisher
- has a daily cap (40 PDFs by default)
- opens every PDF in a tab, so your library's own counter still applies
- stops at your library's limit page or a human check, and does not try to get around either

## What you need

- Node.js 20 or newer
- Microsoft Edge, Google Chrome or Brave, signed in to your library
- Git, to get this repository

## Step 1: install the browser extension (once)

1. Get the code: `git clone https://github.com/<owner>/bulk-paper-downloader` (or download the ZIP).
2. Open `edge://extensions` (or `chrome://extensions`, `brave://extensions`).
3. Turn on **Developer mode**, click **Load unpacked**, and choose the `extension` folder.
4. Check that "Bulk Paper Downloader (MyLOFT companion)" is listed and turned on.
5. Sign in to your library in that browser.

Keep the browser open while you download. The extension updates itself when the tool is updated.

## Step 2: connect your AI tool

The server is in `dist/server.js`, so there is nothing to install for it.

### Claude Code

Open the repository folder in Claude Code and approve the `bulk-paper-downloader` server
when asked (it comes from `.mcp.json`). Or install it as a plugin from anywhere:

```
/plugin marketplace add <owner>/bulk-paper-downloader
/plugin install bulk-paper-downloader@bulk-paper-downloader
```

### VS Code

Open the repository folder. VS Code reads `.vscode/mcp.json`, so the server appears under
MCP servers. Trust it when asked, and use Copilot in agent mode.

### Codex

Run this once, with the full path to the repository:

```
codex mcp add bulk-paper-downloader -- node "C:/full/path/to/bulk-paper-downloader/dist/server.js"
```

### Any other MCP client

Start the server with the command `node` and the argument set to the full path of
`dist/server.js`. It talks over stdio.

## Using it

Ask in plain words:

- "Download these papers: 10.1021/…, 10.1016/…" keeps the PDFs.
- "Read these papers and list the reported concentrations" reads them and deletes the copies.

Start by asking the assistant to check the setup. It reports whether the browser extension
is connected. The browser must be open.

## Where papers go

By default, papers go to `Papers/bulk-paper-downloader` in your home folder. You can choose
another folder for one batch ("download these to `D:\Thesis\PFAS`"), or set the default by
setting `PAPERS_DIR` in the MCP server's environment:

```json
{
  "mcpServers": {
    "bulk-paper-downloader": {
      "command": "node",
      "args": ["dist/server.js"],
      "env": { "PAPERS_DIR": "D:\\Thesis\\PFAS" }
    }
  }
}
```

## Settings

Set these as environment variables for the MCP server. No tool can change them.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PAPERS_DIR` | `~/Papers/bulk-paper-downloader` | Where papers are saved (must be a full path) |
| `BPD_DATA_DIR` | `~/.bulk-paper-downloader` | Where the daily count and job state are kept |
| `MAX_PER_DAY` | 40 | PDFs requested per day (at most 200) |
| `DELAY_SECONDS` | 5 | Pause before each paper from the same publisher (at least 3) |

## Statuses

| Status | Meaning |
| --- | --- |
| `downloaded`, `already_have` | The PDF is saved (or was already there) |
| `open` | Read mode: the paper can be read until it is closed |
| `invalid_doi`, `doi_not_found` | Not a DOI, or not registered with Crossref or doi.org |
| `doi_check_failed` | Crossref or doi.org could not be reached |
| `no_pdf_found` | The article page had no PDF link that the extension recognises |
| `no_access` | The PDF link led to something else, such as a purchase page |
| `wrong_article` | The page belongs to a different DOI |
| `failed` | The page or the download did not finish |

A paused job says why (for example `needs_user` when a publisher asks for a human check, or
`limit_reached` when the library's limit is hit). Complete the check in the browser tab that
opened, then ask the assistant to resume the job.

## Limits and privacy

- Read mode deletes papers from this computer when the assistant closes them, after two hours,
  or when the server stops. Text the assistant has read was sent to its provider and stays in
  that conversation. Delete the conversation too if that matters, and check the provider's terms.
- Some publisher licences restrict giving their papers to AI tools. Check that as well.
- Figures, scanned pages and complex tables may not come through in read mode.

## Development

```
npm install
npm run build      # rebuilds dist/server.js, which the plugin and .mcp.json use
npm test           # unit tests
npm run test:browser   # runs the real extension in a throwaway Edge profile
node test/live.js  # downloads one open-access paper through your real browser
```

Run `npm run build` before you commit, so `dist/server.js` matches the source.
