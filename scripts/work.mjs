/**
 * One-command local work mode: starts Astro dev bound to 127.0.0.1 only
 * and opens the Studio Ops Console (/studio/ops/) in the default browser.
 *
 * Usage: node scripts/work.mjs [--port 4321] [--no-open]
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadSiteConfig } from "./lib/load-config.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const siteConfig = loadSiteConfig(root);
const astroBin = path.join(root, "node_modules", "astro", "bin", "astro.mjs");

const args = process.argv.slice(2);
let port = "4321";
const noOpen = args.includes("--no-open");
const portIdx = args.indexOf("--port");
if (portIdx >= 0 && args[portIdx + 1]) {
  const candidate = String(args[portIdx + 1]).trim();
  if (/^\d{2,5}$/.test(candidate)) port = candidate;
}

const baseUrl = `http://127.0.0.1:${port}`;
const entryUrl = `${baseUrl}/studio/ops/`;

function openBrowser(url) {
  if (process.platform === "win32") {
    spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
  } else if (process.platform === "darwin") {
    spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
  } else {
    spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
  }
}

const child = spawn(process.execPath, [astroBin, "dev", "--host", "127.0.0.1", "--port", port], {
  cwd: root,
  stdio: "inherit",
  env: {
    ...process.env,
    ASTRO_TELEMETRY_DISABLED: "1",
  },
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (!child.killed) child.kill(signal);
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

child.on("exit", (code) => {
  process.exit(code ?? 0);
});

async function waitUntilReady() {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline && !shuttingDown) {
    try {
      const res = await fetch(`${baseUrl}/api/studio/meta/`);
      if (res.ok) {
        console.log("\n==================================================");
        console.log(`  ${siteConfig.siteName} Local Studio Ready (127.0.0.1 only)`);
        console.log(`  Ops & Health  : ${baseUrl}/studio/ops/`);
        console.log(`  Writer        : ${baseUrl}/studio/`);
        console.log(`  GSC Cockpit   : ${baseUrl}/studio/gsc/`);
        console.log(`  Content Graph : ${baseUrl}/studio/graph/`);
        console.log("  Press Ctrl+C to exit work mode");
        console.log("==================================================\n");
        if (!noOpen) openBrowser(entryUrl);
        return;
      }
    } catch {
      /* server still starting */
    }
    await new Promise((r) => setTimeout(r, 400));
  }
}

void waitUntilReady();
