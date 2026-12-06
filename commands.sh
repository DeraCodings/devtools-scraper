# Run current hiring and product-content searches
npx tsx src/index.ts --preset HIRING_SIGNALS --limit 5
npx tsx src/index.ts --preset PRODUCT_CONTENT_SIGNALS --limit 5


# Target API and identity-platform hiring signals
npx tsx src/index.ts -q "site:linkedin.com/jobs/view API infrastructure (\"Developer Advocate\" OR \"Head of Content\" OR \"Technical Writer\")" -l 10

# Target developer tools offering remote roles
npx tsx src/index.ts -q "site:jobs.lever.co (\"developer documentation\" OR \"SDK\") \"remote\"" -l 3

# Scrape single or multiple target URLs directly
npx tsx src/index.ts -u https://jobs.lever.co/supabase https://boards.greenhouse.io/clerk

# Export strictly to CSV
npx tsx src/index.ts -p HIRING_SIGNALS -f csv

# Export strictly to JSON
npx tsx src/index.ts -p HIRING_SIGNALS -f json

# Export to both (Default behavior)
npx tsx src/index.ts -p HIRING_SIGNALS -f both

# Check available CLI options
npx tsx src/index.ts --help





$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-ExecutionPolicy Bypass -File ""C:\Users\USER\Desktop\Portfolio projects\devtool-lead-scraper\run-scraper.ps1"""
$trigger = New-ScheduledTaskTrigger -Daily -At 12:00AM
Register-ScheduledTask -TaskName "DevTool Lead Scraper Midnight Run" -Action $action -Trigger $trigger -Description "Runs DevTool Lead Scraper every night at midnight"