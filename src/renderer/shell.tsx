import { AppearanceControls } from './appearance-controls.tsx';
import * as Dialog from '@radix-ui/react-dialog';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useRef, useState } from 'react';
import type { Ref } from 'react';

function WorkspaceLink({
  current,
  onNavigate,
  anchorRef,
}: {
  readonly current: boolean;
  readonly onNavigate?: () => void;
  readonly anchorRef?: Ref<HTMLAnchorElement>;
}) {
  return (
    <a
      href="#/"
      aria-current={current ? 'page' : undefined}
      onClick={onNavigate}
      ref={anchorRef}
    >
      Workspace
    </a>
  );
}

function HelpMenu() {
  const [guide, setGuide] = useState<'keyboard' | 'about' | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  return (
    <Dialog.Root
      open={guide !== null}
      onOpenChange={(open) => {
        if (!open) setGuide(null);
      }}
    >
      <DropdownMenu.Root>
        <DropdownMenu.Trigger
          className="button-secondary help-trigger"
          ref={trigger}
        >
          Help
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            className="menu-content"
            align="end"
            sideOffset={8}
            collisionPadding={12}
            onCloseAutoFocus={(event) => {
              // The dialog owns focus after selection; ordinary menu dismissal
              // still returns to its trigger using Radix's default behavior.
              if (guide !== null) event.preventDefault();
            }}
          >
            <DropdownMenu.Item
              className="menu-item"
              onSelect={() => {
                setGuide('keyboard');
              }}
            >
              Keyboard guide
            </DropdownMenu.Item>
            <DropdownMenu.Item
              className="menu-item"
              onSelect={() => {
                setGuide('about');
              }}
            >
              About Ariadne
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content
          className="dialog-content help-dialog"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            closeButton.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus();
          }}
        >
          <Dialog.Title>
            {guide === 'keyboard' ? 'Keyboard guide' : 'About Ariadne'}
          </Dialog.Title>
          <div
            className="dialog-body"
            role="region"
            aria-label="Help details"
            tabIndex={0}
          >
            <Dialog.Description>
              {guide === 'keyboard'
                ? 'Move around this workspace with your keyboard.'
                : 'A quiet place for your notes and projects.'}
            </Dialog.Description>
            {guide === 'keyboard' ? (
              <dl className="keyboard-guide">
                <div>
                  <dt>Tab / Shift+Tab</dt>
                  <dd>Move between links and buttons.</dd>
                </div>
                <div>
                  <dt>Enter</dt>
                  <dd>Follow a link or activate a focused control.</dd>
                </div>
                <div>
                  <dt>Arrow keys</dt>
                  <dd>
                    Move between Help menu items. Home and End jump to the first
                    and last item.
                  </dd>
                </div>
                <div>
                  <dt>Escape</dt>
                  <dd>Close a menu or dialog and return to its button.</dd>
                </div>
              </dl>
            ) : (
              <p>
                This early workspace contains synthetic examples and a
                session-only editor sample. Your personal content is not loaded
                or saved here.
              </p>
            )}
          </div>
          <div className="dialog-actions">
            <Dialog.Close asChild>
              <button type="button" ref={closeButton}>
                Close
              </button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Shell({
  workspaceCurrent,
}: {
  readonly workspaceCurrent: boolean;
}) {
  const [navigationOpen, setNavigationOpen] = useState(false);
  const navigationChanged = useRef(false);
  const navigationTrigger = useRef<HTMLButtonElement>(null);
  const desktopWorkspaceLink = useRef<HTMLAnchorElement>(null);
  return (
    <>
      <header className="shell-header">
        <span className="brand">Ariadne</span>
        <Dialog.Root open={navigationOpen} onOpenChange={setNavigationOpen}>
          <Dialog.Trigger
            className="button-secondary navigation-trigger"
            ref={navigationTrigger}
          >
            Open navigation
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className="dialog-overlay" />
            <Dialog.Content
              className="dialog-content navigation-dialog"
              onCloseAutoFocus={(event) => {
                if (navigationChanged.current) event.preventDefault();
                else if (
                  navigationTrigger.current &&
                  getComputedStyle(navigationTrigger.current).display === 'none'
                ) {
                  // Resizing can hide the opener while its modal is active.
                  // Restore to the desktop navigation that replaced it.
                  event.preventDefault();
                  desktopWorkspaceLink.current?.focus();
                }
                navigationChanged.current = false;
              }}
            >
              <Dialog.Title>Navigation</Dialog.Title>
              <Dialog.Description>
                Choose a workspace destination.
              </Dialog.Description>
              <nav aria-label="Main">
                <WorkspaceLink
                  current={workspaceCurrent}
                  onNavigate={() => {
                    navigationChanged.current = !workspaceCurrent;
                    setNavigationOpen(false);
                  }}
                />
              </nav>
              <div className="dialog-actions">
                <Dialog.Close asChild>
                  <button type="button">Close navigation</button>
                </Dialog.Close>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
        <AppearanceControls />
        <HelpMenu />
      </header>
      <aside className="sidebar">
        <nav aria-label="Main">
          <WorkspaceLink
            current={workspaceCurrent}
            anchorRef={desktopWorkspaceLink}
          />
        </nav>
        <p className="sidebar-caption">A little room to think.</p>
      </aside>
    </>
  );
}
