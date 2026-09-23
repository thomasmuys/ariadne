import type { ItemId } from '../../content/index.ts';

/** A reference is directional; membership never transfers item ownership. */
export type Relationship =
  | {
      readonly kind: 'link';
      readonly sourceId: ItemId;
      readonly targetId: ItemId;
    }
  | {
      readonly kind: 'membership';
      readonly containerId: ItemId;
      readonly memberId: ItemId;
    };
