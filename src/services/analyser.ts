import { config } from "../config/env.js";
import { isEnterpriseBlocked } from "../config/enterprise-blocklist.js";
import { Lead, LeadAnalysis, ScrapedPage } from "../types/index.js";
import {
  isPostingDateRecent,
  MAX_POSTING_AGE_DAYS,
} from "../utils/posting-recency.js";
import { retryWithBackoff } from "../utils/rate-limiter.js";

const OPENROUTER_API_URL = "https://openrouter.ai/api/v1/chat/completions";

const SYSTEM_PROMPT = `
You qualify prospective clients for a technical content studio. Analyze the scraped page itself, not just its search title or snippet.

TARGET PRODUCT NICHES:
- API infrastructure and integration platforms.
- Identity, authentication, and authorization.
- Developer infrastructure and platform engineering.
- Data infrastructure and backend platforms.
- AI infrastructure and developer platforms (not frontier AI labs or data-center companies).

A qualified company sells a product developers use through APIs, SDKs, CLI tools, or integrations, and there must be evidence that developer adoption matters to its growth. Exclude general cloud providers, generic DevOps/Kubernetes vendors without a clear developer product, defense and hardware companies, publishers, agencies, and generic SaaS.

QUALIFYING DEMAND SIGNALS (cite evidence visible in the page):
- Relevant hiring or growth-team expansion: Developer Advocate/Relations, Head of Content, content or marketing manager, technical content writer, or related developer-growth roles.
- An active or thin technical blog/resource center.
- Recent feature, endpoint, SDK, or integration releases.
- Weak tutorial coverage or missing integration articles.

STRICT EXCLUSIONS:
- Never qualify paid or unpaid writers' programs, guest-post solicitations, or contributor programs.
- Never qualify a blog post, article, or general advice page as a lead by itself.
- For any job/hiring post, require that the specific role is still open, is paid (not volunteer/unpaid), and has a publication/posting date within the last ${MAX_POSTING_AGE_DAYS} days. A salary range or explicit paid employment/contract terms establish paid status; a salary figure is not required. Require page evidence for status, paid employment, and date. Missing or uncertain evidence means reject.
- Reject closed, stale, undated, future-dated, unpaid, or unrelated postings. Do not invent dates, role status, compensation, company details, or content gaps.
- A non-job content opportunity can qualify only when company/product fit is evidenced and at least one listed demand signal is supported by page evidence. A company name or search snippet alone is insufficient.

Score only evidenced fit and intent (0-100). Set isEnterpriseOrConglomerate true for public mega-enterprises, conglomerates, or organizations clearly above 500 employees.

OUTPUT FORMAT REQUIREMENTS:
You MUST respond with valid raw JSON matching this exact structure with no Markdown wrappers, commentary, or extra text:

{
  "companyName": "string (clean official name of the company)",
  "companyWebsite": "string (canonical company homepage, never a job board or social platform)",
  "jobPostingUrl": "string or null (specific posting URL only for a verified current job)",
  "leadType": "JOB_POSTING" | "WRITERS_PROGRAM" | "DEVREL_HIRING" | "FOUNDER_POST" | "GENERAL_DEVTOOL",
  "isDevTool": boolean,
  "isEnterpriseOrConglomerate": boolean,
  "targetNiche": "API infrastructure and integration | Identity, authentication and authorization | Developer infrastructure and platform engineering | Data infrastructure and backend platforms | AI infrastructure and developer platforms, or null",
  "developerProductEvidence": ["specific evidence developers use its API, SDK, CLI, or integrations"],
  "developerAdoptionEvidence": ["specific evidence developer adoption matters to growth"],
  "demandSignals": ["active_technical_blog", "thin_technical_content", "growth_team_expansion", "recent_product_release", "weak_tutorial_coverage", "missing_integration_guides"],
  "isHiringPost": boolean,
  "isJobPosting": boolean,
  "isWritersProgram": boolean,
  "postingStatus": "open" | "closed" | "unknown",
  "postingStatusEvidence": "brief exact evidence that the role is open, or empty string",
  "postingDate": "YYYY-MM-DD or null",
  "postingDateEvidence": "brief exact date evidence from the page or empty string",
  "isPaidRole": boolean,
  "paidRoleEvidence": "brief exact compensation or paid-employment evidence, or empty string",
  "intentScore": number (0 to 100 based on signals),
  "hiringSignal": boolean,
  "activeRoles": ["string array of relevant job titles found"],
  "fundingSignal": boolean,
  "fundingStage": "string or null",
  "contentPainPoints": ["string array of identified gaps, e.g., missing API tutorials"],
  "summaryReasoning": "1-2 concise sentences explaining why this prospect is good or bad",
  "outreachAngle": "1 actionable, specific pitch idea tailored to this lead"
}
`;

const PLATFORM_HOSTS = [
  "greenhouse.io",
  "lever.co",
  "ashbyhq.com",
  "workable.com",
  "personio.",
  "linkedin.com",
  "wellfound.com",
  "workatastartup.com",
  "devrel.studio",
  "devhunt.org",
  "x.com",
  "twitter.com",
];
const TARGET_NICHES = new Set([
  "API infrastructure and integration",
  "Identity, authentication and authorization",
  "Developer infrastructure and platform engineering",
  "Data infrastructure and backend platforms",
  "AI infrastructure and developer platforms",
]);
const QUALIFYING_DEMAND_SIGNALS = new Set([
  "active_technical_blog",
  "thin_technical_content",
  "growth_team_expansion",
  "recent_product_release",
  "weak_tutorial_coverage",
  "missing_integration_guides",
]);

function getCanonicalCompanyWebsite(
  rawWebsite: string | undefined,
  sourceDomain: string,
): string | undefined {
  const isPlatformHost = (hostname: string) =>
    PLATFORM_HOSTS.some((host) => hostname.includes(host));

  for (const candidate of [rawWebsite, `https://${sourceDomain}`]) {
    if (!candidate) continue;
    try {
      const parsed = new URL(candidate);
      if (
        (parsed.protocol === "https:" || parsed.protocol === "http:") &&
        !isPlatformHost(parsed.hostname)
      ) {
        return parsed.origin;
      }
    } catch {
      continue;
    }
  }

  return undefined;
}

function isHiringTarget(page: ScrapedPage): boolean {
  const parsedUrl = new URL(page.url);
  const pathname = parsedUrl.pathname.toLowerCase();
  const hostname = parsedUrl.hostname.toLowerCase();
  const isJobBoard =
    (hostname.includes("linkedin.com") &&
      /\/jobs?(?:\/|$)/.test(pathname)) ||
    (hostname.includes("wellfound.com") &&
      /\/jobs?(?:\/|$)/.test(pathname)) ||
    (hostname.includes("workatastartup.com") &&
      /\/jobs?(?:\/|$)/.test(pathname)) ||
    (hostname.includes("greenhouse.io") ||
      hostname.includes("lever.co") ||
      hostname.includes("ashbyhq.com") ||
      hostname.includes("workable.com"));
  const roleSearch =
    /\b(?:developer advocate|developer relations|head of content|content manager|marketing manager|technical (?:content )?writer|growth marketing)\b/i.test(
      page.sourceQuery || "",
    );

  return isJobBoard || roleSearch;
}

/**
 * Sends markdown content to OpenRouter and parses structured analysis
 */
export async function analyzePage(
  scrapedPage: ScrapedPage,
): Promise<Lead | null> {
  console.log(
    `🤖 LLM Analyzing lead potential for: ${scrapedPage.companySlug || scrapedPage.domain}`,
  );

  const userPrompt = `
Analyze the following scraped page content:
Target URL: ${scrapedPage.url}
Detected Domain: ${scrapedPage.domain}
Detected Company Slug: ${scrapedPage.companySlug}
Search result title: ${scrapedPage.searchTitle || ""}
Search result snippet: ${scrapedPage.searchSnippet || ""}
Search query: ${scrapedPage.sourceQuery || ""}

---
${scrapedPage.markdown}
---
`;

  try {
    const rawResponseText = await retryWithBackoff(async () => {
      const response = await fetch(OPENROUTER_API_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.OPENROUTER_API_KEY}`,
          "Content-Type": "application/json",
          "HTTP-Referer": "https://github.com/devtool-lead-scraper",
          "X-Title": "DevTool Lead Scraper CLI",
        },
        body: JSON.stringify({
          model: config.OPENROUTER_MODEL,
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            { role: "user", content: userPrompt },
          ],
          response_format: { type: "json_object" },
          temperature: 0.1, // Low temperature for deterministic evaluation
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(
          `OpenRouter API error (${response.status}): ${errorText}`,
        );
      }

      const data = await response.json();
      return data.choices?.[0]?.message?.content;
    });

    if (!rawResponseText) {
      console.warn(`⚠️ Empty response from LLM for ${scrapedPage.domain}`);
      return null;
    }

    // Clean potential markdown code blocks returned by non-compliant free models
    const cleanedJsonText = rawResponseText
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();

    const analysis = JSON.parse(cleanedJsonText) as LeadAnalysis & {
      isEnterpriseOrConglomerate?: boolean;
    };

    // Enterprise Disqualification Filter
    if (
      analysis.isEnterpriseOrConglomerate ||
      isEnterpriseBlocked(analysis.companyName) ||
      isEnterpriseBlocked(analysis.companyWebsite || "")
    ) {
      console.log(
        `🚫 Disqualified Enterprise: "${analysis.companyName || scrapedPage.companySlug}" exceeds size sweet-spot (>500 employees / public enterprise).`,
      );
      return null;
    }

    const isWritersProgram =
      analysis.isWritersProgram || analysis.leadType === "WRITERS_PROGRAM";
    if (isWritersProgram) {
      console.log(
        `⏩ Skipping ${analysis.companyName || scrapedPage.domain}: writers' programs are not qualified leads.`,
      );
      return null;
    }

    const isJobLead =
      isHiringTarget(scrapedPage) ||
      analysis.isHiringPost ||
      analysis.isJobPosting ||
      analysis.leadType === "JOB_POSTING" ||
      analysis.leadType === "DEVREL_HIRING";

    if (isJobLead) {
      if (
        analysis.postingStatus !== "open" ||
        !analysis.isPaidRole ||
        !analysis.postingStatusEvidence?.trim() ||
        !analysis.paidRoleEvidence?.trim() ||
        !isPostingDateRecent(analysis.postingDate) ||
        !analysis.postingDateEvidence?.trim() ||
        !analysis.jobPostingUrl
      ) {
        console.log(
          `⏩ Skipping ${analysis.companyName || scrapedPage.domain}: job must be paid, open, and posted within the last ${MAX_POSTING_AGE_DAYS} days with page evidence.`,
        );
        return null;
      }
    }

    const demandSignals = Array.isArray(analysis.demandSignals)
      ? analysis.demandSignals.filter((signal) =>
          QUALIFYING_DEMAND_SIGNALS.has(signal),
        )
      : [];
    const hasProductEvidence =
      Array.isArray(analysis.developerProductEvidence) &&
      analysis.developerProductEvidence.some(
        (evidence) => typeof evidence === "string" && evidence.trim(),
      );
    const hasAdoptionEvidence =
      Array.isArray(analysis.developerAdoptionEvidence) &&
      analysis.developerAdoptionEvidence.some(
        (evidence) => typeof evidence === "string" && evidence.trim(),
      );
    const hasContentDemand = demandSignals.length > 0;

    if (
      !analysis.isDevTool ||
      !analysis.companyName?.trim() ||
      !Number.isFinite(analysis.intentScore) ||
      analysis.intentScore < 60 ||
      analysis.intentScore > 100 ||
      !TARGET_NICHES.has(analysis.targetNiche || "") ||
      !hasProductEvidence ||
      !hasAdoptionEvidence ||
      (!isJobLead && !hasContentDemand)
    ) {
      console.log(
        `⏩ Skipping ${analysis.companyName || scrapedPage.domain}: target niche, developer adoption, evidenced demand, or minimum intent score is missing.`,
      );
      return null;
    }

    const companyWebsite = getCanonicalCompanyWebsite(
      analysis.companyWebsite,
      scrapedPage.domain,
    );
    if (!companyWebsite) {
      console.log(
        `⏩ Skipping ${analysis.companyName || scrapedPage.domain}: canonical company website could not be verified.`,
      );
      return null;
    }

    let jobPostingUrl: string | undefined;
    if (isJobLead) {
      try {
        const parsedJobUrl = new URL(analysis.jobPostingUrl!);
        if (
          parsedJobUrl.protocol !== "https:" &&
          parsedJobUrl.protocol !== "http:"
        ) {
          throw new Error("Unsupported posting URL protocol.");
        }
        jobPostingUrl = parsedJobUrl.toString();
      } catch {
        console.log(
          `⏩ Skipping ${analysis.companyName}: the reported job URL is invalid.`,
        );
        return null;
      }
    }

    const lead: Lead = {
      ...analysis,
      id: crypto.randomUUID(),
      sourceUrl: scrapedPage.url,
      domain: scrapedPage.domain,
      companySlug: analysis.companyName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ""),
      companyWebsite,
      jobPostingUrl,
      leadType: isJobLead
        ? analysis.leadType === "DEVREL_HIRING" ||
          analysis.leadType === "FOUNDER_POST"
          ? analysis.leadType
          : "JOB_POSTING"
        : "GENERAL_DEVTOOL",
      discoveredAt: new Date().toISOString(),
    };

    console.log(
      `⭐ Qualified Lead Discovered! ${lead.companyName} [${lead.leadType}] (Score: ${lead.intentScore}/100)`,
    );
    return lead;
  } catch (error: any) {
    console.error(
      `❌ LLM analysis failed for ${scrapedPage.domain}:`,
      error.message || error,
    );
    return null;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Analyzes a batch of scraped pages sequentially
 */
export async function analyzeBatch(pages: ScrapedPage[]): Promise<Lead[]> {
  console.log(`🧠 Evaluating ${pages.length} pages via OpenRouter...`);
  const leads: Lead[] = [];

  for (const page of pages) {
    try {
      const lead = await analyzePage(page);
      if (lead) {
        leads.push(lead);
      }
      // Wait between requests to avoid hitting rate limits
      await sleep(3000);
    } catch (error: any) {
      console.error(
        `❌ Error analyzing page ${page.domain}:`,
        error.message || error,
      );
    }
  }

  console.log(
    `📊 Analysis complete. Qualified ${leads.length} high-intent leads.`,
  );
  return leads;
}

