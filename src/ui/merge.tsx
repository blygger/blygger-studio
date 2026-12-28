/**
 * Merge-in (spec 0.4 §16.17, decision #127): one page for both directions.
 *
 * - "merge" starts at the source (the reading ⋯ menu, a pinned version in the
 *   editor's history): the page knows the source and asks for the target.
 * - "merge from…" starts at the target (the editor's ⋯ menu): the page knows
 *   the target and asks for the source.
 *
 * Either way the act is the same: a pinned version of the source is appended
 * at the bottom of the target's working copy and recorded as pending, and the
 * editor opens on the target. Publishing finishes the merge, and the editor
 * then offers to withdraw the source with a pointer here. A merge needs a
 * pinned version, so an unpinned version of your own is offered as "pin and
 * merge", which says that the pin is permanent.
 */
import { useEffect, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { BlyggerApi, unwrap } from '../../sdk/dist/browser.js';
import { client, queryClient } from './data.ts';
import { Button, Failure, useChrome } from './components.tsx';
import { confirm, toast } from './sheets.tsx';
import { canSearchText, SEARCH_PROMPT, useSearch, type Hit } from './search.tsx';
import { loadForkOptions } from './catalog.tsx';

export type MergeSearch = { id?: string; sub?: string; version?: number; target?: string };

export function validateMergeSearch(search: Record<string, unknown>): MergeSearch {
  const version = Number(search.version);
  return {
    id: typeof search.id === 'string' && search.id ? search.id : undefined,
    sub: typeof search.sub === 'string' && search.sub ? search.sub : undefined,
    version: Number.isInteger(version) && version > 0 ? version : undefined,
    target: typeof search.target === 'string' && search.target ? search.target : undefined,
  };
}

type Own = { status: string; version: number; revision: number };

/** What the page needs to know before it can offer anything. */
export async function loadMerge(search: MergeSearch) {
  const [options, own, target] = await Promise.all([
    search.id ? loadForkOptions(search.id, search.sub) : null,
    // Our own source: its latest version may be unpinned, and then we offer to pin it.
    search.id && !search.sub ? unwrap(BlyggerApi.getItem({ client, path: { id: search.id } })).then((item) => item as unknown as Own).catch(() => null) : null,
    search.target ? unwrap(BlyggerApi.getItem({ client, path: { id: search.target } })).catch(() => null) : null,
  ]);
  return { options, own, target };
}

function Picker({ label, source, exclude, onPick }: { label: string; source: 'all' | 'mine'; exclude?: string; onPick: (hit: Hit) => void }) {
  const [q, setQ] = useState('');
  const ready = canSearchText(q);
  const { hits, loading, error } = useSearch(ready ? { q, source, ...(source === 'mine' ? { include: 'drafts' as const } : {}) } : undefined);
  return (
    <div className="card">
      <label className="field">
        <span>{label}</span>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="search your items and what you read" autoFocus />
      </label>
      <Failure error={error} />
      {!ready ? <p className="hint">{SEARCH_PROMPT}</p> : loading && !hits.length ? <p className="hint">searching…</p> : null}
      <ul className="search-list">
        {hits.filter((hit) => hit.id !== exclude).map((hit) => (
          <li key={JSON.stringify([hit.source, hit.subscriptionId, hit.id])}>
            <Button className="btn btn-ghost" data-action="merge-pick" onClick={() => onPick(hit)}>
              {hit.label || hit.excerpt}
              <span className="hint"> · {hit.source === 'mine' ? (hit.draft ? 'your draft' : 'yours') : hit.sourceTitle ?? 'imported'}</span>
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function MergePage({ search, data }: { search: MergeSearch; data: Awaited<ReturnType<typeof loadMerge>> }) {
  useChrome({ framed: false });
  const navigate = useNavigate();
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const go = (next: MergeSearch) => void navigate({ to: '/merge', search: next as never });
  useEffect(() => setError(undefined), [search.id, search.target]);

  const run = async (version: number, needsPin: boolean, targetId: string) => {
    if (busy || !search.id || !data.options) return;
    setBusy(true);
    setError(undefined);
    try {
      if (needsPin) {
        const ok = await confirm({
          title: `Pin v${version} and merge it?`,
          body: 'A merge copies a pinned version, so readers can always fetch what was merged. A pin is permanent: v' + version + ' stays fetchable forever, even if you withdraw the item later.',
          ok: 'pin and merge',
        });
        if (!ok) return;
        const fresh = await unwrap(BlyggerApi.getItem({ client, path: { id: search.id } }));
        await unwrap(BlyggerApi.pinItem({ client, path: { id: search.id, version: String(version) as never }, body: { expectedRevision: fresh.revision } }));
      }
      const target = await unwrap(BlyggerApi.getItem({ client, path: { id: targetId } }));
      await unwrap(BlyggerApi.mergeItem({ client, path: { id: targetId }, body: { source: { origin: data.options.origin, id: search.id, version }, expectedRevision: target.revision } }));
      await queryClient.invalidateQueries();
      toast(`Merged v${version} into the working copy, at the bottom. Publish to finish the merge.`, { tone: 'ok' });
      await navigate({ to: '/edit/$id', params: { id: targetId } });
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  };

  // Step 1, from the target end: choose what to merge in.
  if (!search.id) {
    return (
      <>
        <h2 className="view-h">merge from…</h2>
        <p className="hint">Choose the item whose words go into this one. Its pinned text is added at the bottom of your working copy.</p>
        <Picker label="merge from" source="all" exclude={search.target} onPick={(hit) => go({ target: search.target, id: hit.id, sub: hit.source === 'mine' ? undefined : hit.subscriptionId ?? undefined })} />
      </>
    );
  }

  const pinned = data.options?.versions ?? [];
  const own = data.own;
  // An own item's latest version, offered with a pin when it has none yet.
  const latestUnpinned = own && own.status === 'public' && !pinned.some((v) => v.version === own.version) ? own.version : null;
  const versions = [...pinned.map((v) => ({ version: v.version, note: v.note, at: v.at, needsPin: false })), ...(latestUnpinned ? [{ version: latestUnpinned, note: null, at: '', needsPin: true }] : [])]
    .sort((a, b) => b.version - a.version);
  const chosen = search.version ?? (versions.length === 1 ? versions[0].version : undefined);

  return (
    <>
      <h2 className="view-h">
        merge <small className="mono">{search.id}</small>
        {data.target ? <> into <small className="mono">{data.target.id}</small></> : null}
      </h2>
      <p className="hint">
        The version you choose is copied to the bottom of the target's working copy, like a fork: quotes become plain blockquotes, and AI-generated passages stay disclosed. Publishing the target records the merge.
      </p>
      <Failure error={error || data.options?.error} />
      {versions.length ? (
        <div className="card">
          {versions.map((v) => (
            <div className="kv" key={v.version}>
              <span className="vnum">v{v.version}</span>
              {v.at ? <span className="muted">{v.at}</span> : <span className="muted">latest, not pinned</span>}
              <span>{v.note}</span>
              <span className="spacer" />
              <Button
                className={chosen === v.version ? 'btn btn-primary btn-mini' : 'btn btn-ghost btn-mini'}
                data-action="merge-version"
                disabled={busy}
                onClick={() => (search.target ? void run(v.version, v.needsPin, search.target) : go({ ...search, version: v.version }))}
              >
                {search.target ? (v.needsPin ? `pin v${v.version} and merge` : `merge v${v.version}`) : chosen === v.version ? `v${v.version} chosen` : `choose v${v.version}`}
              </Button>
            </div>
          ))}
        </div>
      ) : (
        <p className="hint">This item has no pinned version to merge. {search.sub ? 'Its author has not pinned one.' : 'Publish it first.'}</p>
      )}
      {!search.target && chosen ? (
        <Picker
          label={`merge v${chosen} into`}
          source="mine"
          exclude={search.sub ? undefined : search.id}
          onPick={(hit) => void run(chosen, versions.find((v) => v.version === chosen)?.needsPin ?? false, hit.id)}
        />
      ) : null}
    </>
  );
}

/**
 * After a publish that recorded merges (§16.17 rule 1), offer to withdraw each
 * merged item of ours with a pointer to the new version (rule 2). A pinned
 * version stays fetchable; the endcap says where the words went.
 */
export async function offerWithdrawMerged(targetId: string, version: number, merged: readonly { origin: string; id: string }[]) {
  for (const source of merged) {
    const item = await unwrap(BlyggerApi.getItem({ client, path: { id: source.id } })).catch(() => null);
    // Only our own, still-published sources can be withdrawn from here.
    if (!item || item.status !== 'public') continue;
    const ok = await confirm({
      title: 'Withdraw the merged item?',
      body: `Its words are now in v${version} of this item. Withdrawing it leaves its pinned versions fetchable, and its page will say it was merged here.`,
      ok: 'withdraw it',
      cancel: 'keep it',
      danger: true,
    });
    if (!ok) continue;
    await unwrap(BlyggerApi.withdrawItem({ client, path: { id: source.id }, body: { expectedRevision: item.revision, mergedInto: { origin: source.origin, id: targetId, version } } }));
    toast('Withdrawn, with a pointer to this item.', { tone: 'ok' });
  }
  await queryClient.invalidateQueries();
}
