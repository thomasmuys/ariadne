import type { HostFeature } from '../host-feature.ts';
import { createResourceMeter } from './meter.ts';
import { processLister } from './process-list.ts';

/** What the host and its programs use, for the Status panel and Diagnostics. */
export function resourcesFeature(
  meter = createResourceMeter({ list: processLister() }),
): HostFeature<'resources.now'> {
  return { handlers: { 'resources.now': () => meter.read() } };
}
