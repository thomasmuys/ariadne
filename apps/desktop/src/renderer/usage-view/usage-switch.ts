import { USAGE_RANGES } from '@ariadne/contracts';
import type { MainViewPlugin } from '../main-view.ts';
import { BREAKDOWN_LABELS, BREAKDOWN_TABS } from './breakdown-lines.ts';
import { RANGE_LABELS, VIEW_TABS, type ViewTab } from './usage-figures.ts';
import { createUsageView } from './usage-view.ts';

/** Settings › Usage, at the plans' prices. */
const PLANS_TARGET = 'usage#usage-plans';

const TAB_COMMANDS: Record<ViewTab, string> = {
  cost: 'Show usage at API prices',
  tokens: 'Show usage in tokens',
  limits: 'Show usage limits',
};

const COUNT_KEYWORDS = ['usage', 'tokens', 'cost', 'api prices'];
const TAB_KEYWORDS: Record<ViewTab, string[]> = {
  cost: COUNT_KEYWORDS,
  tokens: COUNT_KEYWORDS,
  limits: [
    'usage',
    'limits',
    'subscription',
    'plan',
    'five hours',
    'week',
    'reset',
  ],
};

/**
 * The Usage view in the main window: its sidebar row after Agent runs,
 * and commands that open it on a range, counting in cost or tokens, or
 * on a breakdown, copy its breakdown and clear its filters.
 */
export const usageView: MainViewPlugin = {
  spec: {
    name: 'usage',
    label: 'Usage',
    icon: 'usage',
    title:
      'See how many tokens AI work took, what it would cost at API prices, and how close each plan is to its limits',
    after: 'open-runs',
    region: 'Usage',
    className: 'view full usage-view',
    needsHost: true,
    keywords: [
      'tokens',
      'cost',
      'price',
      'api',
      'spend',
      'dollars',
      'chart',
      'limits',
    ],
  },
  mount(root, shell, links) {
    const view = createUsageView({
      root,
      api: shell.api,
      openPrices: () => shell.commands.run('settings.usage'),
      openPlans: () => links.openSettings(PLANS_TARGET),
      openRuns: () => shell.commands.run('view.runs'),
      openRun: links.openRun,
      openConversation: links.openConversation,
      showNotice: shell.showNotice,
    });
    const open = (then: () => void) => {
      if (shell.commands.run('view.usage')) then();
    };
    shell.commands.add(
      ...USAGE_RANGES.map((range) => ({
        id: `usage.${range}`,
        title: `Show usage for the last ${RANGE_LABELS[range]}`,
        keywords: ['usage', 'tokens', 'cost', range],
        enabled: () => shell.connected,
        run: () => open(() => view.showRange(range)),
      })),
      ...VIEW_TABS.map((tab) => ({
        id: `usage.${tab}`,
        title: TAB_COMMANDS[tab],
        keywords: TAB_KEYWORDS[tab],
        enabled: () => shell.connected,
        run: () => open(() => view.showTab(tab)),
      })),
      ...BREAKDOWN_TABS.map((by) => ({
        id: `usage.by.${by}`,
        title:
          by === 'top'
            ? 'Show the runs and chats that used most'
            : `Break down usage by ${BREAKDOWN_LABELS[by].toLowerCase()}`,
        keywords: ['usage', 'breakdown', 'tokens', 'cost', by],
        enabled: () => shell.connected,
        run: () => open(() => view.showBreakdown(by)),
      })),
      {
        id: 'usage.copyCsv',
        title: 'Copy usage breakdown as CSV',
        keywords: ['usage', 'csv', 'spreadsheet', 'export', 'copy'],
        enabled: () => shell.connected && view.visible,
        run: () => view.copyCsv(),
      },
      {
        id: 'usage.everywhere',
        title: 'Count usage everywhere on this computer',
        keywords: ['usage', 'outside', 'terminal', 'claude code', 'codex'],
        enabled: () => shell.connected,
        run: () => open(() => view.showSource('everywhere')),
      },
      {
        id: 'usage.ariadneOnly',
        title: 'Count only usage in Ariadne',
        keywords: ['usage', 'outside', 'terminal', 'filter'],
        enabled: () => shell.connected,
        run: () => open(() => view.showSource('ariadne')),
      },
      {
        id: 'usage.planPrices',
        title: 'Set what your AI plans cost',
        keywords: ['usage', 'plan', 'subscription', 'price', 'monthly'],
        run: () => links.openSettings(PLANS_TARGET),
      },
      {
        id: 'usage.clearFilters',
        title: 'Clear usage filters',
        keywords: ['usage', 'filter', 'project', 'tool', 'account'],
        enabled: () => shell.connected,
        run: () => open(() => view.clearFilters()),
      },
    );
    return view;
  },
};
