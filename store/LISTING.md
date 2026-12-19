# Store listing

Copy these into the Chrome Web Store and Microsoft Edge Add-ons forms.

| Field | Value |
| --- | --- |
| Package | `stacks-extension-0.2.0.zip` |
| Name | Stacks |
| Category | Chrome: Tools. Edge: Productivity |
| Language | English |
| Website | https://stacks-pied.vercel.app |
| Privacy policy | https://stacks-pied.vercel.app/privacy.html |
| Logo | Edge: `edge-logo-300.png`. Chrome: `../extension/icons/icon-128.png` |
| Screenshot | `screenshot-1280x800.png` |
| Small promo tile | `chrome-promo-440x280.png` |

## Short description

Downloads papers by DOI through your own browser session, on request from the local MCP server.

## Description

Stacks lets your AI assistant download research papers through your own browser, using the library access you already have.

Give your assistant a list of DOIs. Stacks opens each article in a background tab, finds the PDF and passes it to the Stacks program on your computer, which saves it in your papers folder.

This extension does nothing by itself. It needs the free Stacks program, which works with Claude Code, VS Code, Codex, Cursor and other MCP clients. Setup: https://stacks-pied.vercel.app

- Your password and cookies are never read.
- Every PDF is opened in a tab, so your library's own counter and limits can still apply.
- It stops at human checks and library limits, and does not try to get around them.

Check your library's policy first. Some publisher licences do not allow bulk downloading.

## Single purpose

Download the papers the user asks for, by DOI, and hand each PDF to the Stacks program on the same computer.

## Permission reasons

- **Host access (all sites):** A DOI can lead to any publisher, and many libraries rewrite publisher addresses to their own domain, so the sites cannot be listed in advance. The extension only acts in tabs it opened itself for a requested DOI.
- **tabs:** Opens each article in a tab, follows its address to the PDF, and closes the tab afterwards.
- **scripting:** Finds the PDF link on the article page, detects a human check, and reads the opened PDF.
- **downloads:** When a publisher sends the PDF as a file download, cancels that one duplicate download, because Stacks saves the PDF itself.
- **alarms:** Reconnects to the Stacks program on the same computer.

## Remote code

No. All code is in the package.

## Data use

Handles website content: the article page and PDF for papers the user asks for. It goes only to the Stacks program on the user's computer. If the user asks their AI assistant to read a paper, that program passes the text to the assistant. Nothing is sold, used for advertising or sent to the developer.

## Notes for reviewers

The extension waits for a program on 127.0.0.1:47163, so it shows no activity alone. To test: install Node.js 20, get the Stacks program from its repository, connect it to an MCP client, and ask for an open-access DOI such as 10.1371/journal.pone.0000217. No account is needed for open-access papers.
