# Force working directory to the exact project path
$projectDir = "C:\Users\USER\Desktop\Portfolio projects\devtool-lead-scraper"
Set-Location -Path $projectDir

$logFile = Join-Path -Path $projectDir -ChildPath "cron-log.txt"

# Write start timestamp
"----------------------------------------" | Out-File -FilePath $logFile -Encoding utf8 -Append
"🚀 Run started at $(Get-Date)" | Out-File -FilePath $logFile -Encoding utf8 -Append

# Execute the current hiring and product-content searches
try {
    & npx tsx src/index.ts --preset HIRING_SIGNALS --limit 15 *>> $logFile
    & npx tsx src/index.ts --preset PRODUCT_CONTENT_SIGNALS --limit 15 *>> $logFile
} catch {
    "❌ Error during execution: $_" | Out-File -FilePath $logFile -Encoding utf8 -Append
}


# Write completion timestamp
"✅ Run finished at $(Get-Date)" | Out-File -FilePath $logFile -Encoding utf8 -Append