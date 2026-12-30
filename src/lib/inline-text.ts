/**
 * Safe inline markup allowed in article text fields:
 *   [label](url)  -> link     **text** -> emphasis
 * Outbound referral/affiliate URLs automatically receive `rel="sponsored nofollow noopener noreferrer"`.
 */
import { SITE_CONFIG } from "./site-config";

const LINK_RE = /\[([^\]]+)\]\(([^)\s]+)\)/g;
const BOLD_RE = /\*\*([^*\n]+?)\*\*/g;

function escapeHtml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function isSafeHref(href: string): boolean {
  const h = String(href || "").trim();
  if (!h) return false;
  if (h.startsWith("#")) return /^#[\w\-.:%/]+$/i.test(h);
  if (h.startsWith("/")) return !h.startsWith("//") && !h.includes("://");
  try {
    const u = new URL(h);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

const REFERRAL_PARAMS = [
  "ref",
  "via",
  "aff",
  "affiliate",
  "invite",
  "invitecode",
  "invite_code",
  "referral",
  "referralcode",
  "partner",
];

export function isReferralUrl(href: string): boolean {
  const patterns = SITE_CONFIG.funnel?.codedUrlPatterns ?? [];
  if (patterns.some((p) => p && href.includes(p))) return true;
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return false;
  }
  for (const key of u.searchParams.keys()) {
    if (REFERRAL_PARAMS.includes(key.toLowerCase())) return true;
  }
  if (/^\/join\/[^/]+\/?$/i.test(u.pathname)) return true;
  return false;
}

export function externalRel(href: string): string {
  return isReferralUrl(href)
    ? "sponsored nofollow noopener noreferrer"
    : "noopener noreferrer";
}

export function stripInlineMarkdown(text: string): string {
  return String(text || "").replace(LINK_RE, "$1").replace(BOLD_RE, "$1");
}

export function formatInlineHtml(text: string): string {
  const raw = String(text || "");
  if (!raw) return "";
  const escaped = escapeHtml(raw);
  return escaped
    .replace(LINK_RE, (_full, label: string, href: string) => {
      const decodedHref = href
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"');
      if (!isSafeHref(decodedHref)) {
        return `[${label}](${href})`;
      }
      const safeHref = escapeHtml(decodedHref);
      const external = /^https?:/i.test(decodedHref);
      const rel = external ? ` rel="${externalRel(decodedHref)}"` : "";
      const target = external ? ' target="_blank"' : "";
      const cls =
        external && isReferralUrl(decodedHref) ? ' class="link-referral"' : "";
      return `<a href="${safeHref}"${target}${rel}${cls}>${label}</a>`;
    })
    .replace(BOLD_RE, "<strong>$1</strong>");
}
