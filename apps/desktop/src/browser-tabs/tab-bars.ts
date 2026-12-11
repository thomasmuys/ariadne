import type { BrowserAction } from './browser-state.ts';
import type { PermissionPrompts } from './permission-prompts.ts';
import type { TabPage } from './tab-page.ts';

/** The user's answer on a tab's bar: a permission, or a sign-in. */
export function answerBar(
  action: Extract<BrowserAction, { type: 'permission' | 'sign-in' }>,
  page: Pick<TabPage, 'signIn'> | undefined,
  prompts: Pick<PermissionPrompts, 'answer'>,
): void {
  if (action.type === 'sign-in') {
    page?.signIn(action.prompt, action.credentials);
    return;
  }
  const { id, prompt, answer, source } = action;
  prompts.answer(id, prompt, answer, source);
}
