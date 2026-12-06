# Developer Product Lead Scraper

An automated discovery pipeline for developer-focused product companies with active hiring or technical-content opportunities.

Built with **TypeScript**, **Node.js**, **SerpApi**, **Firecrawl**, **OpenRouter (LLMs)**, and **Telegram**, it inspects source pages and qualifies prospects using product, hiring, and technical-content evidence.

## 💡 Why This Exists

The scraper targets API infrastructure and integrations; identity, authentication, and authorization; developer infrastructure and platform engineering; data infrastructure and backend platforms; and AI infrastructure and developer platforms.

This project automates the entire funnel:

1. **Targeting:** Searches hiring and product-content signals across LinkedIn, X, YC Work at a Startup, Wellfound, devrel.studio, and devhunt.org.
2. **Scraping:** Fetches source page contents using Firecrawl.
3. **AI Qualification:** Requires evidence of developer product fit, developer adoption, and relevant hiring or technical-content demand.
4. **Deduplication:** Stores canonical company identities and seen posting/source URLs in a persistent JSON registry. New roles from known companies remain eligible.
5. **Alerting:** Pushes only high-scoring leads directly to a Telegram channel for immediate action.

Job leads must be paid, open, and posted within the last 14 days. Writers' programs and generic articles are excluded.

## 🛠️ Tech Stack

* **Runtime:** Node.js (v20+), TypeScript (`tsx` runner)
* **Search Engine API:** [SerpApi](https://serpapi.com/) (Google Search API)
* **Web Scraping:** [Firecrawl API](https://www.firecrawl.dev/) (Markdown extraction)
* **LLM Intelligence:** [OpenRouter](https://openrouter.ai/) (Structured output evaluation)
* **Notification System:** Telegram Bot API (`node-telegram-bot-api` / HTTP fetch)
* **Automation:** GitHub Actions (24/7 Cloud Scheduled Runs) & Windows Task Scheduler

## 📁 Repository Structure

```text
devtool-lead-scraper/
├── .github/
│   └── workflows/
│       └── scraper.yml         # GitHub Actions 24/7 cron workflow
├── src/
│   ├── config/                 # Search presets & scoring rules
│   ├── services/               # SerpApi, Firecrawl, OpenRouter & Telegram services
│   ├── utils/                  # CSV parser & deduplication helpers
│   └── index.ts                # Main CLI entry point
├── exported_domains.csv        # Historical deduplication storage
├── run-scraper.ps1             # Local Windows PowerShell runner script
├── package.json
├── tsconfig.json
└── .env.example
```

## 🚀 Quick Start & Local Setup

### 1. Prerequisites

Make sure you have Node.js (v20 or higher) installed on your machine.

### 2. Clone & Install Dependencies

```sh
git clone https://github.com/deracodings/devtool-lead-scraper.git
cd devtool-lead-scraper
npm install
```

### 3. Environment Configuration

Create a `.env` file in the root directory and populate your API credentials:

## Code snippet

**Search Engine API**

```sh
SERPAPI_API_KEY="your_serpapi_key"
```

**Web Scraping API**

```sh
FIRECRAWL_API_KEY="your_firecrawl_api_key"
```

**AI Inference (OpenRouter)**

```txt
OPENROUTER_API_KEY="your_openrouter_api_key"
OPENROUTER_MODEL="your_openrouter_model"
```

**Telegram Notifications**

```txt
TELEGRAM_BOT_TOKEN="123456789:ABCdefGHIjklMNOpqrsTUVwxyZ"
TELEGRAM_CHAT_ID="your_telegram_chat_id"
```

## 💻 Usage & CLI Presets

Run the CLI using npx tsx src/index.ts alongside your preferred search preset strategy and target limit.

**Basic Command Structure**

```sh
npx tsx src/index.ts --preset <PRESET_NAME> --limit <NUMBER_OF_LEADS>
```

Available Search Presets

* `HIRING_SIGNALS`: LinkedIn Jobs and posts, X, YC Work at a Startup, Wellfound, devrel.studio, and devhunt.org.
* `PRODUCT_CONTENT_SIGNALS`: Product releases, developer blogs, tutorials, SDKs, integrations, and adoption signals across the target niches.

## Execution Examples

**Search hiring sources with a limit of 15 results per query**

```sh
npx tsx src/index.ts --preset HIRING_SIGNALS --limit 15
```

**Search product and technical-content signals**

```sh
npx tsx src/index.ts --preset PRODUCT_CONTENT_SIGNALS --limit 10
```

## ☁️ 24/7 Cloud Automation (GitHub Actions)

This repository includes a pre-configured GitHub Actions workflow (.github/workflows/scraper.yml) that executes automatically every midnight at 00:00 UTC.

### Setting Up GitHub Actions

1. Push this repository to GitHub (ensure your `.env` file is in `.gitignore`).

2. Go to your repository Settings > Secrets and variables > Actions.

3. Add the following repository secrets:

```sh
SERPAPI_API_KEY
FIRECRAWL_API_KEY
OPENROUTER_API_KEY
OPENROUTER_MODEL (optional)
TELEGRAM_BOT_TOKEN
TELEGRAM_CHAT_ID
EVE_URL and EVE_ROUTE_TOKEN (optional)
```

### How It Works in the Cloud

1. The workflow initializes a clean Node.js container on GitHub's servers.

2. Runs the hiring and product-content signal presets.

3. Evaluates leads and pushes high-intent matches to your Telegram.

4. Automatically commits the persistent JSON registry and consolidated CSV from `data/`, so deduplication remains consistent across runs.

**🖥️ Optional: Local Windows Scheduling**

If you prefer to run the scraper locally on a Windows machine via Task Scheduler, use the included PowerShell script:

1. Update `run-scraper.ps1` with your absolute project directory path.

2. Register the task in PowerShell (Admin):

```sh
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-ExecutionPolicy Bypass -WindowStyle Hidden -File ""C:\Path\To\devtool-lead-scraper\run-scraper.ps1""" -WorkingDirectory "C:\Path\To\devtool-lead-scraper"; $trigger = New-ScheduledTaskTrigger -Daily -At 12:00AM; Register-ScheduledTask -TaskName "DevTool Lead Scraper Midnight Run" -Action $action -Trigger$trigger
```

### 📄 Output Data & Deduplication

**Historical Tracking**: The JSON registry stores canonical company identities and seen posting/source URLs. Existing companies can surface again for a genuinely new role; exact previously seen URLs are skipped.

**Telegram Alerts**: Qualified opportunities trigger a real-time card containing the company, verified role link or source evidence, intent score (0-100), and qualification summary.

## 🤝 Contributing & Extending

Feel free to fork this repo and adapt it to your domain or outreach workflow.

To add new search strategies, extend the preset definitions in src/config/.

To adjust qualification parameters, update the system prompt fed into the OpenRouter evaluation module in `src/services/`.

## 📜 License

MIT License. Feel free to modify and build upon it!
