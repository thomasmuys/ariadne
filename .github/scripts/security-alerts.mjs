// Files one issue for each open code scanning alert that has no open issue
// yet, so the factory fixes it like any other bug (docs/quality-review.md,
// "Security alerts"). Runs daily from .github/workflows/security-alerts.yml,
// the only place that can read these alerts: the cloud sessions' GitHub
// access is refused the code scanning API. Filing them in public is a
// recorded choice (DECISIONS.md, 2026-12-12).
//
// An alert whose issue was closed as done but is open again gets that issue
// reopened; one closed as not planned is left alone, since that was a choice.
//
// Usage: GITHUB_TOKEN=... GITHUB_REPOSITORY=owner/repo node security-alerts.mjs [--dry-run]
// With --dry-run it only lists what it would do.

const API = 'https://api.github.com';
const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GITHUB_TOKEN;
const dryRun = process.argv.includes('--dry-run');
const PAGE_LIMIT = 20;
const LABELS = ['feature', 'size: S', 'review', 'security', 'bug'];

/** Marks an issue as the one for a code scanning alert, so it is filed once. */
function marker(alertNumber) {
  return `<!-- code-scanning-alert: ${alertNumber} -->`;
}

/**
 * @param {string} path
 * @param {RequestInit} [init]
 */
function github(path, init = {}) {
  return globalThis.fetch(`${API}${path}`, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  });
}

/**
 * Every page of a list endpoint, up to PAGE_LIMIT pages of 100; undefined
 * when the endpoint answers 404 (the feature is not set up).
 */
async function all(path) {
  const items = [];
  const join = path.includes('?') ? '&' : '?';
  for (let page = 1; page <= PAGE_LIMIT; page++) {
    const response = await github(`${path}${join}per_page=100&page=${page}`);
    if (response.status === 404 && page === 1) return undefined;
    if (!response.ok) {
      throw new Error(
        `GET ${path} answered ${response.status}: ${await response.text()}`,
      );
    }
    const batch = await response.json();
    items.push(...batch);
    if (batch.length < 100) return items;
  }
  throw new Error(`GET ${path} has more than ${PAGE_LIMIT * 100} items.`);
}

/** The issue for one alert: what is wrong, where, and when it is done. */
function issueFor(alert) {
  const rule = alert.rule ?? {};
  const instance = alert.most_recent_instance ?? {};
  const location = instance.location ?? {};
  const path = location.path ?? 'unknown file';
  const line = location.start_line ?? 1;
  const severity = rule.security_severity_level ?? rule.severity ?? 'unknown';
  const what = rule.description ?? rule.id ?? 'Code scanning alert';
  const message = (instance.message?.text ?? '').slice(0, 2000);
  const blob = `https://github.com/${repo}/blob/${instance.commit_sha ?? 'main'}/${path}#L${line}`;
  return {
    title: `Fix code scanning alert: ${what} in ${path}`.slice(0, 200),
    body: [
      marker(alert.number),
      `${alert.tool?.name ?? 'Code scanning'} reports **${what}** (\`${rule.id ?? 'unknown rule'}\`, ${severity} severity) at [${path}:${line}](${blob}).`,
      '',
      message ? `> ${message.replaceAll('\n', '\n> ')}` : '',
      '',
      `Alert: ${alert.html_url}`,
      '',
      'Fix the code so the alert closes on the next scan of `main`. Dismiss it only if it is a genuine false positive, with the reason written on the alert and here.',
      '',
      `**Done when:** the alert shows as fixed or dismissed with a written reason, and the change has a test where the code can be tested.`,
      '',
      `Areas: ${path}.`,
      '',
      '---',
      '_Filed by the daily Security alerts workflow._',
    ].join('\n'),
    labels: LABELS,
  };
}

/** Sends a write, or only says what it would send on a dry run. */
async function write(what, path, init) {
  if (dryRun) return `would ${what}`;
  const response = await github(path, init);
  if (!response.ok) {
    throw new Error(
      `${what} answered ${response.status}: ${await response.text()}`,
    );
  }
  const answer = await response.json();
  return `${what}: ${answer.html_url}`;
}

async function main() {
  const alerts = await all(`/repos/${repo}/code-scanning/alerts?state=open`);
  if (alerts === undefined) {
    console.log('Code scanning is not set up for this repository.');
    return;
  }
  const issues =
    (await all(`/repos/${repo}/issues?state=all&labels=security`)) ?? [];
  console.log(`Open code scanning alerts: ${alerts.length}`);
  for (const alert of alerts) {
    const mine = issues.filter((issue) =>
      (issue.body ?? '').includes(marker(alert.number)),
    );
    const location = alert.most_recent_instance?.location ?? {};
    const summary = `#${alert.number} ${alert.rule?.id} at ${location.path}:${location.start_line}`;
    const open = mine.find((issue) => issue.state === 'open');
    const notPlanned = mine.find(
      (issue) => issue.state_reason === 'not_planned',
    );
    let result;
    if (open) result = `has issue #${open.number}`;
    else if (notPlanned)
      result = `issue #${notPlanned.number} was closed as not planned`;
    else if (mine.length > 0) {
      const issue = mine[0];
      await write('comment', `/repos/${repo}/issues/${issue.number}/comments`, {
        method: 'POST',
        body: JSON.stringify({
          body: `The alert is open again on \`main\` (${alert.html_url}).\n\n---\n_Reopened by the daily Security alerts workflow._`,
        }),
      });
      result = await write(
        `reopen #${issue.number}`,
        `/repos/${repo}/issues/${issue.number}`,
        { method: 'PATCH', body: JSON.stringify({ state: 'open' }) },
      );
    } else {
      result = await write('file an issue', `/repos/${repo}/issues`, {
        method: 'POST',
        body: JSON.stringify(issueFor(alert)),
      });
    }
    console.log(`- ${summary}: ${result}`);
  }
}

if (!repo || !token) {
  console.log('::error::GITHUB_REPOSITORY and GITHUB_TOKEN must be set.');
  process.exit(1);
}
await main();
