import { getJson } from "serpapi";
import { config } from "../config/env.js";
import { isEnterpriseBlocked } from "../config/enterprise-blocklist.js";
import { SearchResult } from "../types/index.js";
import { MAX_POSTING_AGE_DAYS } from "../utils/posting-recency.js";
import { retryWithBackoff } from "../utils/rate-limiter.js";

const RECENT_POSTING_DATE = new Date(
  Date.now() - MAX_POSTING_AGE_DAYS * 24 * 60 * 60 * 1000,
)
  .toISOString()
  .slice(0, 10);

const NICHE_TERMS =
  '("API infrastructure" OR "API platform" OR integrations OR authentication OR authorization OR identity OR "platform engineering" OR "developer infrastructure" OR "data infrastructure" OR "backend platform" OR "AI infrastructure" OR "AI developer platform")';
const ROLE_TERMS =
  '("Developer Advocate" OR "Developer Relations" OR "Head of Content" OR "Content Manager" OR "Content Marketing Manager" OR "Technical Content Writer" OR "Technical Writer" OR "Growth Marketing")';

/**
 * Search signals across developer-first product companies and hiring sources.
 */
export const TARGET_SEARCH_PRESETS = {
  HIRING_SIGNALS: [
    `site:linkedin.com/jobs/view ${NICHE_TERMS} ${ROLE_TERMS} after:${RECENT_POSTING_DATE}`,
    `site:linkedin.com/posts ${NICHE_TERMS} ${ROLE_TERMS} (hiring OR "join our team") after:${RECENT_POSTING_DATE}`,
    `site:x.com ${NICHE_TERMS} ${ROLE_TERMS} (hiring OR "join our team") after:${RECENT_POSTING_DATE}`,
    `site:workatastartup.com/jobs ${NICHE_TERMS} ${ROLE_TERMS} after:${RECENT_POSTING_DATE}`,
    `site:wellfound.com/jobs ${NICHE_TERMS} ${ROLE_TERMS} after:${RECENT_POSTING_DATE}`,
    `site:devrel.studio ${NICHE_TERMS} ${ROLE_TERMS} after:${RECENT_POSTING_DATE}`,
    `site:devhunt.org ${NICHE_TERMS} ${ROLE_TERMS} after:${RECENT_POSTING_DATE}`,
  ],
  PRODUCT_CONTENT_SIGNALS: [
    `${NICHE_TERMS} (changelog OR "release notes" OR "new integration" OR "new SDK" OR "new API")`,
    `${NICHE_TERMS} ("developer blog" OR "API tutorial" OR "integration guide" OR "SDK documentation")`,
    `${NICHE_TERMS} ("missing tutorials" OR "developer adoption" OR "developer growth" OR "developer relations team")`,
  ],
};

/**
 * Extracts clean domain name from a URL string
 */
export function extractDomain(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

export interface ParsedTarget {
  domain: string;
  companySlug: string;
  platform: string;
}

/**
 * Best-effort URL parser; the analyzer resolves canonical company identity from page content.
 */
export function parseUrlTarget(url: string): ParsedTarget {
  const domain = extractDomain(url);
  let companySlug = "";
  let platform = "direct";

  try {
    const parsed = new URL(url);
    const pathSegments = parsed.pathname.split("/").filter(Boolean);

    // Greenhouse: boards.greenhouse.io/<company>/jobs/<id> OR boards.greenhouse.io/<company>
    if (domain.includes("greenhouse.io")) {
      platform = "greenhouse";
      companySlug = pathSegments[0] || "";
    }
    // Lever: jobs.lever.co/<company>/<id> OR jobs.lever.co/<company>
    else if (domain.includes("lever.co")) {
      platform = "lever";
      companySlug = pathSegments[0] || "";
    }
    // Ashby: jobs.ashbyhq.com/<company>/<id> OR jobs.ashbyhq.com/<company>
    else if (domain.includes("ashbyhq.com")) {
      platform = "ashby";
      companySlug = pathSegments[0] || "";
    }
    // Workable: apply.workable.com/<company>/j/<id> OR apply.workable.com/<company>
    else if (domain.includes("workable.com")) {
      platform = "workable";
      companySlug = pathSegments[0] || "";
    }
    // Personio: <company>.jobs.personio.de OR jobs.personio.de/<company>
    else if (domain.includes("personio.")) {
      platform = "personio";
      const sub = domain.split(".")[0];
      companySlug = sub !== "jobs" ? sub : pathSegments[0] || "";
    }
    // Wellfound: wellfound.com/company/<company>/jobs
    else if (domain.includes("wellfound.com")) {
      platform = "wellfound";
      if (pathSegments[0] === "company" && pathSegments[1]) {
        companySlug = pathSegments[1];
      }
    }
    // Work at a Startup: workatastartup.com/companies/<company>
    else if (domain.includes("workatastartup.com")) {
      platform = "workatastartup";
      if (pathSegments[0] === "companies" && pathSegments[1]) {
        companySlug = pathSegments[1];
      }
    }
    // ProBlogger: problogger.com/jobs/candidate/job/<id>/<title>
    else if (domain.includes("problogger.com")) {
      platform = "problogger";
      companySlug = pathSegments[pathSegments.length - 1] || "problogger";
    }
    // Direct company website (e.g., supabase.com/careers)
    else {
      platform = "direct";
      const parts = domain.split(".");
      companySlug = parts.length > 2 ? parts[parts.length - 2] : parts[0];
    }
  } catch {
    companySlug = domain.split(".")[0];
  }

  // Clean company slug of punctuation
  companySlug = companySlug.toLowerCase().replace(/[^a-z0-9_-]/g, "");

  return { domain, companySlug, platform };
}

/**
 * Executes a Google search via SerpApi with rate-limit retries
 */
export async function searchGoogle(
  query: string,
  numResults: number = 10,
): Promise<SearchResult[]> {
  console.log(`🔎 Executing SerpApi search: "${query}"`);

  const response = await retryWithBackoff(async () => {
    return await getJson({
      engine: "google",
      q: query,
      num: numResults,
      api_key: config.SERPAPI_API_KEY,
    });
  });

  const rawResults = response.organic_results || [];

  const results: SearchResult[] = rawResults.map((item: any) => {
    const link = item.link || "";
    const { domain, companySlug, platform } = parseUrlTarget(link);

    return {
      title: item.title || "",
      link,
      snippet: item.snippet || "",
      domain,
      companySlug,
      platform,
      sourceQuery: query,
    };
  });

  return results;
}

/**
 * Aggregates target URLs, filters obvious enterprise/noise results, and removes URL duplicates.
 */
export async function discoverTargets(
  queries: string[],
  resultsPerQuery: number = 5,
): Promise<SearchResult[]> {
  const allResults: SearchResult[] = [];
  const seenUrls = new Set<string>();

  for (const query of queries) {
    try {
      const results = await searchGoogle(query, resultsPerQuery);

      for (const result of results) {
        // Exclude general-purpose content and job aggregators.
        const isNoiseDomain = [
          "indeed.com",
          "glassdoor.com",
          "youtube.com",
          "wikipedia.org",
          "reddit.com",
        ].some((noise) => result.domain.includes(noise));

        if (isNoiseDomain) continue;

        // Enterprise Blocklist Check: Drop mega-enterprises immediately
        if (
          isEnterpriseBlocked(result.companySlug) ||
          isEnterpriseBlocked(result.domain)
        ) {
          console.log(
            `🚫 Enterprise Blocklist Skip: "${result.companySlug || result.domain}" (${result.title})`,
          );
          continue;
        }

        // Keep separate roles and signal pages for a company; only remove duplicate URLs.
        let uniqueKey = result.link.trim().toLowerCase();
        try {
          const parsed = new URL(result.link);
          parsed.hash = "";
          for (const key of [...parsed.searchParams.keys()]) {
            if (key.toLowerCase().startsWith("utm_")) {
              parsed.searchParams.delete(key);
            }
          }
          uniqueKey = parsed.toString().replace(/\/+$/, "");
        } catch {
          // Keep the normalized raw link for non-standard search results.
        }

        if (uniqueKey && !seenUrls.has(uniqueKey)) {
          seenUrls.add(uniqueKey);
          allResults.push(result);
        } else {
          console.log(
            `⏩ Skipping duplicate URL in current search batch: "${uniqueKey}"`,
          );
        }
      }
    } catch (err: any) {
      console.error(
        `⚠️ Skipping query "${query}" due to error: ${err.message}`,
      );
    }
  }

  console.log(`🎯 Discovered ${allResults.length} unique source URLs.`);
  return allResults;
}

