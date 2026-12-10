import type { ConnectionStatus, ConnectionTest } from '@ariadne/contracts';

/**
 * How Settings › AI › Connections words a connection's status: a state
 * (a dot and a word, as every status is shown) and the facts below it.
 */

/**
 * - `checking`: no answer yet.
 * - `ready`: nothing in the way.
 * - `attention`: installed, but something stops it; the row says what.
 * - `off`: not installed or not running, which is fine if it isn't used.
 */
export type ConnectionState = 'checking' | 'ready' | 'attention' | 'off';

export interface StatusWords {
  state: ConnectionState;
  /** The word beside the dot. */
  word: string;
  /** Short lines on what was found: version, account, where. */
  facts: string[];
}

/** The words for a status; undefined status is a check on its way. */
export function statusWords(status: ConnectionStatus | undefined): StatusWords {
  if (!status) return { state: 'checking', word: 'Checking…', facts: [] };
  const local = status.id === 'local';
  if (status.found === null)
    return { state: 'off', word: 'Not installed', facts: [] };
  const facts: string[] = [];
  if (status.version) facts.push(`Version ${status.version}`);
  if (local) {
    if (status.account) facts.push(`Has ${status.account}`);
  } else if (status.signedIn === true) {
    facts.push(status.account ? `Signed in as ${status.account}` : 'Signed in');
  } else if (status.signedIn === null && !status.problem) {
    facts.push('Test checks its sign-in.');
  }
  facts.push(`${local ? 'Address' : 'Installed at'} ${status.found}`);
  // The local server answers nothing: it is off, unless the user uses it.
  if (local && status.fixes.some((fix) => fix.kind === 'install'))
    return { state: 'off', word: 'Not running', facts };
  if (status.problem)
    return { state: 'attention', word: 'Needs attention', facts };
  return { state: 'ready', word: 'Ready', facts };
}

/** What a live test found, in words. */
export function testWords(test: ConnectionTest): string {
  const seconds = `${(test.ms / 1000).toFixed(1)} s`;
  if (!test.ok) return `Test failed: ${test.text}`;
  return test.asked
    ? `Works: it answered “${test.text}” in ${seconds}.`
    : `Works: it started and opened a session in ${seconds}.`;
}
