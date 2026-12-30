import rawConfig from "../../site.config.json";

export type LocaleTextMap = Record<string, string>;

export interface CategoryConfigItem {
  id: string;
  slug: string;
  series?: string;
  accent?: string;
  accentDeep?: string;
  themeColor?: string;
  labels: Record<
    string,
    {
      nav: string;
      section?: string;
      seoTitle?: string;
      desc: string;
    }
  >;
}

export interface FunnelCtaConfigItem {
  href: string;
  primary?: boolean;
  targetKind?: "main" | "node" | "apk";
  label: LocaleTextMap;
  hint?: LocaleTextMap;
}

export interface FunnelConversionConfig {
  codeLabel?: LocaleTextMap;
  copyLabel?: LocaleTextMap;
  copiedLabel?: LocaleTextMap;
  title: LocaleTextMap;
  bottomTitle?: LocaleTextMap;
  feeExample?: LocaleTextMap;
  note?: LocaleTextMap;
  aboutLabel?: LocaleTextMap;
  items: FunnelCtaConfigItem[];
}

export interface SiteToolConfigItem {
  id: string;
  slug: string;
  label: LocaleTextMap;
  description: LocaleTextMap;
}

export interface SiteConfig {
  siteName: string;
  siteUrl: string;
  author: string;
  sourceLocale: string;
  defaultLocale: string;
  brandAccent: string;
  brandAccentDeep: string;
  llmsSummary?: string;
  copy: Record<
    string,
    {
      title: string;
      tagline: string;
      description: string;
      aboutTitle?: string;
      aboutLead?: string;
    }
  >;
  categories: CategoryConfigItem[];
  funnel: {
    enabled: boolean;
    promoCode?: string;
    codedUrlPatterns?: string[];
    enforceInAudit?: boolean;
    conversionCtas?: Record<string, FunnelConversionConfig>;
    nudge?: {
      title: LocaleTextMap;
      body: LocaleTextMap;
      links: { slug: string; label: LocaleTextMap }[];
    };
  };
  tools?: {
    enabled: boolean;
    items: SiteToolConfigItem[];
  };
  gsc?: {
    highIntentPattern?: string;
    freshnessCategories?: string[];
  };
}

export const SITE_CONFIG: SiteConfig = {
  ...(rawConfig as SiteConfig),
  siteUrl: String((rawConfig as SiteConfig).siteUrl || "https://example.com").replace(/\/+$/, ""),
};

export function pickLocale<T>(
  map: Record<string, T> | undefined,
  locale: string,
  fallback: NoInfer<T>
): T {
  if (!map) return fallback;
  if (map[locale] !== undefined) return map[locale];
  if (locale === "zh-TW" && map["zh-CN"] !== undefined) return map["zh-CN"];
  const base = locale.split("-")[0];
  if (base && map[base] !== undefined) return map[base];
  if (map.en !== undefined) return map.en;
  const first = Object.values(map)[0];
  return first !== undefined ? first : fallback;
}
