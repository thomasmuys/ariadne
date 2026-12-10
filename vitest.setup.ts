import nodeConsole from 'node:console';

/**
 * happy-dom never loads iframe pages in tests, and says so with a full stack
 * each time an embed is drawn. It writes to Node's own console, not Vitest's.
 * Drop only that message, so a passing run stays quiet and every other error
 * still shows.
 */
const IFRAME_DISABLED = 'Iframe page loading is disabled.';

function isDisabledIframe(value: unknown): boolean {
  return (
    value instanceof Error &&
    value.name === 'NotSupportedError' &&
    value.message.endsWith(IFRAME_DISABLED)
  );
}

const consoleError = nodeConsole.error.bind(nodeConsole);
nodeConsole.error = (...args: unknown[]) => {
  if (!isDisabledIframe(args[0])) consoleError(...args);
};
