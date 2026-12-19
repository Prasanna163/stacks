#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { Bridge } from "./bridge.js";
import { config } from "./config.js";
import { Queue } from "./queue.js";

const IDLE_MS = 10 * 60 * 1000;
// The extension retries its connection every 30 seconds.
const CONNECT_WAIT_MS = 35000;

const NEXT_STEP = {
  needs_user: "The publisher is asking for a human check. The user should complete it in the tab left open in their browser, then the job can be resumed.",
  limit_reached: "MyLOFT reports that the institute's daily PDF limit is reached. Resume tomorrow. Do not try to work around it.",
  daily_cap: "This tool's own daily cap is reached. Resume tomorrow.",
  browser_disconnected: "The browser closed or the extension stopped. The user should open the browser, then the job can be resumed.",
  repeated_failures: "Several papers in a row failed. The user should check that they are signed in to MyLOFT, then the job can be resumed.",
  server_restarted: "The server restarted during this job. It can be resumed.",
  internal_error: "The job stopped on an internal error. It can be resumed.",
};

const bridge = new Bridge(config);
const queue = new Queue({ bridge, config });
let idleTimer;

// Each MCP client starts its own server, so the port is held only while it is in use.
async function open() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(function release() {
    if (queue.active) idleTimer = setTimeout(release, IDLE_MS).unref();
    else bridge.close();
  }, IDLE_MS).unref();
  if (bridge.wss) return;
  try {
    await bridge.listen();
  } catch (error) {
    if (error.code === "EADDRINUSE") throw new Error("Another session is using the downloader. Wait 10 minutes after its last use, or close it.");
    throw error;
  }
  await queue.load();
}

function report(job) {
  const counts = {};
  for (const { status } of job.items) counts[status] = (counts[status] ?? 0) + 1;
  return {
    job_id: job.id, state: job.state, reason: job.reason, next_step: NEXT_STEP[job.reason], counts,
    papers: job.items.map(({ doi, status }) => ({ doi, status })), remaining_today: queue.remainingToday(),
  };
}

const server = new McpServer({ name: "bulk-paper-downloader", version: "0.1.0" });

function tool(name, description, inputSchema, run) {
  server.registerTool(name, { description, inputSchema }, async (args) => {
    try {
      await open();
      return { content: [{ type: "text", text: JSON.stringify(await run(args), null, 1) }] };
    } catch (error) {
      return { isError: true, content: [{ type: "text", text: error.message }] };
    }
  });
}

const jobId = { job_id: z.string().optional().describe("Defaults to the most recent job") };

tool("check_setup", "Check that the user's browser extension is connected and a MyLOFT proxy looks active. Can take 35 seconds.", {}, async () => {
  const connected = await bridge.waitForExtension(CONNECT_WAIT_MS);
  return {
    extension_connected: connected,
    myloft_proxy_active: connected ? bridge.proxyActive : null,
    note: "myloft_proxy_active is a hint. It can be false on campus or with institutes that do not use a proxy.",
    papers_folder: config.papersDir, remaining_today: queue.remainingToday(), seconds_between_papers: config.delayMs / 1000,
  };
});

tool("download_papers",
  "Download papers by DOI through the user's own signed-in browser, one at a time. Runs in the background: use get_progress to follow it. Use only DOIs from the user or a verified source. Each DOI is checked against Crossref or doi.org first.",
  { dois: z.array(z.string().max(400)).min(1).max(200) },
  async ({ dois }) => {
    if (!(await bridge.waitForExtension(CONNECT_WAIT_MS))) throw new Error("The browser extension is not connected. The user should open the browser where it is installed.");
    return report(await queue.start(dois));
  });

tool("get_progress", "Status of a download job. Papers take about half a minute each, so do not poll rapidly.", jobId, ({ job_id }) => report(queue.find(job_id)));

tool("resume_job", "Resume a paused job after the reason for the pause is resolved.", jobId, async ({ job_id }) => {
  if (!(await bridge.waitForExtension(CONNECT_WAIT_MS))) throw new Error("The browser extension is not connected.");
  return report(queue.resume(job_id));
});

tool("cancel_job", "Cancel a job. A paper already downloading finishes first.", jobId, async ({ job_id }) => report(await queue.cancel(job_id)));

await server.connect(new StdioServerTransport());
process.stdin.on("close", () => process.exit(0));
