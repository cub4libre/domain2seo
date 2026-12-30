/**
 * Interactive site initializer (`npm run init`).
 * Lets anyone clone domain2seo, bring a domain, and configure their own SEO/GEO site in 60 seconds.
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { PROJECT_ROOT, loadSiteConfig } from "./lib/load-config.mjs";

function slugifyWorker(name) {
  return (
    String(name || "domain2seo-site")
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/[^a-z0-9-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "domain2seo-site"
  );
}

function normalizeUrl(raw) {
  const s = String(raw || "").trim().replace(/\/+$/, "");
  if (!s) return "https://example.com";
  if (/^https?:\/\//i.test(s)) return s;
  return `https://${s}`;
}

async function main() {
  const rl = readline.createInterface({ input, output });
  const current = loadSiteConfig(PROJECT_ROOT);

  console.log("\n=== domain2seo · Interactive Site Setup ===\n");
  console.log("Press Enter to keep the default value shown in brackets.\n");

  const siteName =
    (await rl.question(`Brand / Site name [${current.siteName}]: `)).trim() ||
    current.siteName;
  const siteUrlRaw =
    (await rl.question(`Live domain URL [${current.siteUrl}]: `)).trim() ||
    current.siteUrl;
  const siteUrl = normalizeUrl(siteUrlRaw);
  const author =
    (await rl.question(`Default author [${siteName} Editorial]: `)).trim() ||
    `${siteName} Editorial`;

  const localesRaw =
    (
      await rl.question(
        `Enabled locales comma-separated (e.g. "en" or "en,zh-CN") [en,zh-CN]: `
      )
    ).trim() || "en,zh-CN";
  const enabledLocales = [
    ...new Set(
      localesRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    ),
  ];
  const sourceLocale = enabledLocales[0] || "en";

  const funnelAnswer = (
    await rl.question("Enable two-hop monetization funnel CTAs/Nudges? (y/n) [y]: ")
  )
    .trim()
    .toLowerCase();
  const funnelEnabled = funnelAnswer !== "n" && funnelAnswer !== "no";

  let promoCode = current.funnel?.promoCode || "";
  if (funnelEnabled) {
    promoCode =
      (
        await rl.question(
          `Promo / referral code (leave blank if URL-only) [${promoCode}]: `
        )
      ).trim();
  }

  const workerDefault = slugifyWorker(siteName);
  const workerName =
    (
      await rl.question(`Cloudflare Worker name [${workerDefault}]: `)
    ).trim() || workerDefault;

  const cleanDemoAnswer = (
    await rl.question(
      "Keep demo articles so you can preview immediately? (y/n) [y]: "
    )
  )
    .trim()
    .toLowerCase();
  const wipeDemo = cleanDemoAnswer === "n" || cleanDemoAnswer === "no";

  rl.close();

  // 1. Update site.config.json
  const nextConfig = {
    ...current,
    siteName,
    siteUrl,
    author,
    sourceLocale,
    defaultLocale: sourceLocale,
    funnel: {
      ...current.funnel,
      enabled: funnelEnabled,
      promoCode: funnelEnabled ? promoCode : "",
      codedUrlPatterns:
        funnelEnabled && promoCode ? [`ref=${promoCode}`] : [],
    },
  };
  fs.writeFileSync(
    path.join(PROJECT_ROOT, "site.config.json"),
    JSON.stringify(nextConfig, null, 2) + "\n",
    "utf8"
  );

  // 2. Update content/locales/registry.json
  const regPath = path.join(PROJECT_ROOT, "content", "locales", "registry.json");
  const reg = JSON.parse(fs.readFileSync(regPath, "utf8"));
  reg.defaultLocale = sourceLocale;
  const knownCodes = new Set(reg.locales.map((l) => l.code));
  for (const l of reg.locales) {
    const on = enabledLocales.includes(l.code);
    l.enabled = on;
    l.defaultIndexPolicy = on ? "index" : "noindex";
  }
  for (const code of enabledLocales) {
    if (!knownCodes.has(code)) {
      reg.locales.push({
        code,
        label: code,
        urlSegment: code,
        defaultIndexPolicy: "index",
        enabled: true,
      });
    }
  }
  fs.writeFileSync(regPath, JSON.stringify(reg, null, 2) + "\n", "utf8");

  // 3. Update wrangler.jsonc
  const wranglerPath = path.join(PROJECT_ROOT, "wrangler.jsonc");
  if (fs.existsSync(wranglerPath)) {
    const wrangler = fs
      .readFileSync(wranglerPath, "utf8")
      .replace(/"name"\s*:\s*"[^"]+"/, `"name": "${slugifyWorker(workerName)}"`);
    fs.writeFileSync(wranglerPath, wrangler, "utf8");
  }

  // 4. Update public/robots.txt
  fs.writeFileSync(
    path.join(PROJECT_ROOT, "public", "robots.txt"),
    `User-agent: *\nAllow: /\nDisallow: /studio/\n\nSitemap: ${siteUrl}/sitemap-index.xml\n`,
    "utf8"
  );

  if (wipeDemo) {
    const docsDir = path.join(PROJECT_ROOT, "content", "documents");
    if (fs.existsSync(docsDir)) {
      for (const loc of fs.readdirSync(docsDir)) {
        fs.rmSync(path.join(docsDir, loc), { recursive: true, force: true });
      }
    }
    fs.mkdirSync(path.join(docsDir, sourceLocale), { recursive: true });
    console.log("\nCleared demo documents under content/documents/.");
  }

  console.log(`\nDone! Updated site.config.json, registry.json, wrangler.jsonc, and robots.txt for ${siteUrl}.`);
  console.log("Next steps:");
  console.log("  1. npm run icons:build && npm run cover:auto");
  console.log("  2. npm run work        (open local Studio at http://127.0.0.1:4321/studio/ops/)");
  console.log("  3. npm run audit       (verify content, types, build, and HTML)");
  console.log("  4. npm run deploy:cf   (deploy static dist/ to Cloudflare Workers)\n");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
