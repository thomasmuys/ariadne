import { expect, test } from '@playwright/test';
import type {
  ContainerView,
  DesktopBridge,
  MembershipView,
} from '../../src/contracts/index.ts';

test('keyboard creation and membership keep one canonical note link', async ({
  page,
}) => {
  const containerId = '12345678-1234-4234-8234-123456789abc';
  const noteId = '12345678-1234-4234-8234-123456789abd';
  await page.addInitScript(
    ({ containerId, noteId }) => {
      let container: ContainerView | null = null;
      let active = true;
      let membership: MembershipView = {
        containerId,
        memberId: noteId,
        revision: 0,
        attached: false,
      };
      let sequence = 0;
      const listeners = new Set<
        (change: { sequence: number; containerId: string }) => void
      >();
      const timestamp = '2026-01-01T00:00:00.000Z';
      const bridge: Partial<DesktopBridge> = {
        getAppearance: () =>
          Promise.resolve({
            version: 1,
            density: 'comfortable',
            textSize: 'standard',
          }),
        setAppearance: () => Promise.resolve(undefined),
        listNotes: () =>
          Promise.resolve([
            {
              status: 'ready',
              note: {
                itemId: noteId,
                title: 'Shared note',
                revision: 1,
                editor: {
                  formatVersion: 1,
                  document: { type: 'doc', content: [{ type: 'paragraph' }] },
                },
                createdAt: timestamp,
                updatedAt: timestamp,
              },
            },
          ]),
        onNoteChange: () => () => {},
        listContainers: () =>
          Promise.resolve(container && active ? [container] : []),
        readContainer: (id) =>
          Promise.resolve(
            id === containerId && container && active
              ? { status: 'ready', container }
              : { status: 'missing' },
          ),
        executeContainer: (command) => {
          if (command.kind === 'create') {
            container = {
              itemId: containerId,
              type: command.containerType,
              title: command.title,
              description: command.description,
              revision: 1,
              createdAt: timestamp,
            };
          } else if (command.kind === 'delete' && container) {
            active = false;
            container = { ...container, revision: 2 };
          } else throw new Error('Unsupported test command');
          sequence += 1;
          const result = { status: 'saved' as const, container, sequence };
          listeners.forEach((listener) => {
            listener({ sequence, containerId });
          });
          return Promise.resolve(result);
        },
        listMembers: () =>
          Promise.resolve(
            membership.attached
              ? [{ membership, title: 'Shared note', type: 'note' }]
              : [],
          ),
        readMembership: () => Promise.resolve(membership),
        executeMembership: (command) => {
          membership = {
            containerId,
            memberId: noteId,
            revision: membership.revision + 1,
            attached: command.kind === 'add',
          };
          sequence += 1;
          const result = { status: 'saved' as const, membership, sequence };
          listeners.forEach((listener) => {
            listener({ sequence, containerId });
          });
          return Promise.resolve(result);
        },
        onWorkspaceChange: (listener) => {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
      };
      Object.assign(window, { ariadne: bridge });
    },
    { containerId, noteId },
  );
  await page.goto('/');
  const title = page.getByRole('textbox', { name: 'Title' });
  await title.focus();
  await page.keyboard.type('Research');
  await page.getByRole('button', { name: 'Create', exact: true }).focus();
  await page.keyboard.press('Enter');
  const project = page.getByRole('link', { name: 'Research' });
  await expect(project).toHaveAttribute('href', `#/containers/${containerId}`);
  await project.focus();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('heading', { name: 'Research', level: 1 }),
  ).toBeFocused();
  await page
    .getByRole('combobox', { name: 'Add an existing note' })
    .selectOption(noteId);
  await page.getByRole('button', { name: 'Add note' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('link', { name: 'Shared note' })).toHaveAttribute(
    'href',
    `#/items/${noteId}`,
  );
  await page.getByRole('button', { name: 'Remove from project' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('No items in this project yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Delete project…' }).focus();
  await page.keyboard.press('Enter');
  await expect(
    page.getByText('Its notes remain in the workspace and in other projects.'),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Confirm delete' }),
  ).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('button', { name: 'Delete project…' }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('button', { name: 'Confirm delete' }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('heading', { name: 'Workspace', level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Workspace', level: 1 }),
  ).toBeFocused();
  await expect(page.getByRole('link', { name: 'Research' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Shared note' })).toBeVisible();
});
