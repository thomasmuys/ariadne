import { quitQuestion, type QuitQuestion } from './rules.ts';

/** What Quit needs from the app, so it can be tested without Electron. */
export interface QuitSteps {
  /** The titles of the agent runs at work; none when the host can't say. */
  workingRuns(): Promise<string[]>;
  /** Shows the question; resolves to whether the user chose Quit anyway. */
  ask(question: QuitQuestion): Promise<boolean>;
  /** Quits for real (`app.quit()`), through the usual save and stop. */
  quit(): void;
  /** Whether staying means staying in the tray (no window shows). */
  inTray(): boolean;
}

/**
 * Quitting for real, from the tray, the app menu, Ctrl+Q, Settings or
 * Ctrl+K. While agent runs work it asks first: staying keeps everything as
 * it was, Quit anyway stops them as interrupted, as any quit does. A quit
 * Windows or an update starts never asks: it runs `app.quit()` itself.
 */
export function createQuit(steps: QuitSteps): () => Promise<void> {
  let asking = false;
  return async () => {
    // A second Quit while the question shows changes nothing.
    if (asking) return;
    asking = true;
    try {
      const question = quitQuestion(await steps.workingRuns(), steps.inTray());
      if (question && !(await steps.ask(question))) return;
      steps.quit();
    } finally {
      asking = false;
    }
  };
}
