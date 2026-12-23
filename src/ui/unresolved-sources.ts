// The sources an impyrt scope names that an item's last save could not resolve
// (studio#211). The server decides and says so on each save; the editor shows it
// until a later save of the same item resolves them or drops the names.
import { useSyncExternalStore } from 'react';

const NONE: readonly string[] = [];
const byItem = new Map<string, readonly string[]>();
const listeners = new Set<() => void>();

/** Record what the last save of `id` reported; an absent list means none. */
export function noteUnresolvedSources(id: string, names: readonly string[] | undefined): void {
  const next = names?.length ? names : NONE;
  if ((byItem.get(id) ?? NONE) === next || (!next.length && !byItem.has(id))) return;
  if (next.length) byItem.set(id, next);
  else byItem.delete(id);
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The names the last save of `id` could not resolve. */
export const useUnresolvedSources = (id: string | undefined): readonly string[] =>
  useSyncExternalStore(subscribe, () => (id ? byItem.get(id) : undefined) ?? NONE);
