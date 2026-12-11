import { USAGE_RANGES } from '@ariadne/contracts';
import type { MainViewPlugin } from '../main-view.ts';
import { RANGE_LABELS, USAGE_TABS, type UsageTab } from './usage-figures.ts';
import { createUsageView } from './usage-view.ts';

const TAB_COMMANDS: Record<UsageTab, string> = {
  cost: 'Show usage at API prices',
  tokens: 'Show usage in tokens',
};

/**
 * The Usage view in the main window: its sidebar row after Agent runs,
 * and commands that open it on a range or counting in cost or tokens.
 */
export const usageView: MainViewPlugin = {
  spec: {
    name: 'usage',
    label: 'Usage',
    icon: 'usage',
    title:
      'See how many tokens AI work took and what it would cost at API prices',
    after: 'open-runs',
    region: 'Usage',
    className: 'view full usage-view',
    needsHost: true,
    keywords: ['tokens', 'cost', 'price', 'api', 'spend', 'dollars', 'chart'],
  },
  mount(root, shell) {
    const view = createUsageView({
      root,
      api: shell.api,
      openPrices: () => shell.commands.run('settings.usage'),
      openRuns: () => shell.commands.run('view.runs'),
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
      ...USAGE_TABS.map((tab) => ({
        id: `usage.${tab}`,
        title: TAB_COMMANDS[tab],
        keywords: ['usage', 'tokens', 'cost', 'api prices'],
        enabled: () => shell.connected,
        run: () => open(() => view.showTab(tab)),
      })),
    );
    return view;
  },
};
