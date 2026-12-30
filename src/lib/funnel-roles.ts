/**
 * Funnel roles from content/meta/funnel-roles.json (writing contract 10).
 */
import catalog from "../../content/meta/funnel-roles.json";

export type FunnelRole = "conversion" | "reminder" | "hub" | "concept";

type FunnelCatalog = {
  version: number;
  registerPathSlugs: string[];
  roles: Record<string, FunnelRole>;
  registerNudgeSlugs: string[];
};

const data = catalog as FunnelCatalog;

export const REGISTER_PATH_SLUGS: readonly string[] = data.registerPathSlugs;

export function canonicalFunnelRole(slug: string): FunnelRole | null {
  return data.roles[slug] ?? null;
}

export function resolveFunnelRole(
  slug: string,
  declared?: string | null,
): FunnelRole | null {
  if (
    declared === "conversion" ||
    declared === "reminder" ||
    declared === "hub" ||
    declared === "concept"
  ) {
    return declared;
  }
  return canonicalFunnelRole(slug);
}

export function isConversionSlug(slug: string): boolean {
  return resolveFunnelRole(slug) === "conversion";
}

export function shouldShowRegisterNudge(slug: string): boolean {
  if (isConversionSlug(slug)) return false;
  return data.registerNudgeSlugs.includes(slug);
}

export function allFunnelRoleEntries(): [string, FunnelRole][] {
  return Object.entries(data.roles) as [string, FunnelRole][];
}
