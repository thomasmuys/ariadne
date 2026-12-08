param([switch]$VerifyOnly)
$ErrorActionPreference = 'Stop'
$plan = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'execution-plan.json') -Raw | ConvertFrom-Json
$mapping = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'github-issues.json') -Raw | ConvertFrom-Json -AsHashtable
if ($plan.repository -ne 'thomasmuys/ariadne') { throw 'Unexpected repository' }
$repo = 'repos/thomasmuys/ariadne'
function Invoke-GitHubApi {
    param([string[]]$ApiArgs)
    $apiText = & gh api @ApiArgs
    if ($LASTEXITCODE -ne 0) { throw "GitHub API failed: $($ApiArgs[0])" }
    if ($apiText) { return (($apiText -join "`n") | ConvertFrom-Json) }
}
$pages = Invoke-GitHubApi -ApiArgs @("$repo/issues?state=all&per_page=100", '--paginate', '--slurp')
$issuesByNumber = @{}
foreach ($page in $pages) { foreach ($issue in $page) { $issuesByNumber[[string]$issue.number] = $issue } }
foreach ($item in $plan.items) {
    $entry = $mapping[[string]$item.key]
    if (-not $entry) { throw "Missing mapping for $($item.key)" }
    $issue = $issuesByNumber[[string]$entry.number]
    if (-not $issue -or $issue.title -ne $item.issueTitle -or -not $issue.body.Contains("<!-- ariadne-plan:2026-09-14:$($item.key) -->")) {
        throw "Issue identity mismatch for $($item.key)"
    }
}
$report = [System.Collections.Generic.List[object]]::new()
$created = 0
$verified = 0
foreach ($item in $plan.items) {
    $entry = $mapping[[string]$item.key]
    $endpoint = "$repo/issues/$($entry.number)/dependencies/blocked_by"
    $current = @(Invoke-GitHubApi -ApiArgs @($endpoint))
    $expectedIds = @($item.dependencies | ForEach-Object { [long]$issuesByNumber[[string]$mapping[[string]$_].number].id })
    $existingIds = @($current | ForEach-Object { [long]$_.id })
    foreach ($dependencyId in $expectedIds) {
        if ($existingIds -notcontains $dependencyId) {
            if ($VerifyOnly) { throw "Missing dependency $dependencyId on issue $($entry.number)" }
            $null = Invoke-GitHubApi -ApiArgs @($endpoint, '--method', 'POST', '-F', "issue_id=$dependencyId")
            $created++
            Start-Sleep -Milliseconds 1100
        }
    }
    if (-not $VerifyOnly -and @($expectedIds | Where-Object { $existingIds -notcontains $_ }).Count -gt 0) {
        $current = @(Invoke-GitHubApi -ApiArgs @($endpoint))
    }
    $actualIds = @($current | ForEach-Object { [long]$_.id })
    if (@($expectedIds | Where-Object { $actualIds -notcontains $_ }).Count -gt 0 -or @($actualIds | Where-Object { $expectedIds -notcontains $_ }).Count -gt 0) {
        throw "Dependency read-back mismatch for $($item.key)"
    }
    $verified++
    $report.Add([pscustomobject]@{catalogue=$item.key; issue=$entry.number; blockedBy=@($current.number); verified=$true})
    $report | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'dependency-verification.json') -Encoding utf8
    if ($verified % 10 -eq 0) { Write-Output "Verified $verified/$($plan.items.Count) issues; created $created native blockers." }
}
Write-Output "Complete: verified $verified issues and $(@($plan.items.dependencies).Count) expected blockers; created $created this run."
