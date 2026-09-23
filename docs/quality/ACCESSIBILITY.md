# Accessibility checklist for product screens

Use this checklist when adding or changing a screen. Apply the relevant rows to its normal, loading, empty, error, and recovery states. Record which rows were exercised and any limitation in the change's evidence. The [visual baseline](../design/VISUAL-BASELINE.md#keyboard-and-focus-contract) gives the detailed interaction contract; a passing code check alone does not establish usable keyboard or screen-reader behavior.

## Navigation and focus

- [ ] Use a navigation landmark, a main landmark, one page heading, and a visible **Skip to content** link. Mark the selected navigation destination. Tab and Shift+Tab follow the visual reading order; ordinary links and buttons use their native keyboard behavior.
- [ ] From a fresh launch and a direct item URL, use only the keyboard to reach every action. After opening a destination, focus its heading once the initial load completes. After creating a note, focus its title; Enter from the title moves into the editor.
- [ ] Back or an explicit return restores the invoking control and scroll where possible. If that control disappeared, focus the destination heading. A failed navigation focuses the error heading. Async refresh, saves, notifications, and list changes preserve the current focus, caret, and selection.
- [ ] Menus and modal dialogs have a name, keep Tab and Shift+Tab inside while open, and make the background inactive. Escape cancels a cancellable dialog and returns to its opener. It never accepts, discards, restores, or confirms. Collapsed navigation follows the same rules; if a viewport change hides its opener, return to a visible replacement. Collapsing a section containing focus returns focus to its toggle.

## Names, states, and recovery

- [ ] Every input, editor, button, icon action, region, and dialog has a useful accessible name. Labels identify fields; formatting toggles expose their pressed state; selected navigation and current results expose their state without relying on color alone.
- [ ] Announce loading, save progress, success, and background updates without moving focus. Distinguish empty results from failed reads. Expose errors through an alert or associated field message and provide a keyboard reachable Retry or other concrete recovery action. On invalid submission, focus the first invalid field or actionable error summary.
- [ ] Verify missing, inaccessible, trashed, and unsupported targets use accurate, neutral states and useful navigation or recovery actions. Do not reveal unauthorized names, snippets, counts, or linked context through labels, results, or announcements.
- [ ] Preserve visible focus in normal and forced-color modes. At standard, 125%, and 150% text size, verify a 320 CSS pixel viewport and a short window: content reflows without horizontal loss, dialog actions remain reachable, and controls remain operable with both spacing settings.

## Editing and consequential actions

- [ ] Preserve normal keyboard selection, composition, clipboard, undo, and redo in editors. Formatting actions retain or restore the editor selection. A link picker restores the selection on cancel and returns the caret to edited content after insertion.
- [ ] A route change, restart, or close with unsaved work offers explicit **Stay**, **Retry save**, and **Discard unsaved changes** choices; focus **Stay** first. Neither navigation nor Escape implies discard. External revisions keep the local draft and selection until the user deliberately reconciles or opens newer content.
- [ ] Accept, reject, and restore identify the selected object and resulting action in words. A successful operation announces its result and places focus on a meaningful status or destination. Revision checks, authorization, validation, transactions, and resource retention remain in shared application operations, so keyboard and pointer actions have the same outcome.

## Evidence for a changed screen

- [ ] Exercise the complete affected route journey with real Tab, Shift+Tab, Enter, arrow keys where a widget defines them, and Escape in a browser and, for desktop behavior, a packaged or installed desktop build. Include direct load, return focus, slow/empty/error/retry states, and a narrow viewport. Test the writing journey with synthetic data: create, type, save, leave, reopen, save failure, and an external revision while typing when those operations are present.
- [ ] Inspect the rendered accessibility tree for names, roles, states, landmarks, and announcements; inspect screenshots for visible focus, contrast, scaling, and reflow. Record the source revision, build/runtime, fixture/profile, steps, observations, failures, and artifact locations. State clearly when screen-reader speech or a platform combination was not observed. Keep personal content and credentials out of fixtures and evidence.

Later screens add their own route-specific cases. A project item must return to its originating row even when the same item appears elsewhere; filtered lists must retain query focus through slow, empty, and failed results; media and linked targets must distinguish missing originals from unavailable previews or targets. The [browser and desktop smoke guide](SMOKE.md) describes the current reusable harness and its limits.

## Initial route evidence

The initial Workspace, sample item, recovery example, and native note routes are exercised against the production renderer by `npm run test:browser` with Playwright Chromium. The keyboard cases use Tab, Enter, arrows, and Escape, inspect roles and accessible names, and assert focus after navigation, errors, retry, saving, and return. A held sample retry verifies that focus remains on the named loading status until the recovered heading takes focus. Direct native note URLs cover both a missing item and a rejected read; the former offers a route home, while the latter offers Retry and a route home. The native writing journey uses a synthetic desktop bridge to create, edit, save, return, and reopen a note, including a held note-list refresh and revision assertions.

At 320 × 800 CSS pixels and 150% text, the tests check Workspace, sample recovery, and native note actions. At 320 × 400 and 125% text with Compact spacing, they check the recovery and native note routes again. They assert no document-level horizontal overflow, keyboard reachability of key controls, and viewport bounds for focused actions; the sample recovery case also measures the full focus outline clearance. Computed body and native Title font sizes confirm scaling. A browser capture of an initially clipped Retry focus ring led to scroll clearance for focused controls; the corrected production browser suite passes all nine cases.

This is Chromium coverage of the production renderer, with synthetic data for native note operations. It does not establish actual screen-reader speech, every assistive-technology/platform combination, or a packaged desktop text-scaling observation. Later screens must add their own route and state evidence using the checklist above.
