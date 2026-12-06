import { Command } from "commander";
import { isEnterpriseBlocked } from "./config/enterprise-blocklist.js";
import { analyzeBatch } from "./services/analyser.js";
import { dispatchLeadsToEveAgent } from "./services/eveDispatcher.js";
import { scrapeBatch, scrapePage } from "./services/scraper.js";
import {
  discoverTargets,
  parseUrlTarget,
  TARGET_SEARCH_PRESETS,
} from "./services/search.js";
import {
  exportToCSV,
  exportToJSON,
} from "./storage/exporter.js";
import {
  isLeadOrCompanyKnown,
  normalizeJobUrl,
} from "./storage/registry.js";
import { Lead, ScrapedPage, SearchResult } from "./types/index.js";

const program = new Command();

program
  .name("devtool-scraper")
  .description(
    "Discover developer-product companies with current hiring and technical-content demand",
  )
  .version("2.0.0");

const runScraper = async (options: any) => {
  console.log("\n🚀 Starting DevTool Lead Scraper CLI v2.0...\n");

  const limit = parseInt(options.limit || "5", 10);
  const searchTargets: SearchResult[] = [];
  const directPages: ScrapedPage[] = [];

  // Step 1: Identify targets
  if (options.preset) {
    const presetKey =
      options.preset.toUpperCase() as keyof typeof TARGET_SEARCH_PRESETS;
    const queries = TARGET_SEARCH_PRESETS[presetKey];

    if (!queries) {
      console.error(
        `❌ Invalid preset "${options.preset}". Valid options:\n` +
          Object.keys(TARGET_SEARCH_PRESETS)
            .map((k) => `   • ${k}`)
            .join("\n"),
      );
      process.exit(1);
    }

    console.log(`🔍 Running preset search strategy: ${presetKey}`);
    const discovered = await discoverTargets([...queries], limit);
    searchTargets.push(...discovered);
  } else if (options.query) {
    console.log(`🔍 Running custom search query: "${options.query}"`);
    const discovered = await discoverTargets([options.query], limit);
    searchTargets.push(...discovered);
  } else if (options.urls && options.urls.length > 0) {
    console.log(`🌐 Processing ${options.urls.length} direct target URLs...`);
    for (const url of options.urls) {
      const { domain, companySlug } = parseUrlTarget(url);

      if (isEnterpriseBlocked(companySlug) || isEnterpriseBlocked(domain)) {
        console.log(
          `🚫 Skipping direct URL ${url}: Enterprise blocklist matched (${companySlug || domain}).`,
        );
        continue;
      }

      const knownCheck = await isLeadOrCompanyKnown({
        sourceUrl: url,
      });

      if (knownCheck.isKnown) {
        console.log(
          `⏩ Skipping direct URL ${url}: this exact signal URL is already in history.`,
        );
        continue;
      }

      const scraped = await scrapePage(url, domain, companySlug);
      if (scraped) directPages.push(scraped);
    }
  } else {
    console.error(
      "❌ Please specify a search target using --preset, --query, or --urls.",
    );
    process.exit(1);
  }

  // Filter out source URLs already seen in the registry.
  const newTargets: SearchResult[] = [];
  for (const target of searchTargets) {
    const knownCheck = await isLeadOrCompanyKnown({
      sourceUrl: target.link,
    });

    if (knownCheck.isKnown) {
      console.log(
        `⏩ Skipping target "${target.title || target.domain}": ${knownCheck.reason}`,
      );
    } else {
      newTargets.push(target);
    }
  }

  console.log(
    `🎯 ${newTargets.length} unseen source URLs remaining after registry deduplication.`,
  );

  // Step 2: Scrape targets
  let scrapedPages: ScrapedPage[] = [...directPages];
  if (newTargets.length > 0) {
    const freshlyScraped = await scrapeBatch(newTargets, 2, 2000);
    scrapedPages.push(...freshlyScraped);
  }

  if (scrapedPages.length === 0) {
    console.log("⚠️ No new readable web pages to process. Exiting.");
    return;
  }

  // Step 3: Analyze and qualify via OpenRouter LLM
  const analyzedLeads: Lead[] = await analyzeBatch(scrapedPages);
  const qualifiedLeads: Lead[] = [];
  const seenCurrentPostings = new Set<string>();
  for (const lead of analyzedLeads) {
    const dedupeUrl = normalizeJobUrl(lead.jobPostingUrl || lead.sourceUrl);
    if (seenCurrentPostings.has(dedupeUrl)) {
      console.log(
        `⏩ Skipping ${lead.companyName}: the same posting or source was found more than once in this run.`,
      );
      continue;
    }

    const knownCheck = await isLeadOrCompanyKnown({
      jobUrl: lead.jobPostingUrl,
      sourceUrl: lead.sourceUrl,
    });

    if (knownCheck.isKnown) {
      console.log(
        `⏩ Skipping ${lead.companyName}: ${knownCheck.reason}`,
      );
    } else {
      qualifiedLeads.push(lead);
      seenCurrentPostings.add(dedupeUrl);
    }
  }

  if (qualifiedLeads.length === 0) {
    console.log(
      "ℹ️ No new leads met the high-intent qualification threshold during this run.",
    );
    return;
  }

  // Step 4: Export qualified leads to local files (with automatic append/merge)
  const format = (options.format || "both").toLowerCase();
  if (format === "json" || format === "both") {
    await exportToJSON(qualifiedLeads);
  }
  if (format === "csv" || format === "both") {
    await exportToCSV(qualifiedLeads);
  }

  // Step 5: Dispatch qualified leads to Eve Agent (handles research + unified Telegram notification)
  if (qualifiedLeads.length > 0) {
    console.log(
      `📡 Dispatching ${qualifiedLeads.length} qualified lead(s) to Eve Agent for research & alerting...`,
    );
    await dispatchLeadsToEveAgent(qualifiedLeads);
  }

  console.log(
    `\n🎉 Pipeline completed successfully! Found ${qualifiedLeads.length} new qualified leads.\n`,
  );
};

program
  .command("scrape", { isDefault: true })
  .description("Scrape and qualify high-intent DevTool prospects")
  .option(
    "-p, --preset <preset>",
    "Search preset: HIRING_SIGNALS or PRODUCT_CONTENT_SIGNALS",
  )
  .option("-q, --query <query>", "Custom search query string")
  .option(
    "-u, --urls <urls...>",
    "Direct list of target URLs to scrape directly",
  )
  .option("-l, --limit <number>", "Max search results per query", "5")
  .option("-f, --format <format>", "Export format: json, csv, or both", "both")
  .action(runScraper);

program.parse(process.argv);

