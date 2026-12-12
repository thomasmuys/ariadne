import type { RpcMethodName } from '@ariadne/contracts';
import type { RpcHandlers } from '../rpc.ts';
import type { RawDiagnostic } from './log.ts';

/** A host call that takes longer than this is logged as slow. */
const SLOW_CALL_MS = 200;
/** A host start that takes longer than this is logged with its phases. */
const SLOW_START_MS = 1000;

/** Where slow entries go: the diagnostics log. */
export interface SlowLog {
  record(raw: RawDiagnostic): void;
}

/**
 * Calls that wait on something outside Ariadne by design: the network, a
 * model, another program, the user, or a long job they asked for. Their time
 * says nothing about Ariadne's own speed, so they are never logged as slow.
 */
const WAITS_BY_DESIGN: ReadonlySet<RpcMethodName> = new Set<RpcMethodName>([
  'health',
  'ai.localServer',
  'ai.setLocalServer',
  'backups.restore',
  'backups.run',
  'backups.setFolder',
  'backups.setPassphrase',
  'browser.answer',
  'browser.serve',
  'calendars.add',
  'calendars.refresh',
  'calendars.update',
  'clips.link',
  'clips.text',
  'connections.install',
  'connections.installPlan',
  'connections.status',
  'connections.test',
  'conversations.send',
  'conversations.stop',
  // Reading the log must not add to it.
  'diagnostics.list',
  'diagnostics.record',
  'files.upload',
  'files.append',
  'files.finish',
  'improve.start',
  'links.preview',
  'mail.attachToPage',
  'mail.connect',
  'mail.disconnect',
  'mail.get',
  'mail.makeTask',
  'mail.markUnread',
  'mail.move',
  'mail.readAttachment',
  'mail.send',
  'mail.sendNew',
  'mail.sync',
  'mail.triage',
  'mail.undoMove',
  'mail.unlock',
  'mail.writeDraft',
  'projectFiles.locate',
  'projectFiles.searchText',
  'projects.addFolder',
  'runs.accept',
  'runs.keep',
  'runs.models',
  'runs.review',
  'runs.workingCopies',
  'runs.removeCopy',
  'runs.start',
  'runs.stop',
  'search.meaning',
  'tasks.codeLinks',
]);

/** Whether `method`'s time is Ariadne's own, so a slow call is worth logging. */
export function timesItself(method: RpcMethodName): boolean {
  return !WAITS_BY_DESIGN.has(method);
}

/** Milliseconds as an entry says them: whole numbers. */
const ms = (value: number) => String(Math.round(value));

/**
 * Wraps every handler so a call over `SLOW_CALL_MS` adds a slow entry to
 * `log`, naming the method and its time but never its params. Calls that
 * wait on something outside Ariadne by design are left as they are.
 */
export function timeHandlers<Context>(
  handlers: RpcHandlers<Context>,
  log: SlowLog,
  now: () => number = () => performance.now(),
): RpcHandlers<Context> {
  const timed: Record<string, unknown> = {};
  for (const [method, handler] of Object.entries(handlers) as [
    RpcMethodName,
    (params: unknown, context: Context) => unknown,
  ][]) {
    timed[method] = !timesItself(method)
      ? handler
      : (params: unknown, context: Context) => {
          const started = now();
          const done = () => {
            const took = now() - started;
            if (took > SLOW_CALL_MS)
              log.record({
                level: 'info',
                kind: 'slow',
                source: 'host',
                message: `${method} took ${ms(took)} ms`,
                details: { method, ms: ms(took) },
              });
          };
          let result: unknown;
          try {
            result = handler(params, context);
          } catch (error) {
            done();
            throw error;
          }
          if (result instanceof Promise) return result.finally(done);
          done();
          return result;
        };
  }
  return timed as RpcHandlers<Context>;
}

/**
 * Times the host's start, one phase after another, and logs the whole start
 * with each phase's time when it took over `SLOW_START_MS`.
 */
export function startPhases(now: () => number = () => performance.now()): {
  /** Ends the phase running now, named `name`, and starts the next. */
  phase(name: string): void;
  /** Logs the start when it was slow. */
  report(log: SlowLog): void;
} {
  const started = now();
  let last = started;
  const phases: Record<string, string> = {};
  return {
    phase(name) {
      const at = now();
      phases[`${name} ms`] = ms(at - last);
      last = at;
    },
    report(log) {
      const took = last - started;
      if (took <= SLOW_START_MS) return;
      log.record({
        level: 'info',
        kind: 'slow',
        source: 'host',
        message: `Starting the host took ${ms(took)} ms`,
        details: { ms: ms(took), ...phases },
      });
    },
  };
}
