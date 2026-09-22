import { randomUUID } from 'node:crypto';
import { allocateItemId } from '../domain/identity.ts';
export function newItemId() {
  return allocateItemId(randomUUID);
}
