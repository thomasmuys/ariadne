# Interaction and visual foundation

Issue [#7](https://github.com/thomasmuys/ariadne/issues/7), catalogue **190**. The existing read-only renderer now uses the changeable [visual baseline](../design/VISUAL-BASELINE.md) with semantic CSS tokens and Radix menu/dialog interactions.

## Presentation contract

`src/renderer/tokens.css` is the adjustment point for the warm theme. It defines semantic canvas, surface, text, accent, selected, border, control-border and focus colors; local interface/writing fonts; type sizes and line heights; the 4/8/12/16/24/32 px spacing scale; radius, focus outline and layer values; and comfortable density aliases for target size, control padding, row gaps and panel padding. These root-scoped variables also reach Radix portals on the document body. `styles.css` composes them without a component theme provider. Interface text starts at 14 px, writing at 18 px/1.7 with a 68-character maximum, using relative units that follow text scaling. The 240 px sidebar collapses at 48 rem into a labeled navigation dialog. Page content and dialogs reflow. The Help dialog keeps its title and Close action visible while a labeled, keyboard-focusable details region scrolls within the viewport; initial focus remains on Close even at increased zoom.

The pale `--color-border` only separates surfaces. The stronger `--color-control-border` identifies secondary buttons and popup boundaries. Selected navigation has both text weight and `aria-current`; keyboard menu selection has an inset outline. Focus uses a 3 px outline with a 4 px offset, and forced-colors mode uses the system Highlight color. Normal links stay underlined. Comfortable density is the sole shipped default; #40 will supply user controls and any persistence. It can change spacing aliases without changing writing typography or content.

## Interaction ownership

`src/renderer/shell.tsx` composes exact dependencies `@radix-ui/react-dropdown-menu` **2.1.24** and `@radix-ui/react-dialog` **1.1.23**. There is no parallel custom focus-trap, roving menu implementation, or global keyboard shortcut listener. Radix owns keyboard menu movement/typeahead, Escape, modal focus containment, background hiding and pointer dismissal. The authored code supplies names, descriptions, presentation and the menu-to-dialog focus handoff. A dialog opened from a disappearing menu item returns focus to **Help**. Ordinary menu dismissal also returns to Help. Opening **Keyboard guide** or **About Ariadne** focuses **Close**; neither action changes the route or content. The navigation dialog returns to **Open navigation** on cancellation, while selecting a new route lets the existing destination-heading/return-focus contract run.

The Workspace and its two samples remain clearly synthetic and read-only. Existing loading, Retry, unavailable-item, deep-link, Back and Skip to content behavior remains in the same renderer. No unavailable Library/Tasks/Changes controls, sample counts, editor, theme picker or settings store is introduced.

This is renderer presentation only: no application/domain writes, public transport contracts, data/schema formats, stable IDs, managed resources or migrations change. Electron sandbox/preload/bridge security stays with its existing owner. No personal or Life Atlas data is loaded. Replacing a primitive or adjusting tokens requires interaction/layout regression checks; it does not require a content migration. Removing these samples later removes only synthetic fixture references and their tests.

## Validation

Use the existing pinned runtime and commands: `npm ci --ignore-scripts`, `npm run quality`, then on Windows `npm run desktop:install` and `npm run test:desktop` against the built application. Renderer unit tests exercise both Help dialogs, menu navigation, focus handoff/restoration, background hiding and existing recovery/route cases. They do not claim actual browser Tab behavior or visual contrast from jsdom. The desktop acceptance helper exercises the production Electron renderer with native keyboard events, captures named modal and focus states, checks contrast using rendered styles, and captures narrow/200% zoom screenshots. Evidence is preserved outside Git with the issue candidate; independent review and live CI remain separate requirements.

## Primary references

The official [Dropdown Menu](https://www.radix-ui.com/primitives/docs/components/dropdown-menu) and [Dialog](https://www.radix-ui.com/primitives/docs/components/dialog) references describe the supported composition and keyboard behaviors. Official npm package metadata was checked on 15 September 2026 for the exact pinned package versions and React 19 peers. Lifecycle scripts are disabled during dependency installation; the desktop binary keeps its existing explicit installer.
