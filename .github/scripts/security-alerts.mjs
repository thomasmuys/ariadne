// Files one issue for each open code scanning alert that has none yet, so the
// factory fixes it like any other bug (docs/quality-review.md, "Security
// alerts"). Runs daily from .github/workflows/security-alerts.yml, which is the
// only place that can read these alerts: the cloud sessions' GitHub access is
// refused the code scanning API.
//
// It also counts open secret scanning alerts where the token may read them,
// and fails the run when there are any, without naming the secret: an issue
// in this public repository would point at a live secret.
//
// Usage: GITHUB_TOKEN=... GITHUB_REPOSITORY=owner/repo node security-alerts.mjs [--dry-run]
// With --dry-run (pull requests) it only lists what it would file.

const API = 'https://api.github.com';
const repo = process.env.GITHUB_REPOSITORY;
const token = process.env.GITHUB_TOKEN;
const dryRun = process.argv.includes('--dry-run');
const PAGE_LIMIT = 20;

/** Marks an issue as the one for a code scanning alert, so it is filed once. */
function marker(alertNumber) {
  return `<!-- code-scanning-alert: ${alertNumber} -->`;
}

/**
 * @param {string} path
 * @param {RequestInit} [init]
 */
async function github(path, init = {}) {
  const response = await globalThis.fetch(`${API}${path}`, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  });
  return response;
}

/** Every page of a list endpoint, up to PAGE_LIMIT pages of 100. */
async function all(path) {
  const items = [];
  const join = path.includes('?') ? '&' : '?';
  for (let page = 1; page <= PAGE_LIMIT; page++) {
    const response = await github(`${path}${join}per_page=100&page=${page}`);
    if (!response.ok) {
      throw new Error(
        `GET ${path} answered ${response.status}: ${await response.text()}`,
      );
    }
    const batch = await response.json();
    items.push(...batch);
    if (batch.length < 100) break;
  }
  return items;
}

/** The issue for one alert: what is wrong, where, and when it is done. */
function issueFor(alert, repository) {
  const rule = alert.rule ?? {};
  const instance = alert.most_recent_instance ?? {};
  const location = instance.location ?? {};
  const path = location.path ?? 'unknown file';
  const line = location.start_line ?? 1;
  const severity = rule.security_severity_level ?? rule.severity ?? 'unknown';
  const what = rule.description ?? rule.id ?? 'Code scanning alert';
  const message = (instance.message?.text ?? '').slice(0, 2000);
  const blob = `https://github.com/${repository}/blob/${alert.most_recent_instance?.commit_sha ?? 'main'}/${path}#L${line}`;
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
      '_Filed by the daily security alerts workflow._',
    ].join('\n'),
    labels: ['feature', 'size: S', 'review', 'security', 'bug'],
  };
}

async function codeScanning() {
  const response = await github(
    `/repos/${repo}/code-scanning/alerts?state=open&per_page=1`,
  );
  if (response.status === 404) {
    console.log('Code scanning is not set up for this repository.');
    return;
  }
  const alerts = await all(`/repos/${repo}/code-scanning/alerts?state=open`);
  const issues = await all(`/repos/${repo}/issues?state=all&labels=security`);
  const filed = issues.map((issue) => issue.body ?? '');
  console.log(`Open code scanning alerts: ${alerts.length}`);
  for (const alert of alerts) {
    const existing = filed.some((body) => body.includes(marker(alert.number)));
    const location = alert.most_recent_instance?.location ?? {};
    const summary = `#${alert.number} ${alert.rule?.id} at ${location.path}:${location.start_line}`;
    if (existing) {
      console.log(`- ${summary}: already has an issue`);
      continue;
    }
    if (dryRun) {
      console.log(`- ${summary}: would file an issue`);
      continue;
    }
    const created = await github(`/repos/${repo}/issues`, {
      method: 'POST',
      body: JSON.stringify(issueFor(alert, repo)),
    });
    if (!created.ok) {
      throw new Error(
        `Filing ${summary} answered ${created.status}: ${await created.text()}`,
      );
    }
    console.log(`- ${summary}: filed ${(await created.json()).html_url}`);
  }
}

/** True when open secret scanning alerts were found. */
async function secretScanning() {
  const response = await github(
    `/repos/${repo}/secret-scanning/alerts?state=open&per_page=100`,
  );
  if (!response.ok) {
    console.log(
      `Secret scanning alerts could not be read (${response.status}); the weekly security check scans the history instead.`,
    );
    return false;
  }
  const alerts = await response.json();
  console.log(`Open secret scanning alerts: ${alerts.length}`);
  if (alerts.length > 0) {
    console.log(
      `::error::${alerts.length} open secret scanning alert(s). Rotate the secret and close the alert in the repository's Security tab; never file it as a public issue.`,
    );
    return true;
  }
  return false;
}

if (!repo || !token) {
  console.log('::error::GITHUB_REPOSITORY and GITHUB_TOKEN must be set.');
  process.exit(1);
}
await codeScanning();
if (await secretScanning()) process.exit(1);
