<img src="docs/logo.png" alt="Stacks logo" width="240">

# Stacks

**Give your AI the papers it can't reach.**

Hand your AI assistant a list of DOIs. Stacks downloads the PDFs through your own browser,
where you are already signed in to your library, and gives them back to you. Your login never
leaves the browser, and the assistant only ever sees DOIs, statuses and counts.

Works with Claude Code, VS Code (Copilot agent mode), Codex and Cursor, and with any other tool
that speaks the Model Context Protocol (MCP).

## How it works

1. **You ask the assistant** for papers by DOI, in plain words.
2. **Stacks checks each DOI** against Crossref or doi.org, so a mistyped DOI is caught before anything is requested.
3. **Your browser fetches the paper.** A small browser extension opens the article in a tab where your
   library is already signed in, finds the PDF and saves it.
4. **Your library sees every paper.** Each PDF is opened in a tab, so your library's own counter and
   daily limit still apply.
5. **The assistant gets back a status for each DOI**, such as `downloaded` or `no_access`, and the PDFs
   stay in your papers folder.

Two pieces run on your computer: the **server** (`dist/server.js`), which your AI tool starts, and the
**browser extension** (`extension/`), which runs beside your library's own extension. They talk only
over `127.0.0.1`.

## What you get

- **Downloads you keep.** PDFs go to a papers folder you choose.
- **Read without keeping.** Ask the assistant to read papers for data instead. It reads the text,
  then the copies are deleted, after two hours at most.
- **Pauses, not workarounds.** When a publisher asks for a human check, or your library reaches its
  limit, the job pauses and leaves the tab open for you. Stacks never solves a CAPTCHA and never
  gets around a limit.
- **Limits you control.** At most three papers at once per publisher, a few seconds between papers
  from the same publisher, and a daily cap of 40 PDFs by default.

## Before you start

Many publisher licences and library policies forbid bulk downloading, and a publisher can cut off a
whole institute for it. Check your library's policy first.

You need:

- Node.js 20 or newer
- Microsoft Edge, Google Chrome or Brave, signed in to your library
- Git, to get this repository (not needed for Edge with Claude Code)

## Step 1: install the browser extension (once)

**Microsoft Edge:** [install Stacks from the Edge store](https://microsoftedge.microsoft.com/addons/detail/stacks/ilibjhcmkeiomppaeofkigcjkkdjcijl), then sign in to your library in Edge.

**Chrome or Brave:** it is not in the Chrome store yet, so load it by hand.

1. Get the code: `git clone https://github.com/Prasanna163/stacks` (or download the ZIP from GitHub).
2. Open `chrome://extensions` or `brave://extensions`.
3. Turn on **Developer mode**, click **Load unpacked**, and choose the `extension` folder.
4. Check that **Stacks** is listed and turned on.
5. Sign in to your library in that browser.

Keep the browser open while you download.

## Step 2: connect your AI tool

The Stacks server is in `dist/server.js`, so there is nothing to install for it. The Claude Code plugin
fetches it for you. For any other tool, get the code first:
`git clone https://github.com/Prasanna163/stacks`.

### Claude Code

Install the plugin:

```
/plugin marketplace add Prasanna163/stacks
/plugin install stacks@stacks
```

Or open the repository folder in Claude Code and approve the `stacks` server when asked (it comes from
`.mcp.json`).

### VS Code

Open the repository folder. VS Code reads `.vscode/mcp.json`, so the server appears under MCP
servers. Trust it when asked, then use Copilot in agent mode.

### Codex

Run this once, with the full path to the repository:

```
codex mcp add stacks -- node "C:/full/path/to/stacks/dist/server.js"
```

### Cursor

Save this as `.cursor/mcp.json` in your project, with the full path to `dist/server.js`:

```json
{
  "mcpServers": {
    "stacks": { "command": "node", "args": ["/full/path/to/stacks/dist/server.js"] }
  }
}
```

### Any other MCP client

Start the server with `node`, passing the full path to `dist/server.js`. It talks over stdio.

## Using it

Ask in plain words:

- "Download these papers: 10.1021/…, 10.1016/…" keeps the PDFs.
- "Read these papers and list the reported concentrations" reads them and deletes the copies.
- "Check the Stacks setup" tells you whether the browser extension is connected. The browser must be open.

If a job pauses, the reason is shown. Complete the human check in the tab Stacks left open, then ask
the assistant to resume the job.

## Where papers go

By default, papers go to `Papers/stacks` in your home folder. You can name a different folder for one
batch ("download these to `D:\Thesis\PFAS`"), or change the default with `PAPERS_DIR` in the server's
settings:

```json
{
  "mcpServers": {
    "stacks": {
      "command": "node",
      "args": ["dist/server.js"],
      "env": { "PAPERS_DIR": "D:\\Thesis\\PFAS" }
    }
  }
}
```

## Settings

Set these as environment variables for the server. No tool can change them.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PAPERS_DIR` | `~/Papers/stacks` | Where papers are saved (must be a full path) |
| `STACKS_DATA_DIR` | `~/.stacks` | Where the daily count and job state are kept |
| `MAX_PER_DAY` | 40 | PDFs requested per day (at most 200) |
| `DELAY_SECONDS` | 5 | Pause before each paper from the same publisher (at least 3) |

## Statuses

| Status | Meaning |
| --- | --- |
| `downloaded`, `already_have` | The PDF is saved (or was already there) |
| `open` | Read mode: the paper can be read until it is closed |
| `invalid_doi`, `doi_not_found` | Not a DOI, or not registered with Crossref or doi.org |
| `doi_check_failed` | Crossref or doi.org could not be reached |
| `no_pdf_found` | The article page had no PDF link that Stacks recognises |
| `no_access` | The PDF link led to something else, such as a purchase page |
| `wrong_article` | The page belongs to a different DOI |
| `failed` | The page or the download did not finish |

A paused job says why: `needs_user` when a publisher asks for a human check, or `limit_reached` when
the library's limit is hit.

## Limits and privacy

- Stacks never sees your library password or cookies, and never types into your library's pages.
- Read mode deletes papers when the assistant closes them, after two hours, or when the server stops.
  Text the assistant has read was sent to its provider and stays in that conversation.
- Some publisher licences restrict giving their papers to AI tools. Check that as well.
- Figures, scanned pages and complex tables may not come through in read mode.
- ACS, Elsevier, the Royal Society of Chemistry (RSC), Wiley and Nature have been tested with real
  subscriptions on live pages. Taylor & Francis, SAGE, Science and IEEE have rules built in but are
  not yet confirmed on live pages. Other publishers may also work; please report what you find.

## Development

```
npm install
npm run build          # rebuilds dist/server.js, which the plugin and .mcp.json use
npm test               # unit tests
npm run test:browser   # runs the real extension in a throwaway Edge profile
node test/live.js      # downloads one open-access paper through your real browser
```

Run `npm run build` before you commit, so `dist/server.js` matches the source.

## License

MIT. See [LICENSE](LICENSE).
