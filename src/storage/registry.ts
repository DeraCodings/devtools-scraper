import fs from "node:fs/promises";
import path from "node:path";
import { normalizeCompanyKey } from "../config/enterprise-blocklist.js";
import { Lead } from "../types/index.js";

const DATA_DIR = path.resolve(process.cwd(), "data");
const REGISTRY_FILE = path.join(DATA_DIR, "leads_registry.json");

export interface RegistryCompanyRecord {
  companyName: string;
  companySlug: string;
  domain: string;
  canonicalWebsite?: string;
  discoveredAt: string;
  lastSeenAt: string;
  jobUrls: string[];
  sourceUrls?: string[];
  intentScore: number;
  leadType?: string;
}

export interface LeadsRegistry {
  version: number;
  lastUpdated: string;
  companies: Record<string, RegistryCompanyRecord>;
  seenJobUrls: Record<string, string>; // normalized job url -> normalized company key
  seenSourceUrls?: Record<string, string>;
}

let cachedRegistry: LeadsRegistry | null = null;
const GENERIC_HOSTS = [
  "greenhouse.io",
  "lever.co",
  "ashbyhq.com",
  "workable.com",
  "personio.",
  "ycombinator.com",
  "workatastartup.com",
  "wellfound.com",
  "linkedin.com",
  "x.com",
  "twitter.com",
  "devrel.studio",
  "devhunt.org",
];

/**
 * Normalizes a URL for deduplication checking (stripping tracking query params, hashes, trailing slashes)
 */
export function normalizeJobUrl(rawUrl: string): string {
  if (!rawUrl) return "";
  try {
    const parsed = new URL(rawUrl);
    // Remove UTM and tracking params
    const searchParams = new URLSearchParams(parsed.search);
    const trackingParams = [
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "utm_term",
      "utm_content",
      "ref",
      "source",
      "gh_src",
    ];
    for (const p of trackingParams) {
      searchParams.delete(p);
    }
    const cleanSearch = searchParams.toString();
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    return `${parsed.protocol}//${parsed.hostname}${cleanPath}${cleanSearch ? "?" + cleanSearch : ""}`.toLowerCase();
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

/**
 * Ensures the data directory exists
 */
async function ensureDataDir(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

/**
 * Loads the persistent registry from disk, caching in memory
 */
export async function loadRegistry(): Promise<LeadsRegistry> {
  if (cachedRegistry) return cachedRegistry;

  await ensureDataDir();

  let raw: string;
  try {
    raw = await fs.readFile(REGISTRY_FILE, "utf-8");
  } catch (err: any) {
    if (err?.code !== "ENOENT") {
      throw new Error(`Failed to read leads registry: ${err.message}`);
    }

    const initialRegistry: LeadsRegistry = {
      version: 2,
      lastUpdated: new Date().toISOString(),
      companies: {},
      seenJobUrls: {},
      seenSourceUrls: {},
    };
    await saveRegistry(initialRegistry);
    return initialRegistry;
  }

  const registry = JSON.parse(raw) as LeadsRegistry;
  registry.seenJobUrls ||= {};
  registry.seenSourceUrls ||= {};
  registry.companies ||= {};
  for (const company of Object.values(registry.companies)) {
    company.jobUrls ||= [];
    company.sourceUrls ||= [];
  }
  cachedRegistry = registry;
  return registry;
}

/**
 * Persists the registry to disk
 */
export async function saveRegistry(registry: LeadsRegistry): Promise<void> {
  await ensureDataDir();
  registry.version = 2;
  registry.lastUpdated = new Date().toISOString();
  registry.seenSourceUrls ||= {};
  await fs.writeFile(REGISTRY_FILE, JSON.stringify(registry, null, 2), "utf-8");
  cachedRegistry = registry;
}

export function getKnownUrlReason(params: {
  jobUrl?: string;
  sourceUrl?: string;
  seenJobUrls: Record<string, string>;
  seenSourceUrls?: Record<string, string>;
}): string | undefined {
  if (params.jobUrl) {
    const normalizedJobUrl = normalizeJobUrl(params.jobUrl);
    if (params.seenJobUrls[normalizedJobUrl]) {
      return `Job URL already seen in a past run: ${params.jobUrl}`;
    }
    return undefined;
  }

  if (params.sourceUrl) {
    const normalizedSourceUrl = normalizeJobUrl(params.sourceUrl);
    if (
      params.seenSourceUrls?.[normalizedSourceUrl] ||
      params.seenJobUrls[normalizedSourceUrl]
    ) {
      return `Source URL already seen in a past run: ${params.sourceUrl}`;
    }
  }

  return undefined;
}

/**
 * Checks previously seen job/source URLs; optional identity checks are retained for callers.
 */
export async function isLeadOrCompanyKnown(params: {
  companySlug?: string;
  companyName?: string;
  jobUrl?: string;
  sourceUrl?: string;
  domain?: string;
}): Promise<{ isKnown: boolean; reason?: string }> {
  const registry = await loadRegistry();

  // A new posting remains eligible even when its company/source page is known.
  const knownUrlReason = getKnownUrlReason({
    jobUrl: params.jobUrl,
    sourceUrl: params.sourceUrl,
    seenJobUrls: registry.seenJobUrls,
    seenSourceUrls: registry.seenSourceUrls,
  });
  if (knownUrlReason) {
    return { isKnown: true, reason: knownUrlReason };
  }

  // These identity checks remain available for callers that explicitly need them.
  if (params.companySlug) {
    const normalizedSlug = normalizeCompanyKey(params.companySlug);
    if (registry.companies[normalizedSlug]) {
      return {
        isKnown: true,
        reason: `Company slug "${params.companySlug}" already logged in registry.`,
      };
    }
  }

  if (params.companyName) {
    const normalizedName = normalizeCompanyKey(params.companyName);
    if (registry.companies[normalizedName]) {
      return {
        isKnown: true,
        reason: `Company name "${params.companyName}" already logged in registry.`,
      };
    }
  }

  if (params.domain) {
    const isGeneric = GENERIC_HOSTS.some((host) =>
      params.domain?.includes(host),
    );
    if (!isGeneric) {
      const normalizedDomain = normalizeCompanyKey(params.domain);
      if (registry.companies[normalizedDomain]) {
        return {
          isKnown: true,
          reason: `Company domain "${params.domain}" already logged in registry.`,
        };
      }
    }
  }

  return { isKnown: false };
}

/**
 * Records a discovered, qualified lead into the persistent registry
 */
export async function recordLeadInRegistry(lead: Lead): Promise<void> {
  const registry = await loadRegistry();

  const companyNameKey = normalizeCompanyKey(lead.companyName);
  const canonicalHost = getCanonicalHost(lead.companyWebsite);
  const primaryKey = getCompanyIdentityKey(
    lead.companyName,
    lead.companyWebsite,
    lead.companySlug,
  );
  if (!primaryKey) {
    throw new Error(
      `Cannot record lead "${lead.companyName}": no stable company identity is available.`,
    );
  }

  const matchingCompany = Object.entries(registry.companies).find(
    ([, company]) =>
      (companyNameKey &&
        normalizeCompanyKey(company.companyName) === companyNameKey) ||
      (canonicalHost &&
        getCanonicalHost(company.canonicalWebsite) === canonicalHost),
  );
  const existingKey = matchingCompany?.[0];
  const existing =
    (existingKey && registry.companies[existingKey]) ||
    registry.companies[primaryKey];
  const cleanJobUrl = lead.jobPostingUrl
    ? normalizeJobUrl(lead.jobPostingUrl)
    : "";
  const cleanSourceUrl = lead.sourceUrl
    ? normalizeJobUrl(lead.sourceUrl)
    : "";
  const now = new Date().toISOString();

  if (existingKey && existingKey !== primaryKey) {
    delete registry.companies[existingKey];
    for (const [url, key] of Object.entries(registry.seenJobUrls)) {
      if (key === existingKey) registry.seenJobUrls[url] = primaryKey;
    }
    for (const [url, key] of Object.entries(registry.seenSourceUrls || {})) {
      if (key === existingKey) registry.seenSourceUrls![url] = primaryKey;
    }
  }

  const company: RegistryCompanyRecord = existing
    ? {
        ...existing,
        companyName: lead.companyName || existing.companyName,
        companySlug: lead.companySlug || existing.companySlug,
        domain: lead.domain || existing.domain,
        canonicalWebsite: lead.companyWebsite || existing.canonicalWebsite,
        lastSeenAt: now,
        jobUrls: existing.jobUrls || [],
        sourceUrls: existing.sourceUrls || [],
        intentScore: lead.intentScore,
        leadType: lead.leadType || existing.leadType,
      }
    : {
        companyName: lead.companyName,
        companySlug: lead.companySlug || primaryKey,
        domain: lead.domain,
        canonicalWebsite: lead.companyWebsite,
        discoveredAt: lead.discoveredAt || now,
        lastSeenAt: now,
        jobUrls: [],
        sourceUrls: [],
        intentScore: lead.intentScore,
        leadType: lead.leadType,
      };

  if (cleanJobUrl && !company.jobUrls.includes(cleanJobUrl)) {
    company.jobUrls.push(cleanJobUrl);
  }
  if (cleanSourceUrl && !company.sourceUrls?.includes(cleanSourceUrl)) {
    company.sourceUrls?.push(cleanSourceUrl);
  }
  registry.companies[primaryKey] = company;

  if (cleanJobUrl) {
    registry.seenJobUrls[cleanJobUrl] = primaryKey;
  }
  if (cleanSourceUrl) {
    registry.seenSourceUrls ||= {};
    registry.seenSourceUrls[cleanSourceUrl] = primaryKey;
  }

  await saveRegistry(registry);
}

function getCanonicalHost(rawUrl?: string): string | undefined {
  if (!rawUrl) return undefined;
  try {
    const hostname = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, "");
    if (GENERIC_HOSTS.some((host) => hostname.includes(host))) return undefined;
    return hostname;
  } catch {
    return undefined;
  }
}

export function getCompanyIdentityKey(
  companyName: string,
  companyWebsite?: string,
  companySlug?: string,
): string {
  const nameKey = normalizeCompanyKey(companyName);
  if (nameKey) return nameKey;

  const websiteHost = getCanonicalHost(companyWebsite);
  if (websiteHost) return normalizeCompanyKey(websiteHost);

  return normalizeCompanyKey(companySlug || "");
}
