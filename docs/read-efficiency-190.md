# Reader work: issue #190

Original implementation base: `upstream/main`, `956dee3` (0.73.1). This change keeps the shared ranking
algorithm, dense positions, API resources, cursor format and permission rules.
It changes how already-computed positions reach the derived table.

The PR now targets upstream/main `3e018c414bbabef7c0caa4b7ea05cee5f149f372`
(0.75.0), with client version 0.75.1. Upstream already owns `0066_met_origins`.
Our migrations are now `0067_reader_held_inputs.sql` and
`0068_collection_revisions.sql`. Earlier paths, fingerprints and source cuts
below are historical evidence from the original base. The final PR integration
results follow in the PR preparation section.

Original-base membership mutation status: `cb4ade4ea9c4` checks all44 operation
candidates with zero gaps:16 law kills,27 compiler rejections and one permitted
message choice. [The classification repair](oracle-classifications-190.md)
resolves the two local entries without adding API promises. Open-status text
below is retained as the history of the earlier runner.

## Laws and authority

The existing #170 law bounds derived work by changed inputs and requested output.
#171 requires held-import selection before page cutting and preserves Reading
continuations across read marks. `docs/api.md` requires relevant changes to
expire continuations. These remain the value and work authorities.

The current read-efficiency request and #190 authorize avoiding redundant
rewrites, including recomputation that produces the same order. That case
writes its generation receipt, not every position. A same-input builder whose
peer has already published writes nothing. An import without a subscription
cannot change ranking inputs: the history loader joins subscriptions.

Existing numerical bounds remain: the core oracle's linear cold work, 24-call
hot allowance, rejected-request validation allowance, owner/delegated read-batch
bounds, and indexed deep-mention bound. This work adds no daily workload or
quota model. Constant-cost Reading selection, global single-flight, a bound on
subscription/cron activity, and maximum stale age remain separate design
questions. In particular, the existing reader oracle explicitly excludes a
constant `rows_read` bound for page-selection SQL. Poll diagnostics and unheld
import writes still move the broader subscription/Reading revisions and can
expire continuations. Narrowing those dependencies is a separate contract
choice; this patch preserves their existing cursor behavior.

## Choice and costs

Three approaches were compared:

- Check full-order equality, then keep bulk replacement for any change. This
  saves unchanged rebuilds but still rewrites a whole table for a small climb.
- Send every candidate through guarded SQL upserts and delete absent identities.
  This keeps comparisons in SQLite, but still probes all candidate keys and
  needs an anti-join against the full replacement identity set.
- Read existing positions once and compute their difference in the Worker.
  This adds one D1 call and materializes N stored positions on a rebuild. It
  avoids writes and key probes for unchanged rows, including small real moves.

The third approach is implemented. It adds no table, lease or rank-key scheme.
The same epoch/input/Reading-revision guard protects deletion, upserts and the
receipt in one native transaction. Reading is a publication fence only; it does
not enter the ranking reuse key. The guard also refuses a generation already installed by a
peer. Computing a delta outside the transaction is safe under that guard: an
older input generation cannot publish after inputs advance, and a peer that
installs the same target makes the late batch ineligible.

Migration `0066_reader_held_inputs.sql` excludes unheld imported rows from the
ranking-input counter. UPDATE checks both OLD and NEW subscription membership.
The existing subscription-insert/delete dependencies still handle later
attachment and detachment. The review also found missing private Reading dependencies and a missing-state
publication race. The migration tracks private history and private item metadata
in Reading, and retires carried receipts/cursors once. It preserves the existing
public feed clauses and cursor format. Details and receiving evidence follow
in the review section below.

## Matched native D1 work

The probe compares the exact upstream cache function with the repaired one,
using the current unchanged history loader/ranker and the same local D1 data.
These intervals measure `ensureReaderOrder`, including its receipt and index
work. Source mutations occur before the interval; the generated HTTP oracle
also records those mutations, admission and completed deferred work separately.

| Items | Operation | Rows read: before → after | Rows written: before → after | Binding calls: before → after |
| ---: | --- | ---: | ---: | ---: |
| 12 | Cold | 49 → 50 | 25 → 25 | 5 → 6 |
| 12 | Same order | 74 → 47 | 37 → 1 | 5 → 6 |
| 12 | One-place climb | 74 → 53 | 37 → 3 | 5 → 6 |
| 12 | Front arrival | 77 → 76 | 39 → 15 | 5 → 6 |
| 500 | Cold | 1,513 → 1,514 | 1,001 → 1,001 | 5 → 6 |
| 500 | Same order | 2,514 → 1,511 | 1,501 → 1 | 5 → 6 |
| 500 | One-place climb | 2,514 → 1,517 | 1,501 → 3 | 5 → 6 |
| 500 | Front arrival | 2,519 → 2,514 | 1,503 → 502 | 5 → 6 |
| 500 | Remove tail | 2,516 → 1,517 | 1,502 → 2 | 5 → 6 |
| 501 | Cold | 1,518 → 1,519 | 1,003 → 1,003 | 5 → 6 |
| 501 | Same order | 2,521 → 1,514 | 1,504 → 1 | 5 → 6 |
| 501 | Revision crossing replay window | 2,521 → 1,522 | 1,504 → 4 | 5 → 6 |
| 501 | Front arrival | 2,524 → 2,521 | 1,506 → 503 | 5 → 6 |

Warm cache validation is unchanged at all three sizes: two rows read, zero
writes, one call, one materialized row. The delta comparison increases rebuild
materialization: at 500 items the same-order case returns 1,001 rows to the
Worker instead of 501. This is an explicit read/materialization tradeoff.

The replay window is 500; the stored order can exceed 500. The 501-item cases
preserve that distinction. A front arrival can still move almost every dense
position, so writes remain linear in that case.

**Later: sparse positions.** `reading_order.position` is now a sort key, not a
rank (`orderKeys` in `src/feeds/reader-order-cache.ts`): a rebuild keeps the
stored key of every entry in a longest run of the new order whose keys still
increase, and gives new keys only to the others, spread between their kept
neighbours. A renumbering lays keys out evenly from 500,000,000 up, leaving the
range below as room for arrivals on top, and happens only when a stretch has
no integers left between its neighbours. Measured at 500 items: a front
arrival writes 3 rows (the insert, its primary-key index entry, the receipt),
was 503; a one-place climb writes 2, was 3; an unchanged order still writes 1.
Over 1,000 successive front arrivals onto 500 items the mean is under 3 keys
written per arrival, one renumbering included. Reading's cursor key is
unchanged: positions stay integers within 0–999,999,999.

These are local D1 metadata measurements, not production billing or Insights
attribution. The native meter self-test observes secondary-index and trigger
writes and counts a native batch as one binding call. We have not checked
whether production Insights combines DELETE and INSERT costs. The issue's
suggested explanation for 1,000 attributed writes is not an expected value.

A separate page probe found 617 D1 rows read for a two-row warm Reading request
at 120 items, and 983 for its continuation (eight materialized rows, no writes).
Those scans remain an explicit follow-up; this change does not claim to remove
them or impose a new page-selection scan budget.

## Histories and observations

`test/reader-activity-work.oracle.test.ts` adds native owner-HTTP histories at
3–504 entries, page widths 1–2, and activity repetition 1–3 independently of
size. Both fixed-seed and random campaigns retain 25 generated runs. Six
constructed histories guarantee cold/reusable state, pagination, autosaves,
read marks, actual 304 importer polls, drained minute cron, arrivals, unheld
imports, subscription attachment/detachment, publication failure/retry,
same-order recomputation and overlapping same-input publishers. One builder
forces the 501-entry chunk boundary.

The model orders an independent array of unpinned first-version arrivals. It
tracks held membership, read marks and cursor validity from source actions,
not production cache receipts or input counters. Every page compares selected
IDs, HTML and marks, continuation presence, and the complete stored ID
sequence. This activity grammar uses distinct IDs; the review adds a separate
full-tuple model for source/subscription collisions. Work observations retain rows read, rows written, rows
materialized and physical binding calls. Rejected owner authentication is also
checked before D1 work. Native barriers pause publication without supplying
positions or expected results; every started request and deferred job settles
before fixture cleanup.

The pre-existing generated core retains revision-climb histories and its
500/501/504 boundaries. Cache-validity retains pins, source identity changes,
carried migrations and changed-generation overlapping publication. The finite
owner receiving oracle retains its 5,760-item, six-page marked walk. No existing
run budget, seed, constructed history or work check was removed or lowered.

Design grammar was used because the added history model branches on activity
and publication timing. Its parts are source arrivals, held membership, read
marks and cursor validity. Removing each loses, respectively, order, orphan
selection, visible mark state or continuation behavior. Dirty means only that
source facts or explicit cold state require preparation. The same named laws
and observation cuts remain; no model state was merged or excluded. Sparse
order keys were considered as a distinct design and left out because they
would change representation and the cost model of every arrival.

## Initial implementation receipts (before review)

Before production edits, the extended native oracle failed on upstream cache
code. `blygger-read-190-red-6b5e` reports 12 of 26 test units failing; an unheld
arrival shrinks to `{size:3,width:1,rate:1,actions:["orphan"]}` and the owner read
writes 11 rows where only its one admission write is allowed.
`blygger-read-noop-red-6b5e` places the #190 witness first: the same minimal plan
with `actions:["no-order"]` writes 11 rows against a two-write allowance
(admission plus receipt). These comparisons ran before the production edit.
The initial output directory lay outside the capture bridge's allowed temporary
root; it yielded the failing test result but not a complete usable gap receipt.
It is not a passing baseline or mutation result.

The first repaired run under the correct temporary root passed 26 checks and
killed its one sampled mutant. A subsequent full audit exposed nondeterministic
activity work counts as real timestamps crossed between identical runs. The
driver now controls Date only, advancing it per activity, so quota windows and
poll/mark timestamps are explicit inputs. No work bound or generated budget
was loosened. The interrupted audit is not GREEN evidence.

Full cache run `63a84d8dd746` (`blygger-read-full2-6b5e`) passes all 130 checks
in four oracle files on both baseline passes, reports zero nondeterministic
tests, and kills all 39 mutants with zero gaps. It covers the complete mutated
cache function, including 36 generated operators and three authored controls:

| Control | Intended rejecting comparison | Outcome |
| --- | --- | --- |
| Rewrite equal positions | `derived writes` on unchanged recomputation | Law assertion failure |
| Repeat an installed generation | `late current builder writes` after a peer wins | Law assertion failure |
| Drop removals | `positions` after subscription detachment | Law assertion failure |

The three trace calibrations separately reject excess writes on an unchanged
orphan, a write by a late same-input builder, and an omitted page identity.
No timeout or setup failure is counted as one of these kills.

The fixed generated campaign reaches cold/reusable state in all 25 histories;
it also reaches arrivals 8 times, autosaves 6, marks 6, actual 304 polls 7,
minute cron 7, no-order recomputation 6, orphans 4 and overlapping publication 4.
The corresponding random counts are 25, 7, 3, 6, 2, 3, 7, 4 and 9. The six
constructed histories add guaranteed reach for every declared state in each
campaign, including attachment, detachment, failure/retry and continuation.
These are sampled-history counts, not a measured rate on deployed nodes.

Type checks for Worker, UI and oracle code, targeted lint, and oracle migration
accounting pass. The ordinary ranking/cursor/private-surface regression pass
has 111 tests in nine files; an earlier meter/migration/imported-reading/batch
pass has 86 tests in four files. The final native meter self-test also passes,
including physical batch/exec counting and index/trigger write observations.

Neighboring contract run `84571e4a6eb0` passes 341 checks in five files on
both baseline passes, with no nondeterministic tests. Its single sampled
conditional-operation mutant is killed; this is not a full mutation audit of
those unchanged sources.

Retained-control run `767bc7ce4560` passes the same 130 reader checks twice and
kills all eight selected legacy cache controls: always rebuild, stale rank,
broad revision, hidden first/raw/exec writes, lost revision, and stale
publication. The stale-publication control's source anchor was updated for the
delta writer without weakening its replacement or removing its receiving
history. This selected-control run is partial by command, not an audit of every
control in the shared fixture directory.

The complete ordinary Worker suite passes: 186 files, 2,036 tests passed and
five skipped, in 947.44 seconds with two workers. Command:
`node node_modules/vitest/vitest.mjs run --maxWorkers 2`.
The skips are the suite's existing conditional cases, not new exclusions.
The final native-meter self-test passes separately after its exec assertion.
All selected runs have finished; no failing test, surviving cache mutant or
background verification job remains in this worktree.

## Evidence limits

This is local primary D1/workerd evidence. It does not establish remote D1
replica behavior, edge lifetime, production Insights attribution or cloud
billing. The owner-HTTP activity model covers unpinned first-version fragments;
the existing core and cache-validity models retain richer revision/pin cases.
Minute-cron work is observed after `waitUntil` drains; timer delivery itself is
not promised. No TanStack Query focus behavior, polling configuration or CI
workflow was changed or tested in this lane.

## Oracle checklist outcomes

| Requirement | Outcome |
| --- | --- |
| ORC-001 | Laws above distinguish adopted work/cursor/held-item promises from open scan, distribution and quota choices. |
| ORC-002 | The array/mark/cursor model imports no production cache, counter classifier or ranker. Rich cached-versus-fresh neighbors retain their declared shared ranker as trusted base. |
| ORC-003 | Law, grammar, model, native HTTP driver and receiving comparisons are explained beside their code. |
| ORC-004 | Reconstruction, each activity/overlap's contribution, bounds and excluded zero widths/unknown actions are recorded in the oracle and this record. Existing grammars were retained. |
| ORC-005 | Owner HTTP, real D1, actual importer 304 handling and drained scheduled jobs run; pages, complete positions and native work are observed at settlement. |
| ORC-006 | Three bound calibrations and three authored cache mutants reject the intended wrong values/work. Full-cache operator outcomes are recorded separately from failed setup runs. |
| ORC-007 | The pinned framework runs the same 25-run property with fixed seed 1702026 and a random seed; the property is in the runtime replay registry. Seed/path/unit replay is framework-owned, not a new local implementation. |
| ORC-008 | Source arrivals, held membership, marks and cursor validity each distinguish a later read. No production cache counters predict expected work or rows. |
| ORC-009 | Dirty combines source change and explicitly missing reusable state; it does not stand for a production revision value. Source/cursor terminology otherwise matches the API. |
| ORC-010 | Storage restoration preserves the primary failure, gates release and all requests settle in finally, and Date is restored after every history. |
| ORC-011 | Independent arrival-array values complement the retained cache-versus-fresh relation, richer ranker cases and native physical-work measurements. |
| ORC-012 | This versioned record identifies the source cut, commands, receipts, controls, setup failures and limits. |
| ORC-013 | An unchanged-order rebuild versus a real arrival separates receipt-only work from a legal linear rewrite; a late identical-input publisher versus changed-input publication separates the two guards. The 500/501 boundary is retained. |
| ORC-014 | Native local D1 supplies transaction, index and trigger premises. Controlled publication barriers/failures are not transferred into remote-provider or scheduling claims. |
| ORC-015 | Every declared state has constructed reach in each fixed/random campaign; generated counts are recorded above. |
| ORC-016 | New oracle registrations use oracleProperty only. The meter's provider self-test is an ordinary test in a separate file. |

No checklist item is treated as inapplicable to the new property. Remote
provider and arbitrary rich-order claims are limited, rather than credited to
a controlled history. `exec` has no native row metadata: the meter's fallback
counts its physical call and a `total_changes` write lower bound for hidden-write
controls, not its reads/index work. The measured production paths use prepared
statements and native batches, whose row metadata is available.

Re-run the complete cache mutation audit with:

```sh
npm run test:oracles:gaps -- --runtime worker \
  --files test/reader-activity-work.oracle.test.ts,test/reader-delta-boundaries.oracle.test.ts,test/reader-private-generation.oracle.test.ts,test/reader-work.oracle.test.ts,test/reader-cache-validity.oracle.test.ts,test/reading-owner-work.oracle.test.ts \
  --source src/feeds/reader-order-cache.ts \
  --mutants test/fixtures/reader-activity-mutants --contexts 2 --test-timeout 120000
```

The runner chooses a fresh directory under the host's temporary root when
`--out` is omitted. Tests used Node 26.12.1 at `/opt/homebrew/bin/node`;
`/usr/local/bin/node` is 22.13.1, below this repository's declared engine floor.

## Initial implementation source cut (before review)

These SHA-256 digests identify the reviewed source and test bytes on base
`956dee3`; this record does not imply a release, deployment or new commit.

```text
69966b7ded3f465f90077a197d237e85e77472a08abc9931a4f95670ebd43933  src/feeds/reader-order-cache.ts
02df3e9230495f93d45ebe59f3f889880e3065cfbf0ad77dbd58224f273b0ffe  migrations/0066_reader_held_inputs.sql
291734576b420ebbc49017346b0b9ffdd307f7c32d8ae8835a848f2fd16050b1  test/reader-activity-work.oracle.test.ts
d2bb9e39f538dc28fc46c8724f40d588b1a18acf3733b0630158b41a0abc485e  test-oracles/d1-work.ts
5ec5b390f24a094bb2331bd48d3f0341f368428362d4dcea599bb6dee3559b01  test/d1-work.test.ts
a4dd749c4e26726b7c8015390e4070409745578b732465e3fd882d5b36a73f8a  test/oracle-property-registry.ts
ec3a911590fb6995a48f68151435e1bac73a4ed9f51c683db028f09ef03e262b  test/fixtures/reader-activity-mutants/cache.json
ffdf47e7292bfb4773679471eb84ba2bada5790c6e898bb1450897b7e5503028  test/fixtures/reader-work-mutants/reader.json
```


## Review and repairs (2026-11-27)

This review reuses the adopted cache identity, bounded-work, relevant-change
cursor and atomic source-write laws. It does not add an API contract or change
the ranker. The independent reviewer reproduced a deletion-only blind spot with
a native mutant; the author also tested publication and private-generation
hypotheses before repairing production.

| Finding | Cause and repair | Evidence boundary |
| --- | --- | --- |
| Missing ranking-state publication | Own/private ranking triggers can update zero rows while the state row is absent. A stale builder could then stamp fallback input zero as current. Capture Reading in the existing state read and compare it in each atomic publication guard. Keep it out of the reuse key. | Solo and peer schedules, present/absent state, arrivals, unpublish and private republish; old completed response and current receipt both compared. |
| Private-history cursor freshness | Private versions affected rank inputs without moving Reading; private item metadata had the same gap. Track private source changes in Reading, preserving the feed clauses. | Native insert/delete and every version column; private/draft moves, no-op/unheld controls, item-kind change and source transaction failure. |
| Carried proofs | Future guards cannot revoke stale receipts or cursors minted under old dependencies. Migration 0066 clears the receipt and advances Reading once. | Actual parsed migration, restored predecessor dependencies, independently omitted receipt and cursor resets. |
| Membership UPDATE enforcement | The earlier activity grammar did not change a stored import while unheld or move it across held membership. Production already checked OLD and NEW correctly. | Generated moves in both directions and native OLD-only, NEW-only and unconditional trigger controls. |
| Composite identity enforcement | IDs alone cannot distinguish the same ID in two subscriptions or an own item. | Full source/subscription/id positions, page bodies and marks; independent arrival-array model and a consistent ID-only mutant. |
| Deletion-only enforcement | Earlier detachment histories moved survivors too; a dropped tail deletion could pass. | Tail deletion, deletion to empty and empty cold source; wrong deletion-only implementation rejected. |

The deletion-only challenge run `de97be8d1cfd` had two passing 130-check
baselines and one **not-judged gap**, with no rejecting law. It is not recorded
as a kill. The new tuple model supplies the missing observation/history.

Before review production edits, `e889c659f43a` rejected missing-state private
arrival at the cache comparison. `da75cbed832c` rejected its solo completed
page, before a peer could repair it. `f7e56e63dd5b` added private republish on
unchanged production. `d2c7ec99d80f` independently rejected the four-neighbor
private-version INSERT at the continuation checkpoint: it returned success
instead of cursor-expired (17 of 26 checks failed). Blocked mutants in these
RED runs are not kills. Fixture-column and exhausted-continuation setup errors
were corrected before those receipts and are not product findings.

The initial private-generation candidate also overclaimed zero feed revisions
for private item-kind changes. The existing contract permits conservative kind
invalidation for all statuses. That unsupported expectation was corrected;
production's feed clauses were preserved. Private-version edits still have no
public-feed dependency. No adopted cache or cursor check was weakened.

The design grammar retained each distinction for a witness: full tuple identity,
held membership, old/new source extent, state-row existence, a solo publisher,
private history and a carried upgrade. Separate small array and mutation/conflict
models avoid copying the ranker. Extending a single activity state machine was
considered; it would mix API activity, rank history and upgrade setup. Existing
budgets, seeds and constructed histories remain. New fixed regressions preserve
the minimal missing-state page, private-republish cursor and deletion-only cases.

## Operation coverage

**All operations are not covered.** The current OpenAPI has 99 operations: 48
GET reads and 51 other operations. Test counts and mutation kills are not a
per-operation coverage map.

| Entry point | What this evidence establishes | Limit |
| --- | --- | --- |
| `listReading` / `readingData` | Cache work, page/cursor behavior and full held identities in the stated grammars; owner HTTP and native D1 receiving paths. | No constant scan bound, global coalescing or full ranker proof. |
| `updateItem`, `markRead` | Real owner HTTP stimuli, their effects on later Reading and measured source work. | No complete per-operation work budget or semantic audit. |
| `pollSubscription`, minute `worker.scheduled` | Actual 304 importer and drained cron paths as activity between Reading requests. | No budget for every poll/cron outcome, deployment timer delivery or other schedules. |
| Private source mutations and migration 0066 | Native trigger, cursor, publication and carried-proof obligations. | Direct SQL is not full REST/MCP private authoring coverage. |
| Batch, validators, indexed cursor, private scope and polling neighbors | Selected existing contract campaigns still pass after the repair. | Not a full mutation audit of every unchanged module or every operation. |

A complete API claim would need an operation × law × history × path ×
observation inventory and receiving/work evidence for its missing combinations.
That broader inventory was not part of #190's selected reader-cache work.

## Hopper dependency follow-through

The first neighbor run after the private Reading repair caught an introduced
regression: a restricted hopper continuation expired after private p2 even
though its returned membership could not change. The existing operation also
expired after unreturned import history/links changed. Before changing its
dependency list, the generated source-array driver reproduced the family
(`1b2fde042fa3`, five of forty checks fail; smallest history has two collected
rows and one links-only edit).

Membership cursors now depend on hoppers and subscriptions. The independent
reviewer then identified a dependency Reading had been carrying: deleting a
hidden own item leaves its membership row behind, making that dangling row
visible to a restricted reader. A narrowing-only repair failed the added native
history (`4784ab3d17f5`, hidden-member discard at the membership checkpoint).
Migration 0066 now includes hidden own INSERT/DELETE and OLD/NEW identity moves
in the hopper revision. Each trigger still performs one change_state UPDATE;
prior items, Reading and feed effects stay intact. No permission, visibility or
resource rule changed. The old three-domain cursor fails the new source identity
check (400, before comparing generation vectors); no extra hopper reset is needed.

The extended source-array grammar retains all original histories and budgets.
A constructed paged history interleaves private republish, import history,
Background metadata, links and no-op changes with body changes, deletion,
reinsertion and membership changes. It checks actual native HTTP continuations,
missing-hopper status, wrong-hopper/access cursor rejection and the declared
resource schema. The schema is a trusted contract shape, not an order model.
The private-scope receiver adds hidden insertion/discard and rename-in/away,
with actual predecessor trigger controls for all four cases. These are existing
cursor/dependency laws with stronger enforcement, not new token policy.

The final independent source review found no production blocker. It supplied
three initial enforcement findings and caught the hidden-existence dependency
before an isolated narrowing shipped. Its hypotheses stayed separate from run
evidence; this was high-signal review work that merits reuse for oracle reviews.


## Final review evidence and remaining gaps

All confirmed product findings and enforcement defects above are repaired.
The membership mutation **gate remains open on two reviewed allowed
alternatives**. This is not a zero-gap verdict for that operation.

| Run | Result | Scope |
| --- | --- | --- |
| `94efd185fae8` (`blygger-reader-review-complete`) | 252 checks twice, 50/50 mutants killed, zero gaps or nondeterministic tests. | Complete cache function: 36 generated operators, six new controls and eight retained controls. This preceded the hopper-only follow-through; the cache source bytes are unchanged. |
| `f59a5020fbc3` (`blygger-hopper-review-function`) | 126 checks twice; 39/43 killed, four gaps. | Every generated site in the membership operation and its nested projection, plus two authored controls. Two gaps exposed the driver/hostile-input omissions; neither was a kill. |
| `23c19ab507bb` (`blygger-hopper-review-final`) | 126 checks twice; 41/43 killed, two open gaps; zero nondeterminism. | Same complete operation sites after raw-HTTP/error-shape observations and active-markup histories. Both authored dependency controls and the two repaired projection gaps now fail laws. |
| `ad0ba9d97f81` (`blygger-reader-review-final-neighbors`) | All 641 checks in 12 files pass twice; one sampled cache operator killed; zero nondeterminism. | Final production/migration/driver cut: all selected Reading, hopper, private-scope, polling, batch, validator and indexed-cursor laws. This is a baseline/neighbor check, not a new full audit of unchanged sources. |

Run directories lie beneath the host temporary root, with full results,
replays, test output and per-state reach in each `test-output.log`. The actual
root used here was `/private/var/folders/m3/r413t_qj4kxg1mdnmk1zb8q80000gn/T/`.
IDs can repeat for identical selected inputs; directory names and the source
cut distinguish historical runs. Stopped superseded audits are not credited.

The full ordinary Worker run after the hopper repair passed 185 files and
2,035 tests, with five existing skips. Its one failure was the pre-0065 backfill
fixture trying to drop a column still referenced by 0066's later triggers.
That fixture now restores the actual predecessor INSERT/DELETE triggers before
rewinding the column. All original rows and assertions remain. The focused
rerun passes both the backfill and remote-migration-shape files (67 tests).
Thus all 2,036 ordinary assertions have been checked successfully across the
full and focused runs; there is no later single green full-suite receipt.
Worker, UI and oracle type checks, targeted lint, registry accounting and
`git diff --check` pass.

The matched native-work probe was rerun after the Reading publication fence.
All 36 measurements exactly match the initial table, including returned rows,
reads, writes and binding calls. It is a scratch measurement whose report was
emitted through an intentional assertion failure, not a failing committed
regression. The temporary test config was removed. One superseded scratch config
included ordinary tests through array merging and was stopped; it is not a
verification receipt.

| Open key | Histories and observation | Adopted freedom and result |
| --- | --- | --- |
| `read-api.ts:M228` | Missing hopper HTTP checks 404, code `not-found`, and a nonempty human message. Removing `error: 'not found'` yields the common `request failed` message. | `docs/api-cleanup-plan.md` (stable errors, line 173) requires a stable code and human message, not exact words. Both satisfy that promise. Kept open as an allowed alternative, not counted as a kill. |
| `read-api.ts:M232` | Paged source histories check continuation, missing resource, wrong hopper/access, returned shape and values. Removing the internal name changes the opaque source fingerprint while filters/order/domains still distinguish every current collection. | The API promises collection/filter/access separation, not particular fingerprint bytes or the internal spelling. Kept open as an allowed alternative, not counted as a kill. |

These gaps need allowed-set recognition in the framework or a developer decision
on whether the open gate blocks review. No exact-text/hash law is introduced,
no production behavior is changed to force a kill, and no gap is closed by
calling it out of scope. The cache audit itself remains zero-gap. This report
does not claim that the membership gate passes.

## Review ledger audit

The task-local raw ledger is append-only scratch and is not committed. The
lossless dispositions are summarized here; initial hypotheses, setup errors and
the private-arrival refinement remain in that ledger.

| ID | Disposition | Outcome and lasting value |
| --- | --- | --- |
| R1 | fixed-now | Missing-state publication fence; solo/present/missing source schedules and original-fence mutant. |
| R2 | fixed-now | OLD/NEW held-import UPDATE enforcement; native directional and unconditional controls. |
| R3 | fixed-now | Composite identity projection; two subscriptions plus own collisions, bodies/marks and consistent key-collapse control. |
| R4 | fixed-now | Tail-only and empty-result deltas; wrong deletion-only rule now rejected. |
| R5 | accepted-design | Selected-reader task scope; no complete 99-operation claim. |
| R6 | fixed-now | Private history/item Reading dependencies. The original private-INSERT hypothesis was refuted; existing private history was receiving-confirmed and repaired. |
| R7 | fixed-now | Unheld-update reach requires a matched native source row. |
| R8 | fixed-now | Actual migration retires carried receipt and cursor independently. |
| R9 | refuted | Unsourced expectation that private item-kind never advances feed; existing feed behavior preserved. |
| R10 | fixed-now | Private version fields, membership moves and no-op/unheld update witnesses and native controls. |
| R11 | fixed-now | Migration comment distinguishes Reading dependencies from prior feed invalidation. |
| R12 | fixed-now | Membership cursor follows returned dependencies; unrelated metadata/private p2 no longer expires it. |
| R13 | fixed-now | Hidden own existence/identity affects restricted memberships; native old-trigger controls reject the incomplete narrowing. |
| R14 | accepted-design | M228 human-wording freedom; framework gap remains open. |
| R15 | accepted-design | M232 opaque-identity freedom; framework gap remains open. |
| R16 | fixed-now | Raw HTTP records malformed successful responses; M260 now fails a law instead of escaping through SDK validation. |
| R17 | fixed-now | Active markup among generated body edits; M261 now fails the safe returned-value comparison. |
| R18 | fixed-now | Correct historical schema rewind, retaining all backfill assertions; focused native regression passes. |
| R19 | duplicate R3 | Independent composite-ID finding retained with its two-subscription/own and body/mark details. |

Totals: **19 = 14 fixed-now + 3 accepted-design + 1 refuted + 1 duplicate**.
No confirmed product defect or agreed deferral remains. The two allowed
alternatives remain open mutation-gate items and are not hidden in those totals.

## Checklist on the final review cut

| Requirement | Review outcome |
| --- | --- |
| ORC-001 | Existing identity/work/cursor/atomic laws retained with authority and bounded operation/path claims; wording and opaque-byte freedoms preserved. |
| ORC-002 | Tuple arrival-array and mutation→conflict rules are independent; the richer cache relation explicitly trusts the uncached ranker. Resource schemas supply contract shape only. |
| ORC-003 | Each property explains its law, grammar, source seam, model and receiving checkpoint beside the code. |
| ORC-004 | Missing row, solo publication, composite IDs, tail/empty, every private version field, membership direction and hidden existence have constructed witnesses; old grammar budgets remain. |
| ORC-005 | Actual owner HTTP, restricted API factory, native D1, parsed migrations and direct source effects are recorded. Raw malformed results reach checks rather than SDK assertions. |
| ORC-006 | Native OLD/NEW/all guards, predecessor dependencies, reset omissions, atomic guards and authored key/fence/deletion/dependency mutants reject wrong designs. Crashed/setup outcomes are distinguished from law failures. |
| ORC-007 | Generated campaigns retain fixed 1702026 and random runs with the same 25-run budgets, registered direct replay and fixed minimal regressions. |
| ORC-008 | Tuple coordinates, held membership, prior cardinality, missing state, solo timing and carried proofs each distinguish a legal continuation. No cache counter predicts model output. |
| ORC-009 | Source tuples, membership, private history and receipts remain distinct; abstract source arrays are mapped to the named native/HTTP operations. |
| ORC-010 | Gates settle in finally, storage restores, source aborts preserve rows, and new predecessor controls let setup exceptions fail calibration instead of accepting them as semantic rejection. |
| ORC-011 | Independent arrival-array and cursor rules supplement the cache-versus-fresh relation. No ranker-formula or exact opaque-hash proof is claimed. |
| ORC-012 | Initial and final cuts, RED/GREEN, negative controls, corrected setup, all ledger items and the two open gaps are versioned here. |
| ORC-013 | Tail deletion versus movement, OLD versus NEW membership, solo versus peer repair, relevant versus no-op/private-unreturned changes, and both hidden existence/identity directions are distinguishing neighbors. |
| ORC-014 | Native local D1 receives transaction/trigger premises. Controlled access factories and barriers make no new OAuth, remote replica, deployment or timer guarantees. |
| ORC-015 | Required generated states have constructed reach in both campaigns; final reach counts follow. The three-event atomic property is a finite enumeration, not a generated reach claim. |
| ORC-016 | Oracle files register only oracleProperty laws; native meter and schema-rewind provider checks remain ordinary tests. |

For the finite atomic property, ORC-004/007/015's generated-campaign triggers do
not apply: all three source events are enumerated. The combined generated work
meets the remaining applicable requirements; no limit is used to close a gap.

Campaign reach counts include generated and constructed histories (first baseline
pass, counted once per history, not rates on deployed nodes):

| Property / state | Fixed | Random |
| --- | ---: | ---: |
| `hopper-membership-cursor-dependencies` / `changed-body` | 8 | 8 |
| `hopper-membership-cursor-dependencies` / `dangling` | 11 | 10 |
| `hopper-membership-cursor-dependencies` / `member` | 26 | 26 |
| `hopper-membership-cursor-dependencies` / `occupied-unrelated` | 13 | 12 |
| `hopper-membership-cursor-dependencies` / `private-metadata` | 25 | 24 |
| `hopper-membership-cursor-dependencies` / `uncollected` | 21 | 20 |
| `reader-cache-publication` / `arrival-input` | 8 | 7 |
| `reader-cache-publication` / `cold-stale-last` | 12 | 14 |
| `reader-cache-publication` / `continuation` | 17 | 13 |
| `reader-cache-publication` / `first-page` | 29 | 33 |
| `reader-cache-publication` / `missing-counter-state` | 28 | 23 |
| `reader-cache-publication` / `old-first` | 6 | 8 |
| `reader-cache-publication` / `own-unpublish-input` | 7 | 10 |
| `reader-cache-publication` / `pin-input` | 14 | 9 |
| `reader-cache-publication` / `private-arrival-input` | 10 | 12 |
| `reader-cache-publication` / `private-republish-input` | 7 | 8 |
| `reader-cache-publication` / `serial` | 7 | 4 |
| `reader-cache-publication` / `solo` | 11 | 9 |
| `reader-cache-publication` / `warm-stale-last` | 10 | 11 |
| `reader-delta-boundaries` / `cold` | 29 | 29 |
| `reader-delta-boundaries` / `collision` | 15 | 17 |
| `reader-delta-boundaries` / `empty` | 9 | 10 |
| `reader-delta-boundaries` / `moved-in` | 9 | 8 |
| `reader-delta-boundaries` / `moved-out` | 5 | 5 |
| `reader-delta-boundaries` / `reusable` | 29 | 29 |
| `reader-delta-boundaries` / `tail-only` | 10 | 14 |
| `reader-delta-boundaries` / `unheld-update` | 5 | 7 |
| `reader-private-generation` / `current` | 29 | 27 |
| `reader-private-generation` / `delete` | 4 | 3 |
| `reader-private-generation` / `html` | 3 | 4 |
| `reader-private-generation` / `insert` | 6 | 4 |
| `reader-private-generation` / `item-kind` | 2 | 4 |
| `reader-private-generation` / `md` | 1 | 3 |
| `reader-private-generation` / `move-in` | 4 | 1 |
| `reader-private-generation` / `move-out` | 3 | 2 |
| `reader-private-generation` / `noop` | 3 | 3 |
| `reader-private-generation` / `note` | 4 | 3 |
| `reader-private-generation` / `time` | 3 | 3 |
| `reader-private-generation` / `unheld-update` | 2 | 4 |
| `reader-private-generation` / `upgrade` | 9 | 11 |
| `reader-private-generation` / `version` | 3 | 4 |


## Final source cut

Base and merge-base remain `upstream/main`,
`956dee30d21992f54f5381ae7897e87e313aa1b7`. These SHA-256 digests identify the
reviewed worktree bytes. No commit, release, deployment or CI edit is implied.

```text
e13bdea6f46d400559465fec35f585b49991b8cfbcbde2b574f31f6ae903d716  src/feeds/reader-order-cache.ts
35b901582cd86a472fc3c76054d29d13b7352285cfcf610ac074c01bbc29e178  src/read-api.ts
e693b22ce139d6c2dec11e07a8e6993bae3d12d293449bb6a66a8a5f13c3dc1a  migrations/0066_reader_held_inputs.sql
d2bb9e39f538dc28fc46c8724f40d588b1a18acf3733b0630158b41a0abc485e  test-oracles/d1-work.ts
5ec5b390f24a094bb2331bd48d3f0341f368428362d4dcea599bb6dee3559b01  test/d1-work.test.ts
291734576b420ebbc49017346b0b9ffdd307f7c32d8ae8835a848f2fd16050b1  test/reader-activity-work.oracle.test.ts
ca2d5af377ab4c2b3914ddee4a59473a325117eee34610bbe895e007a4a0fd9d  test/reader-delta-boundaries.oracle.test.ts
159681e0f0e0daa4c4c57c7ea5c429736317c540a98cf04265cd6f487afa6c3d  test/reader-private-generation.oracle.test.ts
bfb5b6ce33a4c4f0cae2e80cbaf8c318ff9e0ede8cb7448f9d713149f5f817f7  test/reader-cache-validity.oracle.test.ts
dd92e3c9a7ce0291eb28656f4d3cb1a10281a150da5bef867224e2f607713034  test/hopper-dependencies.oracle.test.ts
0bb43d46ae7e0853998fddb37314aca1d6a06944883a13fca9ebdf182c4d5e74  test/private-scope.oracle.test.ts
4b4b3ec20c180bd00ddd8a7ef0a201e7098e04f311ae87484bfc0b37106080b3  test/private-taint-upgrade.test.ts
14694f3d1629586ab1e83bfdabefb8a3fcb1a7ff7f3cb0a25dbaff11c3d076eb  test/oracle-property-registry.ts
53af2115714a7ed8b427590e517ef7e4a3e0e62992dc07a1b7bfaae3b40efcd5  test/fixtures/reader-activity-mutants/cache.json
c1ff02aa229e92da7d38ec28a772767e96c46eb5d834c02bbaf5f1e283a091f5  test/fixtures/reader-activity-mutants/hopper.json
caa08e0265b8cca26bc88cd63d302c89dd5c14530a70b18e43c5efe92b60060d  test/fixtures/reader-work-mutants/reader.json
```

## Five indirectly affected operations — 2026-11-30

The review scope includes `listInteractions`, `listThumbs`, `search`,
`listImportedReading` and `listHoppers`. Each now has its own registered property
in `test/affected-operation-cursors.oracle.test.ts`. These are native owner HTTP
receiving witnesses for the cursor declarations. They cover the effects of this
change on those collections; they do not claim all behavior of the 99-operation
API.

The adopted authority is `docs/api.md`, generation-bound cursors and exact
representation validators: unrelated changes preserve continuation, relevant
changes expire it, and fresh responses describe the current resource. The model
uses ordinary source arrays, fixture text, source existence/holding, thumbs,
interaction kinds, catalog names and imported hopper IDs. It reads no production
counter, trigger, mapper, comparator or cursor encoding. Numeric fixture order
predicts the documented timestamp/key order independently. Each step acquires a
prefix, performs one native source effect, reads the old continuation **before**
a fresh read, then checks full conditional and fresh responses.

### Findings and repairs

| Finding | Smallest receiving witness on unchanged production | Disposition |
| --- | --- | --- |
| F1 `listInteractions` consumes private Reading revisions | 3 records, width1, insert private version → unchanged labels but409 | Confirmed; use held-import revisions beside interaction/subscription revisions. |
| F2 `listThumbs` consumes private Reading revisions | Same history → unchanged thumbs/labels but409 | Confirmed; use qualified label revisions beside signal/subscription revisions. |
| F3 imported `search` consumes private/own revisions | Same history → unchanged imported matches but409 | Confirmed; choose revisions from the query's included sources. |
| F4 `listImportedReading` consumes private Reading and hopper catalog/visibility revisions | Same history → unchanged imported entries but409 | Confirmed; separate held imports and imported memberships. |
| F5 `listHoppers` consumes membership/visibility revisions | 3 catalog rows, width1, change own membership → unchanged catalog but409 | Confirmed; use catalog revisions. |
| F6 Imported Reading consumes global signals for unheld imports | count3/width1, hold-away then thumb edit → unchanged imported collection but409 | Confirmed before repair; use held-imported-signals revisions. |
| F7 `listThumbs` consumes unreferenced imported labels | count3/width1, delete thumb then its import → unchanged thumbs but409 | Confirmed in the generated campaign; use label revisions qualified by current signal targets. |
| R1 held private import metadata was not forced | Original constructor edited it only while unheld | Oracle repair: force it before leaving and after return, retain unheld step. |
| R2 a minimal wide page could exhaust before import return | count3/width2 leaves2 rows while unheld | Oracle repair: retain that grammar and constructor; add width1 receiving histories with cursor-present reach in both directions. |
| R3 default/all search with `sub` is also imported-only | count3/width1, hidden own deletion, `subscriptionSearch:true` → unchanged matches but409 | Confirmed before repair; use the same `ownSource`/`importedSource` choices for SQL and revisions. Generate both query forms. |
| R5 private metadata reach counted an attempted UPDATE on a missing row | `[import-toggle, import-private]` matches zero rows but could report private metadata reach | Self-review repair: report that state only when native `meta.changes` is positive; no production/model/check/grammar/budget change. |
| R4 source INSERT/DELETE occurred only in setup | A missing INSERT/DELETE increment could hide behind an UPDATE control | Oracle repair: generate removal/rearrival with dangling memberships, catalog removal/rearrival, and separate native controls for each trigger event. SQL was correct by inspection. |

Migration0067 adds `imports`, `hopper_catalog`, `imported_memberships`,
`imported_signals` and `thumb_labels`.
It merges their increments into the existing source triggers, preserving the
prior Reading, hopper and Feed effects and their no-op/atomicity guards. Held
import UPDATEs consider both OLD and NEW subscriptions. Imported membership
UPDATEs consider both OLD and NEW identities; own memberships and `added_at`
alone do not change returned imported hopper IDs. Signal changes qualify through
a held imported row too; signal timestamps alone are absent from Imported Reading.
Thumb labels qualify through the same normalized source origin and remote ID as
`withLabels`, with whole-blyg label sources and existing signal targets. Both
OLD and NEW imported identities participate. Subscription revisions still
cover holding/reholding imported rows. Background/history/link metadata excluded
from these responses does not move their import revision. Read marks keep0057's
rule: they can change Imported Reading and its ETag without expiring its cursor.

The new revisions accompany existing revisions, so the global conditional-read
snapshot gains no new invalidation event or query roundtrip. Poll/load/cron reads
still fetch the same single change-state row. Each affected source trigger still
writes that row once. Additional indexed existence checks occur on source writes;
this is local D1 evidence, not measured production billing or D1 Insights. New
source declarations change opaque cursor identities: clients must reacquire a
pre-upgrade sequence; cursors are not durable bookmarks. No public schema or SDK
change is needed.

### Before-and-after evidence

The distinct RED receipts for F1–F5 used unchanged production, with upstream/main
`956dee30d21992f54f5381ae7897e87e313aa1b7` as base. Fingerprint
`6a6a1916cc18`, separate per-property replay directories
`blygger-affected-red2-{interactions,thumbs,search,imported-reading,hopper-catalog}`:
F1–F4 fail at `continuation` on `private-insert`; F5 fails there on
`own-membership`. The expanded unchanged-production run `30285089477d`
(`blygger-affected-red4`) has45 failed and45 passed checks. R3's distinct RED is
`e3e07924c37e` (`blygger-sub-search-red2`), with the subscription-filter witness
above, before the query-source repair. F6's RED is `ff691dfd2939`
(`blygger-imported-signal-red`): `[import-move, thumb-edit]` fails at the
continuation checkpoint before adding the held-signal revision. The blocked
sampled M62 in that RED was blocked, not killed. It is explicitly retried in
the final campaign after adding checked raw-response contract validation. F7's
RED `129a5f5645e0` (`blygger-affected-final3`) has172 passed checks and one
failed generated continuation, minimized to `[signal-toggle, import-toggle]`,
before introducing `thumb_labels`. Its14 blocked controls are retained for
the final campaign; they were never counted as kills.

Setup failures are not product evidence: the first probe copied a write bound
that these five laws had not adopted; it was removed before the valid REDs. A
property-only replay without its PATH was refused. A duplicate RED run and two
preliminary GREEN runs were stopped. The first subscription-search arbitrary
used a `chain` that could not shrink its fixed inputs; it failed setup, then was
replaced by a record with explicit booleans. None is counted as a mutant kill.

The grammar retains25 histories with fixed seed1902026 and the same unseeded
budget, counts3–8, widths1–2 and up to14 generated effects. Eight constructed
histories force all20 declared states: private versions, hidden deletion and
insertion, hidden identity both ways, own membership, imports held and unheld,
private import metadata, real cursors in both ownership directions, imported and
catalog and signal removal/rearrival, unheld signal overlap, unreferenced imports, relevant and unrelated effects. Missing continuation
on an exhausted first page is observed as exhaustion; that legal history is not
filtered out. The two added width1 constructions supplement the original width
range. Search varies explicit imported source and default/all with subscription.

Native negative controls independently remove each new clock's INSERT, UPDATE
and DELETE increment after fixture setup. Imported Reading runs both import and
membership and held-signal clocks, so the five properties have21 native controls
in total.
Every control uses the same model/check. A missing SQL replacement throws a
setup error rather than pretending that a law rejected the control. Fifteen
versioned source mutants restore the original broad dependencies or remove
positive dependencies, including the subscription-search, unheld-signal and unreferenced-label neighbors.

### Checklist evidence for this addition

| Requirement | Evidence |
| --- | --- |
| ORC-001 | Adopted cursor/validator authority above; finite native fixture and projected-field limits in each law. |
| ORC-002 | Independent source arrays; no production semantic imports in the model. |
| ORC-003 | Law, grammar, model, raw HTTP driver and checkpoint check remain distinct in the oracle. |
| ORC-004 | Counts, widths, effects and both imported search forms vary; all known witnesses reconstruct; unknown effects and zero widths are not legal inputs. No prior history, seed or budget was removed. |
| ORC-005 | Real owner HTTP + D1; old continuation precedes conditional/fresh requests on every effect. |
| ORC-006 | Wrong trace answers, per-event native SQL controls and original-defect source mutants; final receipts below classify their outcomes. |
| ORC-007 | Fixed1902026 and unseeded25-run campaigns share the exact driver/check; failure logs print replay paths. |
| ORC-008 | Source existence differs from holding: delete/rearrival and move-away/body-edit/return distinguish them. Signal existence differs from a cleared or unchanged thumb. Membership, kind, thumb and catalog state each has a returned-view continuation. |
| ORC-009 | Holding means a stored import's subscription exists; disappearance means its row is absent. These are separate source premises, not Reading ranking states. |
| ORC-010 | `withOracleStorage` restores disposable D1/R2 and triggers; fake Date is released in finally; setup errors remain separate from law failures. |
| ORC-011 | Numeric fixture ordinals independently predict timestamp/key ordering; literal safe-text projections avoid production HTML/excerpt machinery. No rendering-generalization claim. |
| ORC-012 | This versioned ledger, source cut and final receipts record the review; F1–F7 and R3 are product defects; R1/R2/R4/R5 are enforcement repairs. |
| ORC-013 | Unrelated private/own-member effects sit beside body, thumb, interaction, catalog and imported-membership effects; edits below the selected prefix still expire the collection. |
| ORC-014 | Native D1 supplies all source premises and receiving HTTP responses, including trigger controls. No cloud-consistency or remote-billing claim. |
| ORC-015 | Twenty declared states each have constructed histories and recorded receiving reach. |
| ORC-016 | Five literal `oracleProperty` registrations; fixed regressions use the same model/driver/check, no ordinary example tests. |

All sixteen requirements apply to this addition. The targeted mutation receipts
do not claim a full operator campaign over every function in `read-api.ts`.
The earlier full cache campaign and the two unresolved hopper mutant framework
reports above remain separate evidence; this addition does not close or erase
them.

### Final receiving receipts

All five complete properties passed twice on the final source. Each operation
kept its25 fixed-seed/unseeded histories, all eight constructors, fixed regressions
and native controls. The temporary `.affected-campaign.config.ts` selected one
registered property per campaign, never a subset of its histories. Its selector
was `testNamePattern: process.env.BLYG_AFFECTED_CASE` over the unchanged Worker
config. The union is188 checks. Other properties skipped within a shard run in
their own shard; no test source skip or input filter was added. The normal
unfiltered188-check campaign also passed twice before the R5 reach-only repair.
Its unfinished mutation sweep is not counted as a completed report.

| Operation | Final fingerprint | Checks, twice | Mutants rejected |
| --- | --- | --- | --- |
| interactions | `8eba76b80bbf` | 36 | 2 |
| thumbs | `f3348c9dd13a` | 36 | 3 |
| search | `92fbb2db7444` | 38 | 3 |
| imported-reading | `c1da991ff2d7` | 42 | 6 |
| hopper-catalog | `7ad5f1d179b7` | 36 | 2 |

All16 source mutants are law rejections through registered reproducible routes:
15 authored controls and required-field mutant `imported-reading.ts:M62`. The
reports contain no production crash, timeout, setup failure, survival or open gap.
These are targeted controls, not a full operator sweep of both production files.
The previously blocked M62 now fails the checked raw response contract, with
no SDK validation exception replacing the observation. All21 per-event native
SQL calibrations also pass: each removed increment is rejected by the same law.

| Control | First registered rejecting route |
| --- | --- |
| `authored:interactions-restores-reading` | affected-cursor-interactions > fixed seed 1902026: private and hidden boundaries |
| `authored:interactions-loses-imports` | affected-cursor-interactions > fixed seed 1902026: returned source boundaries |
| `authored:thumbs-restores-reading` | affected-cursor-thumbs > fixed seed 1902026: private and hidden boundaries |
| `authored:thumbs-loses-imports` | affected-cursor-thumbs > fixed seed 1902026: returned source boundaries |
| `authored:thumbs-restores-unreferenced-imports` | affected-cursor-thumbs > fixed seed 1902026: unreferenced imported label |
| `authored:search-restores-reading` | affected-cursor-search > fixed seed 1902026: private and hidden boundaries |
| `authored:search-loses-imports` | affected-cursor-search > fixed seed 1902026: returned source boundaries |
| `authored:search-sub-retains-items` | affected-cursor-search > fixed seed 1902026: private and hidden boundaries |
| `imported-reading.ts:M62` | affected-cursor-imported-reading > fixed seed 1902026: private and hidden boundaries |
| `authored:imported-reading-restores-broad-domains` | affected-cursor-imported-reading > fixed seed 1902026: private and hidden boundaries |
| `authored:imported-reading-loses-imports` | affected-cursor-imported-reading > fixed seed 1902026: returned source boundaries |
| `authored:imported-reading-loses-memberships` | affected-cursor-imported-reading > fixed seed 1902026: returned source boundaries |
| `authored:imported-reading-restores-global-signals` | affected-cursor-imported-reading > fixed seed 1902026: unheld import signal overlap |
| `authored:imported-reading-loses-signals` | affected-cursor-imported-reading > fixed seed 1902026: returned source boundaries |
| `authored:catalog-restores-memberships` | affected-cursor-hopper-catalog > fixed seed 1902026: private and hidden boundaries |
| `authored:catalog-loses-catalog` | affected-cursor-hopper-catalog > fixed seed 1902026: returned source boundaries |

Additional final checks:

- `ef084411ce88`, `blygger-affected-neighbors-final4`:663 checks across12 reader, visibility, hopper, cursor, polling and batch oracle files pass twice; zero nondeterminism; sampled cache mutant killed, zero gaps.
- `325140ff3aee`, `blygger-affected-counter-final4`:274 provider checks pass twice across18 domains; `changes.ts:M1` killed, zero gaps.
- Full ordinary Worker suite:186 files pass,2037 tests pass,5 skips; final schema includes0066 and0067.
- Studio polling-cache integration:15 tests pass.
- Worker, UI and oracle type checks, oracle lint, migration registry and `git diff --check` pass.

Independent source review found R1–R4, then verified the repaired finite grammar,
the held-signal qualifier and the thumb-label origin/identity qualifier. R5 is
the author’s self-review. No remaining actionable source finding was reported.
The older two hopper framework reports remain open as recorded above. No
deployment, live cloud billing, arbitrary search text, remote replicas or all99
operation coverage is claimed.

Final source cut below supersedes only the current source hashes; older RED and
mutation receipts above remain historical evidence. Base: upstream/main
`956dee30d21992f54f5381ae7897e87e313aa1b7`. The work remains uncommitted.

```text
e3c34a35b3b6e1d58bc13943284836cd94c7d639c43d5621ea262216c127097c  src/change-state.ts
e13bdea6f46d400559465fec35f585b49991b8cfbcbde2b574f31f6ae903d716  src/feeds/reader-order-cache.ts
0f61eb38e39657d42d9c68d751ae58fd6a94dac66bb26532dbf8cf814624058d  src/read-api.ts
3867faa206c5508141fdb8b58df8a921c01947e6540820f2289bd69534d60799  src/imported-reading.ts
e693b22ce139d6c2dec11e07a8e6993bae3d12d293449bb6a66a8a5f13c3dc1a  migrations/0066_reader_held_inputs.sql
28e7f690a048b74420949c208bfb12290912899569b43a7fb9191678171e53fe  migrations/0067_collection_revisions.sql
949356a27d7bcb59945b2228a60d2cf10a92bc163637a141897c4db34d3d692f  scripts/reset-change-epoch.sql
cb64524501a26460b75f2c82318627a0a11f44a9e7c600bff729d06a7c663430  test/affected-operation-cursors.oracle.test.ts
291734576b420ebbc49017346b0b9ffdd307f7c32d8ae8835a848f2fd16050b1  test/reader-activity-work.oracle.test.ts
ca2d5af377ab4c2b3914ddee4a59473a325117eee34610bbe895e007a4a0fd9d  test/reader-delta-boundaries.oracle.test.ts
159681e0f0e0daa4c4c57c7ea5c429736317c540a98cf04265cd6f487afa6c3d  test/reader-private-generation.oracle.test.ts
bfb5b6ce33a4c4f0cae2e80cbaf8c318ff9e0ede8cb7448f9d713149f5f817f7  test/reader-cache-validity.oracle.test.ts
dd92e3c9a7ce0291eb28656f4d3cb1a10281a150da5bef867224e2f607713034  test/hopper-dependencies.oracle.test.ts
0bb43d46ae7e0853998fddb37314aca1d6a06944883a13fca9ebdf182c4d5e74  test/private-scope.oracle.test.ts
4aac997b36c6b0f3d93fc8dedfc03b77f426e5ae44c4c7ae9ab06c521ed2ebea  test/polling-cache.oracle.test.ts
8a2b3063b90be141d4daad91ab18dfc2fd8cd949db43982c44e9de5e458cf3ce  test/polling-cache-oracle-model.ts
7291cb48bee6fa8b4063cedcfa6b81bf25f2c2b8e8f4335530b93323b55729af  test/polling-cache-trigger-cases.ts
2f530282718c5ddb893006b8a6a83157b723ab39f19b4f61ea466e027f8b82b2  test-oracles/change-state-counters.oracle.test.ts
334671d5f572e3e3c1ba17e9adf4b528dcc1a38c32fbddd0a605af2c0593fd62  test-ui/polling-cache-integration.test.ts
d2bb9e39f538dc28fc46c8724f40d588b1a18acf3733b0630158b41a0abc485e  test-oracles/d1-work.ts
5ec5b390f24a094bb2331bd48d3f0341f368428362d4dcea599bb6dee3559b01  test/d1-work.test.ts
4b4b3ec20c180bd00ddd8a7ef0a201e7098e04f311ae87484bfc0b37106080b3  test/private-taint-upgrade.test.ts
8f5c831e1faad3f494fd3f2b86383d31fe8fb2d8b820c13956b9fa230c9eaafd  test/oracle-property-registry.ts
53af2115714a7ed8b427590e517ef7e4a3e0e62992dc07a1b7bfaae3b40efcd5  test/fixtures/reader-activity-mutants/cache.json
c1ff02aa229e92da7d38ec28a772767e96c46eb5d834c02bbaf5f1e283a091f5  test/fixtures/reader-activity-mutants/hopper.json
601b8b47b46e4bc995a1ec3c8c3d4cca721e19e332082328aa0102a7e70fa74c  test/fixtures/reader-activity-mutants/indirect.json
caa08e0265b8cca26bc88cd63d302c89dd5c14530a70b18e43c5efe92b60060d  test/fixtures/reader-work-mutants/reader.json
```

### Clarification of the two open membership entries

The open entries are local mutation-report classifications, not confirmed
upstream framework defects or filed upstream issue tickets. The runtime mutation
gate still reports both as survivors; its full membership sweep is not green.

`read-api.ts:M228` changes the human wording from `not found` to the common
`request failed` fallback while preserving404, `code: not-found` and a nonempty
human message. The adopted error contract does not specify the literal wording.
An exact-word assertion would impose a new requirement.

For `read-api.ts:M232`, a further read-only compiler probe applied exactly the
name-field deletion in memory, using the repository's `tsconfig.json` and no
emit. TypeScript rejects it with TS2345: `name` is missing from the required
`CursorSource` argument. Thus the ordinary type gate detects this source defect,
although the transpiling runtime mutation runner reported survival. This compiler
rejection is not counted as an oracle-law kill and does not rewrite the earlier
runtime result. Without that type check, the runtime histories also retain the
promised cursor separation; no exact fingerprint-byte requirement was adopted.

Neither entry demonstrates missing behavioral coverage of the revision,
continuation, validator or returned-value changes verified by the five final
campaigns. They remain unresolved in the broader runtime mutation gate pending
proper classification; they are not evidence that every possible behavior or
operator mutant has been covered.

### Classification repair after that clarification

The later work and current status are recorded in
[oracle-classifications-190.md](oracle-classifications-190.md). It preserves the
API's message-wording freedom and uses actual configured-project compiler
evidence for source validity. The historical runtime receipts and open-status
statements above describe the earlier runner; the later record supersedes their
current classification status without counting either outcome as a law kill.


## PR preparation on current upstream

The PR targets upstream/main `3e018c414bbabef7c0caa4b7ea05cee5f149f372`.
The branch preserves upstream's Agentic digest, dependency updates and
`0066_met_origins`. Our original migration0066 becomes
`0067_reader_held_inputs`; original0067 becomes `0068_collection_revisions`.
The migration SQL is unchanged. The two migration-history oracles now select
`0067_reader_held_inputs` by its full prefix. Client/package/lockfile version is
0.75.1, with a changelog migration line. API contract7.3.0 and SDK0.29.0 stay
unchanged. This repository has no Changesets configuration.

Both prep reviews found no confirmed product defect or useful code
simplification. Their documentation findings S1 and RPR-1 identify the same
stale current-base/path/source-cut issue. This section and the corresponding
runner record resolve both while preserving historical receipts above. The
independent reviewer reconstructed the interaction continuation after a private
version from source-array premises, then traced the real old-cursor checkpoint.
The reviews remain bounded source reviews, not full framework operator audits.

A fresh run found a control compatibility issue, S2: replacing the changed-row
filter with `rows` makes `positions` unused. Receipt `b162f664afd1` correctly
reports TS6133 rather than a law kill. The control now reads the same map/key but
returns true for every row, preserving the original rewrite-all fault in valid
TypeScript. No product, model, history, budget, law or checkpoint changed.
`7945031519f8` then runs all226 cache/activity/private/migration checks twice and
rejects the control through a registered work law, with zero gaps or
nondeterminism. Its four executed files are the intended cache owners; the gap
runner does not execute unrelated included files without an owned candidate.

Fresh verification uses `npm ci --legacy-peer-deps` and the current upstream
lockfile, followed by its normal build:

| Check | Current result |
| --- | --- |
| Complete membership mutation gate | `cb4ade4ea9c4`:128 checks twice,42 generated candidates plus2 authored controls,16 law kills,27 compiler rejections,1 permitted choice,0 gaps,0 nondeterminism. Fresh output: `blygger-pr-membership-final`. |
| Five affected operations and polling | `94e323f0b6d3`:403 checks twice (188 affected-operation checks,215 polling checks),2 representative controls killed,0 gaps,0 nondeterminism. All five operation properties execute. |
| Cache, activity, private state and renumbered migrations | `7945031519f8`:226 checks twice, type-valid rewrite-all control killed,0 gaps,0 nondeterminism. |
| Runner proof oracles | `2b9246c36af2`:248 checks twice,7 selected controls killed,0 gaps,0 nondeterminism. |
| Ordinary Worker suite |187 files pass,2042 tests pass,5 existing skips. |
| Full ordinary UI suite |41 files pass,363 tests pass. |
| Patch formatting and native capture/bootstrap/worker/formatting protocols |19 tests pass after normalizing blank context lines in the patch artifact. Applied runner bytes remain identical. |
| Type checks, oracle lint, registry/migration map | Pass. |
| OpenAPI generation | Pass, no `openapi.json` diff. |
| Release check | Pass for0.75.1. |

The fresh local logs use `/private/tmp/blygger-pr-*-20261130.log`. Native report
outputs use the macOS temporary directory with `blygger-pr-*` names; Node proof
output is `/private/tmp/blygger-pr-classification-meta-final`. Reused fingerprint
values identify unchanged selected source/tool inputs, not a reused execution:
these runs used fresh output directories after the upstream/dependency refresh.
The earlier full operation controls remain historical evidence; this integration
run uses representative controls with complete unfiltered baseline histories.
Production Insights attribution, cloud billing and a live deployment remain
unverified. Front insertions can still move every dense position.

The oracle-runner implementation is the first commit. Application code,
migrations, native operation coverage, release bookkeeping and this integration
record form the second. The runner record also points here for the final
combined-tree source cut.

### Current PR source cut

The following hashes bind the refreshed code, fixtures and release metadata.
Historical hashes above remain attached to their original runs.

```text
2a46f70fdbdf686d04c5631d492e970e0e2d57e3f2c3eb72a235da193bf2b066  CHANGELOG.md
e693b22ce139d6c2dec11e07a8e6993bae3d12d293449bb6a66a8a5f13c3dc1a  migrations/0067_reader_held_inputs.sql
28e7f690a048b74420949c208bfb12290912899569b43a7fb9191678171e53fe  migrations/0068_collection_revisions.sql
e7e0554ee1275ec602b1be2a304db0ef90cb191527954296abf33e7b3f73cc2b  package-lock.json
6bb4af3a70e19250591886f4408378e7f6bf0b23923eeb1e5291fec1fc723f9d  package.json
f56a967d1c183d66a7716943504938f2074541f05e185934ac196f281c6b39f4  scripts/apply-oracle-classifications.ts
da4a3a01ecdc4954d1a527019b4deb670f640f2da5ccaa14ba735dd8a81665d2  scripts/check-hopper-mutations.ts
14bf1ece0a563eb1d56cc99c8a2cd4cff3c0c93b5d1160adfaa754ed500794d8  scripts/formatting-baseline-runner.ts
64bb022fb8b967bc4931ecc3d5f765c362c48e44e1d494c5caa32f9c2f68fe3c  scripts/formatting-oracles.ts
a99afe868568d7c24a024e7c44b8045ab022ff1eb63ba3ab6a8eb460bb7a6d8b  scripts/oracle-classification-inputs.json
7a2dac9eac4ec9683bf6fd78a48b04be9570a88fc8577587f42463863d4f7a96  scripts/oracle-classifications.patch
b71449b9d2d1cefdb01bc324344d159187d9ccc2f33fed1814040bb18ecdde7e  scripts/oracle-gaps/allowed-evidence.d.mts
0fa36d5d425b5b23e44452980805c49fcb5437f5f7893ee03a46c2a01149080d  scripts/oracle-gaps/allowed-evidence.mjs
2cac45d2154719e1c839d39f40d854dca2e7cb9b3190ead47b83deedfdabd3c0  scripts/oracle-gaps/allowed-observations.d.mts
d536f704e8b76922e46e3509ab3e92651113a7a60362c51dcdfdb429ee2a1d30  scripts/oracle-gaps/allowed-observations.mjs
8ab2758dbabe786a4f9c46c0e0336377fa817f8b657dcb868ed8376f1a23504e  scripts/oracle-gaps/mutant-type-worker.d.mts
7c8c20836e7d4f2ce4c35c8b9bd1145f0651f80f3074fc23ec5d7f6b360b999e  scripts/oracle-gaps/mutant-type-worker.mjs
f244d84f1458a1f6c464e678e2bcd4e5ea063a63ef00bb16537af671761d9b5a  scripts/oracle-gaps/resolved-outcomes.ts
4afe3bdb64e1b839084e2517f5a10c2f7101501e4cee8039370986ebe57af203  scripts/oracle-mutant-types.d.mts
28575a8f67ace7d891730d811b8b1305904e5bab6e8c58b149a9b2f57b1cdc4c  scripts/oracle-mutant-types.mjs
f942413d0ad47d0b331c8d7a177caa6c4ba45325d02bf033cfe629d0718759c3  scripts/oracle-mutation-control.ts
50069dd9a3fa4e0793dc9ab03a275833235f5ab0c6dc5c381455c42143668bc3  scripts/oracles-cloudflare.ts
949356a27d7bcb59945b2228a60d2cf10a92bc163637a141897c4db34d3d692f  scripts/reset-change-epoch.sql
c4c438c124f607261aeb4006cc6ca71f8629a4020f7f583e6b21f8feb494c685  scripts/run-browser-oracle-gaps.ts
28f8de9435f9ac4a62c42e795ef1177c6f115821becfb05a8379fbca7d6776c9  scripts/run-oracle-gaps.ts
e41786ef58997d92bb6e7ea71e8f5bf64834315593e71f5629061e2e868ad340  scripts/run-publish-oracle-gaps.ts
ec6288152630e132c0ec89b377314764d1a48d0f6d36d064536b93c32b5b00d9  scripts/run-search-oracle-gaps.ts
4885491cf2423c3344ce569591027ead8850e0d88b33ba45d23950236f0b9444  scripts/verify-oracle-mutations.ts
a72f8328e930a969a00dff5e761d791ed7ff544a023606372e17e5d2de4ac640  scripts/verify-polling-cache-mutations.ts
ab0b6044b98942dfb2e86f758e11e7018750d314f6f296a145b0fe8fe8166de9  scripts/verify-worker-oracle-runtime.ts
508f5ab855a2c1bb2eb127b1360b1f257c8d7e454499575fc1a624121e234ef2  src/change-state.ts
7ecdf0c947615f080aee3bacd3c398883a58290e00e9a701535e9ae9479e8002  src/client.ts
e13bdea6f46d400559465fec35f585b49991b8cfbcbde2b574f31f6ae903d716  src/feeds/reader-order-cache.ts
3867faa206c5508141fdb8b58df8a921c01947e6540820f2289bd69534d60799  src/imported-reading.ts
0f61eb38e39657d42d9c68d751ae58fd6a94dac66bb26532dbf8cf814624058d  src/read-api.ts
1155f3c684b036569b00ebd86690bbcb43af0b9364e42af2c81ff9906dee6472  test-oracles/allowed-evidence.oracle.test.ts
207c48350f43cdbfc0739d83d2312f86ff9ce9a4b0413ed2a172e434eed445cf  test-oracles/allowed-observation.ts
2ed46f155842c55f819f624c1e0ce6862a089bdfa4fb44839af35929de196f75  test-oracles/allowed-observations.oracle.test.ts
2f530282718c5ddb893006b8a6a83157b723ab39f19b4f61ea466e027f8b82b2  test-oracles/change-state-counters.oracle.test.ts
d2bb9e39f538dc28fc46c8724f40d588b1a18acf3733b0630158b41a0abc485e  test-oracles/d1-work.ts
5ad60d3bd57e91b98a1889fa02fb3b86425b450969a7ce71bb1ea6f799ff8d1d  test-oracles/mutant-types.oracle.test.ts
7ed4e8441afbcbd522348fed86baba3de1d9d0915d53726dccdd0dbf5faa9527  test-oracles/mutants/classifications.json
e0ee3c01dd21436af38364cedb6253d48bebd95263b1b8d27052d74da67aa5d4  test-ui/classification-capture.test.ts
547785534646bb2bca29b22834733193d288a7a5185e020e9d156e69fef81b07  test-ui/classification-patch.test.ts
880dbb15a4ba2527226c927e02776117583a1ca72f5b9b87312307e7bceb0ab7  test-ui/formatting-baseline-runner.test.ts
0dd5563f7403cda58b87bf8e26ee167ca50e51e51badf6ac659700e2d06117de  test-ui/mutation-type-worker.test.ts
334671d5f572e3e3c1ba17e9adf4b528dcc1a38c32fbddd0a605af2c0593fd62  test-ui/polling-cache-integration.test.ts
cb64524501a26460b75f2c82318627a0a11f44a9e7c600bff729d06a7c663430  test/affected-operation-cursors.oracle.test.ts
5ec5b390f24a094bb2331bd48d3f0341f368428362d4dcea599bb6dee3559b01  test/d1-work.test.ts
b9e371a1efc76cc31a6a1e9e47fa7641a48c9505d556dd4efe80348f60260202  test/fixtures/reader-activity-mutants/cache.json
c1ff02aa229e92da7d38ec28a772767e96c46eb5d834c02bbaf5f1e283a091f5  test/fixtures/reader-activity-mutants/hopper.json
601b8b47b46e4bc995a1ec3c8c3d4cca721e19e332082328aa0102a7e70fa74c  test/fixtures/reader-activity-mutants/indirect.json
caa08e0265b8cca26bc88cd63d302c89dd5c14530a70b18e43c5efe92b60060d  test/fixtures/reader-work-mutants/reader.json
0f350824fc90145140d766cf2ddf63f64110dd83b73a7d52f786ac04dcae85a4  test/hopper-dependencies.oracle.test.ts
bbc4bd0eb6d78e17af0cb07d6a0cd7d4d951fd7b213c9aa6dfa63f03fbe2b411  test/oracle-property-registry.ts
8a2b3063b90be141d4daad91ab18dfc2fd8cd949db43982c44e9de5e458cf3ce  test/polling-cache-oracle-model.ts
7291cb48bee6fa8b4063cedcfa6b81bf25f2c2b8e8f4335530b93323b55729af  test/polling-cache-trigger-cases.ts
4aac997b36c6b0f3d93fc8dedfc03b77f426e5ae44c4c7ae9ab06c521ed2ebea  test/polling-cache.oracle.test.ts
0bb43d46ae7e0853998fddb37314aca1d6a06944883a13fca9ebdf182c4d5e74  test/private-scope.oracle.test.ts
4b4b3ec20c180bd00ddd8a7ef0a201e7098e04f311ae87484bfc0b37106080b3  test/private-taint-upgrade.test.ts
291734576b420ebbc49017346b0b9ffdd307f7c32d8ae8835a848f2fd16050b1  test/reader-activity-work.oracle.test.ts
bfb5b6ce33a4c4f0cae2e80cbaf8c318ff9e0ede8cb7448f9d713149f5f817f7  test/reader-cache-validity.oracle.test.ts
399a513805115dfce25a2e86f8c625873f7a899a69702a1552ded358be8c668f  test/reader-delta-boundaries.oracle.test.ts
ae5f6de9a14bc818bacd77f7b58fd3e40a5ac55c4e55e3109aaa0e2fe420688b  test/reader-private-generation.oracle.test.ts
```


### CI follow-up FMT-1

The application source cut above remains unchanged except for the formatting
entry and its bootstrap regression test. CI caught an ordering defect in the
runner repair: a baseline partition patched installed dependencies after the
plan fingerprinted them. The wrapper now leaves baseline dependencies intact
and bootstraps classifications only in mutation mode. The complete manifest
check remains strict. Native RED/GREEN entry evidence and the two replacement
source hashes are in `oracle-classifications-190.md` under the CI follow-up.
No application behavior, migration, API promise or oracle budget changed.


## PR215 external review repairs

The external review checked head7138815bf42f7efcacab84f951415a411031ee92 by
reading source. This section supersedes the earlier cache and collection-index
source cuts. It reuses the adopted complete-identity, publication and cursor
laws; it adds no guarantee about first-page409 responses, literal error text,
constant Reading scans or cross-upgrade cursor durability.

The new removal property uses eight enumerated histories:0,499,500,501,20,000
and20,001 removals;501 wide removals interleaved with short survivors; and one
quote-heavy identity. Widths are32,96,4,096 and1,000,000 bytes. Each warms
Reading through owner HTTP, unsubscribes through the real operation, then reads
twice. An independent identity array checks surviving pages and the complete
stored order; the driver records actual native D1 binding sizes and receipt
publications. Equal own/imported IDs remain distinct. Native local D1 accepts
overlarge strings, so this measures violations of Cloudflare's documented
2,000,000-byte string limit; it does not claim a reproduced deployed500.

The unchanged single-delete implementation fails the20,000/20,001 histories
at binding admission (RED42599bb9c416). A500-row-only repair fails the wide
and escaped histories (REDcedb0eaf1a8f). The final writer bounds chunks by
encoded bytes and uses individual cells when JSON escaping alone exceeds the
limit. Removals, changed positions and the receipt retain one guarded batch.
The receiving body/placement lookup needed the same protection for an already
accepted wide ID. Its unchanged JSON binding also fails the warm HTTP read;
the fallback now binds tuples directly, at most100 parameters per statement.
Normal body queries are unchanged in number and shape.

A presentation-only bump with existing ranking state previously loaded history
twice; the snapshot-based fence loads it once. Missing-state preparation still
loads twice after a source change. These are deterministic observations, not a
new constant-cost law. The review's suggested live-row test fails two
controlled peer-reset histories: a peer creates the missing state row and
retires its receipt before the older builder publishes. The repair binds the
prepared snapshot's generation nullness. Focused GREEN6ee3e106497d passes six
checks twice and rejects that unsafe live-row control with no gaps. Existing
missing-state, source-edit and concurrent-publication histories stay enabled.

The normalized-origin join did not universally scan subscriptions as the
review claimed. Native D1 chose a covering signals scan:51/501/5001 signals
cost53/503/5003 matching-query reads and50/450/4450 reads for an imported
insert with its triggers. The new expression index on
`subscriptions(rtrim(origin,'/'))` gives4 query reads and11 trigger-insert
reads at every measured size. Label revisions still advance once, including
multiple trailing slashes. It adds one index-row write per subscription insert
(measured5 to6 native writes per inserted subscription); it adds no imported
write. These are native local metadata, not production Insights or billing.
The proposed three-spelling IN predicate would change existing normalization.

A native prior-domain cursor probe returns400 invalid-input. The API treats
continuations as temporary, and does not promise durability across software
upgrades. The0.75.1 changelog now names the affected upgrade and tells callers
to restart. Cursor source hashing remains intact. The private-scope calibration
selects migrations by the0067 name; it picks byte-identical prior trigger SQL
for INSERT, UPDATE and DELETE, without a stale numeric cutoff.

`npm run test:oracles:reader` is the exhaustive CI entry. It runs all44
membership candidates, then discovers all46 reader controls in both fixture
directories. Every authored control must receive a registered law kill.
Compiler rejection, an allowed alternative and unowned work cannot satisfy
that strict control gate. No control IDs are silently sampled. CI uploads
results and logs for both phases.

The complete365-test UI suite, Worker/UI/oracle type checks, lint and runtime
registry accounting pass. Final native campaign receipts and the source cut
follow after the complete runs; provisional runs are not credited as GREEN.


Binding GREEN `fc990812ea62` passes all11 selected checks twice with zero
nondeterminism. All four hostile controls receive real law kills: the original
single removal JSON,500-row-only chunking, retained escaped-row JSON, and an
oversized receiving-body JSON lookup. There are no compiler rejections,
accepted variations or gaps in this focused four-control run. It is partial
by command; the complete reader CI entry remains the separate wider gate.

The reviewed source cut for these repairs (SHA-256) is:

```text
5d04c11a18c5358d310f09c2af6d373b378e23de4db2e4d7476adcd3f0c6f4cc  src/feeds/reader-order-cache.ts
882e594e4cc798ea4932e28cde9f11b65ee7f2b54bf96745a9c45cc53b306bcb  src/reading-data.ts
adfe56c3f3f45df7659d2d0430c3d0008421f8a5567e86d1a1ce27fcd6e057ae  migrations/0068_collection_revisions.sql
33f677b9635f5f5bed4b5099ab56fc57d0c7568bae0808db33970c69b16f307a  test/reader-delta-boundaries.oracle.test.ts
03d44ea2cd801fe723e0d798dbc3c2e53921ec9cdb424c95685cfcd76cb6d7fb  test/reader-cache-validity.oracle.test.ts
87947d2e7f6b61b279d54fa990c3b82ccea9c751dfa2429c1a02f32621f214c7  test/private-scope.oracle.test.ts
dcbace8d5d7cbea2e49efcdcb4b9495a69e4e3cacc4133a7c4b5a789aefa5b19  test/fixtures/reader-activity-mutants/cache.json
5642f80c2bdc77aeefb4b59fa5fe5448fc8d13ba33456312cd11f29ad04fd0ca  test/fixtures/reader-work-mutants/reader.json
c6d0a4b69bdecaa59b3bcfd0d1535d14f3c45ce4500d00b1389c04792152aafb  scripts/check-reader-mutations.ts
7360b5bd7df1cdc6e4416c396fed181d77eecf0a4b8c83209e652db8b5dc5774  .github/workflows/check.yml
```


## Independent review: burst bindings and tuple boundaries

A fresh oracle reviewer found the remaining imported burst-parts JSON lookup
in readingEntries. The fragment histories did not enter it. Its real Worker
probe recorded a 2,000,012-byte argument for one held quote-heavy thread ID.
This is an invalid cloud binding, not a reproduced deployed 500. The owner-HTTP
oracle was extended before production changed: RED 3068a2909618 rejects two of
16 checks at D1 binding admission, for three 400k quote-heavy threads with valid
stored parts and for a single 1M quote-heavy thread. Fourteen neighbors pass,
including small parts and the disabled burst rule. ReadingEntry.parts in
src/contract/routes.ts is the existing parts authority.

Body, placement, own-parts and imported-parts predicates now use the same
byte-bounded lookup. Closed SQL prefixes retain each filter; suffixes retain
each query's ordering. Oversized JSON switches to direct cells with at most
100 parameters. Normal paths keep their query counts. Warm entries retain
parts and foreground values; model expectations use fixture identities only.
Burst classification and general ranking remain separate properties. No API
size guarantee, ranking rule or error wording was added.

The original eight histories remain. The final 14 include thread/part, burst
on/off, escaped/non-ASCII IDs and a 34-thread placement boundary. The latter
forces triples across 33/34 while pairs stay at 68 parameters. All 34 placements
are foreground, so any omitted group changes a returned value without a
ranking assumption. Runtime parameter counts exclude fixture setup.

Focused GREEN 2ef5be5f0ca9 passes 16 checks twice and kills six binding/parts
controls, including the original burst defect and omitting parts instead.
GREEN 67eca9259838 passes 18 checks twice and kills wrong tuple width and
omitted-tail controls. GREEN a877b7440b6b passes 19 checks twice and kills a
JSON-code-unit counter that only the non-ASCII history exposes. Each run has
zero gaps, compiler rejections, permitted variations and nondeterminism. These
are nine distinct authored law kills across focused runs, not a full audit of
every operator in reading-data.ts. The complete entry discovers all 51 shared
authored controls and retains the full 44-candidate membership phase.

Nineteen ordinary Reading/background tests pass in four files after the shared
lookup change, including own and imported burst neighbors. A second independent
source review found no further supported defect in the predicates, ordering,
byte accounting, snapshot fence or fixture boundaries. Its experiment and
source review are distinct from the complete CI gate. The earlier whole-entry
local run was interrupted before completion as its oracle source became stale;
it is not a completed-gate receipt.

These hashes supersede only the corresponding earlier source cuts:

```text
d749d1db8417a319cbf27a5d3401ce5b11831ba4d61f4fc6548b82b32c6f501a  src/reading-data.ts
67aaadc7f559ea5d2cf350c9b8a56bb11e5edd9def11af95ecb15a8fbd358fe8  test/reader-delta-boundaries.oracle.test.ts
2d8373369a5f92e4f1c65ae05a5f7115438ad0dfa0bb6bf4c1cd40c523bb0633  test/fixtures/reader-activity-mutants/cache.json
```

## Follow-up enforcement on 9f0da49

This follow-up starts from dependency commit `9f0da49`, preserving its cache
publication, origin index, upgrade notice, named migration selection and CI
repairs. Earlier receipts above describe their named source cuts. The changes
below supersede their Reading lookup implementation. All experiments use
disposable local D1; none measures deployed billing or establishes the cloud
value cutoff.

### Existing promises, wider histories

No new law or ID limit is needed. The importer already accepts nonempty string
IDs. The read contract promises complete ordered pages and bounds cursors at
8,192 characters. The same accepted identity must remain readable through body,
placement, membership, label and burst-part resolution. Agentic editions resolve
ReadingEntry values and permit repeated references across sections.

The extended owner-HTTP oracle failed on unchanged `e26a072` in 36 checks, with
27 passing neighbors. It reaches pace-layered, newest, Raw and hopper Reading,
imported Reading, memberships, signals, thumbs and search. Long tuples could not
fit a continuation; wide JSON lookup arguments exceeded the documented
2,000,000-byte bound. Native D1 accepts some larger arguments, so this evidence
is actual argument measurement against the provider contract, not a reproduced
cloud 500. The earlier original-cache probe does reproduce SQLITE_TOOBIG and
unchanged receipts on two retries with a 9,278,201-byte removal argument.

Histories vary count, page width, identity length and plain/escaped/Unicode
representation, thread/fragment kind, burst on/off, and related writes, read
marks and foreign collection probes. Constructed histories force all nine
paths. The small family uses 2–5 items, widths 1–3 and 0–18,000 code points;
the wide family uses 40–60 items, widths 40–50 and 40,000–60,000 characters.
Parts have real stored children with distinct canonical timestamps. Every page,
exhaustion and post-change continuation is compared with independent fixture
arrays; the model imports no cursor encoder, SQL predicate or cache token.

A second receiving phase writes and reads Agentic editions with 0–150 repeated
references, own/imported parents, private and withdrawn own items, L0 imports
and nonempty burst parts. It compares exact layout, body, kind, flags,
background metadata and part identity/order at both completed responses. On
the earlier local repair, a parent repeated across query chunks produced four
parts instead of two. This was an unpublished regression introduced here, not
a defect in the reviewed JSON lookup. A separate pre-existing own-body lookup
bound 101 parameters for three own references plus 98 repeats; its 100-reference
neighbor passes. Both cases failed before the deduplication/own-body repair.

The removal family includes zero/one surviving rows, two deletion causes,
23/24/25, 31/32/33 and 499/500/501 boundaries, long/escaped/non-ASCII IDs and
an individually valid scalar whose JSON envelope is too large. It checks the
complete initial stored sequence using independent ordinal expectations, then
complete removal and retry results. A real swap of the last two stored entries
calibrates the observation beyond the returned first page. Numeric position
encoding itself is free.

### Implementation and cost

Fitting boundaries retain v1 keyset continuations. An oversized tuple keeps
the last bounded boundary plus a consumed-row count in a compact token bound
to the same source and generation. The next fitting tuple resumes ordinary
keyset seeks. No HTTP parameter, source-hash policy or accepted-ID limit changes.
The redundant final base64 length guard is removed: at most 6,144 UTF-8 bytes
already imply at most 8,192 unpadded base64 characters. The codec records and
follows actual issued tokens while explicitly allowing their opaque bytes to vary.

Consecutive oversized keys pay for skipped rows within that stable generation.
A 500-row native indexed walk, width 25, reads 578 rows with short keys and
5,309 with 18,000-character keys over 20 pages. Both return every row once,
make three binding calls per page and write nothing; the long token is at most
158 characters. This is an exceptional-key tradeoff, not a constant-scan claim.
The existing deep-mention indexed-work bound remains unchanged.

`d1-tuples.ts` binds stored scalars separately, at most 100 parameters per
statement, and batches the reads. Full-tuple deduplication happens before
chunking, preserving SQL IN multiplicity across repeated references. It serves
Reading bodies, placements and parts, membership bodies and interaction labels.
The optional aggregate-JSON lookup branch is removed; cache publication retains
the dependency branch's byte-bounded JSON packing and scalar singleton fallback.
A matched local label probe returns identical labels with one binding call and
zero writes: 12 targets read 36 rows before and 24 after; 50 read 150 before and
100 after. These are local metadata observations, not production Insights.

### Verification state

The final checkout passes 414 native checks in the affected-operation, removal,
mixed-key and indexed-work files. The strengthened tail-swap calibration then
passes all 23 selected removal checks. The Node24 baseline passes 405 codec,
guard, mixed-key and indexed-work checks twice with no nondeterminism. Node24
is used because Node22's experimental SQLite reader truncates stored strings
at embedded NUL; that host defect is not counted as a product failure. Runtime
registry accounting passes. Complete final mutation receipts remain pending;
this paragraph does not credit provisional runs as completed audits.

### Checklist v1

| Requirement | Evidence and limits |
| --- | --- |
| ORC-001 | Existing ordered-page, generation, ReadingEntry and provider-argument promises; no added ID limit, exact token format or general scan bound. |
| ORC-002 | Whole-fixture arrays and independent SQLite storage-class ordering predict results without production semantic helpers. |
| ORC-003 | Prose separates contract, model, legal histories, real driver and completed-response comparisons. |
| ORC-004 | Count, width, representation, source, rule and activity axes reconstruct the failures; short/100-reference neighbors remain. Invalid widths, reader names and overlong Agentic IDs are excluded by their actual contracts. |
| ORC-005 | Real owner HTTP records pages, codes, parts and resolved editions; actual D1 binds record bytes and counts. Complete stored order is checked separately from first-page output. |
| ORC-006 | Missing identities/parts, wrong part order, repeated edition parts, invalid binding sizes and an actual hidden-tail swap have calibrations. Original-source RED and final mutation receipts are kept separate. |
| ORC-007 | Generated properties retain 25-run fixed and random lanes and direct seed/path replay. Bulk boundaries remain bounded enumeration. |
| ORC-008 | No new state machine: the walk keeps owed pages and the event that ends acquisition; related changes distinguish expiry from read-mark preservation. |
| ORC-009 | Source events map to body/signal writes, native read marks and foreign requests; cursor generation remains distinct from item version. |
| ORC-010 | Existing native storage/SQLite cleanup wrappers remain; setup errors, assertion failures and interrupted stale campaigns are recorded separately. |
| ORC-011 | Whole-array slicing differs from SQL keyset predicates; the same mixed-key model receives Node SQLite and Worker D1 observations. Actual UTF-8 argument bytes differ from JSON code-unit counting. |
| ORC-012 | This versioned record identifies the base cut, experiments, costs and open audit state; final receipts will identify the completed source cut. |
| ORC-013 | Count/arity, short/long, escaped/plain, rule on/off, repeated/unique and related/unrelated neighbors distinguish narrow repairs. |
| ORC-014 | Worker D1 and owner routes supply receiving witnesses. A cloud 2 MB rejection and deployed billing are not claimed. |
| ORC-015 | Constructed histories force all nine paths, long/escaped/Unicode/short boundaries, actual parts, repeated editions and lifecycle crossings. |
| ORC-016 | Existing oracle files are extended; ordinary meter checks stay in the ordinary test file. No new oracle test file is added. |

### Lossless review accounting

| ID | Verdict and action | Lasting value |
| --- | --- | --- |
| C1 removal poison pill | Confirmed on original code; repaired in dependency head. Row count alone is insufficient for escaped or long IDs. | Byte-bound publication, retained receipt and repeated retry histories. |
| C2 broad fence | Redundant rebuild confirmed; dependency head captures missing-state status. The suggested live-row fence loses two delayed peer-reset histories. | Snapshot authority and presentation-only overlap coverage. |
| C3 origin join | Literal universal subscription scan and estimate are unsupported by the measured plan. Expression index repairs actual large-signal work; finite slash spellings change valid matching. | Keep exact normalization, semantic neighbors and measured row costs. |
| C4 upgrade cursors | One real old hopper continuation returns 400 after the domain-hash change; other five changes are source-checked. Dependency changelog documents the upgrade restart. | Preserve temporary-cursor contract and separate source identity from generation expiry. |
| C5 unused controls | Confirmed missing execution lane; dependency head adds exhaustive discovery and strict law-kill checks. Receipt `3b0960855b22` completes all 59 controls; `915b39b228d9` completes the ten added controls on a later cut. | Every authored fixture joins CI; compiler errors and permitted choices cannot count as law kills. |
| C6 migration cutoff | Stale bound confirmed; current predecessor text was identical. Dependency head selects the named migration boundary. | Durable calibration selection without a false claim of current product failure. |
| C7 permission footnote | User explicitly says the reviewer's personal test-file rule does not govern this PR. No removal. | Preserve applicable-instruction scope. |
| C8 domain narrowing praise | Retained as bounded source evidence, with existing affected-source receiving checks. | Positive source review is not proof of upgrade compatibility or every history. |
| C9 trigger rewrite praise | Retained as bounded comparison with prior definitions and native trigger checks. | Semantic preservation and work cost remain separate claims. |

Sibling obligations remain separate: S1 initial aggregate upserts and S3 delayed
peer publication are repaired in the dependency head. S2 accepted-ID cursor
overflow and S4 oversized projection arguments have local repairs. S5 repeated
parts was introduced and repaired locally; S6 unbounded own-body parameters was
a pre-existing receiving defect. Their completed audit receipts and source-cut
limits appear below.

The review usefully found the persistent-failure class and disclosed that it
ran nothing. Hire with reservations: the proposed count-only chunks, live-row
fence and finite origin variants need stronger edge analysis, and the scan
estimate was not measured. Final pushed-head CI and intended branch integration
have not been verified here. Whole-PR readiness remains unproven.

At this earlier cut, the ordinary regression run passes 41 tests across nine Reading,
Agentic, interaction, hopper and background files. All three TypeScript
projects and oracle lint pass after the last oracle edit. The query-encoding
preservation comparison temporarily restores guarded JSON selection in a
separate idle checkout, retaining the deduplication and own-body fixes: the
same 103 receiving/removal checks pass, then the exact source bytes are restored.
An earlier alias-only attempt is not credited as path evidence.

The mixed-key drivers also receive a valid v1 boundary directly and check its
next slice against the same complete-array model. This forces the six-range
query independently of production's choice of outgoing token encoding. A
reach-state crash in the first final audit exposed that coupling; it was not
a product failure or a law kill. The focused replacement passes 405 checks
twice and classifies M207 as compiler-invalid, with zero gaps. The later complete
cursor receipt `0590cc1eb923` is recorded below.

During validation, dependency commit `f5df661` added the existing Raw owner
oracle to the full reader gate and made the missing-note control type-valid
without restoring its missing field. Both changes are retained here. Later
TypeScript edits invalidated the compiler snapshots in two concurrent audits;
those runs were stopped and supply no final result. Their complete replacements
run against the frozen project. Documentation edits do not change that project.

## Extended receiving and proof checks

The earlier verification states above identify older source cuts. The current
receiving extension adds distinct own-reference boundaries at 100/101 and
200/201, held subscription identities, legacy empty/null transclusion markers,
source titles, imported page/L0 URLs, versions and read marks, published copies,
optional parts presence and stale burst hints targeting fragments. Every raw
resolved edition and Background entry must also satisfy ReadingEntrySchema,
so a missing required nullable field cannot collapse into null unnoticed.

These strengthen existing contracts. Accepted imported IDs remain supported;
no ID limit, new cursor format promise or new API page size is introduced.
An empty stored source title leaves its string value free, including empty.
Named titles remain exact. Complete raw values and explicit allowed-choice
certificates preserve that freedom while every other observed field stays fixed.

The latest ordinary receiving run passes 370 checks. Receipt915b39b228d9
passes those checks twice and after mutation, and all ten new negative controls
receive registered law kills: none is a compiler error, permitted variation,
timeout or unowned control. The gate discovers 69 unique authored reader
controls with exact source matches. The prior 59-control execution completes in receipt 3b0960855b22: all 59
receive law kills after 753 checks pass twice and on final recheck, with zero
gaps or nondeterminism. The added ten controls complete separately in
receipt 915b39b228d9. These are two source-cut receipts, not a claimed single
69-control execution on the final source.

Independent review found an observation gap in required nullable fields and
an evidence gap for empty source titles. It also reproduced a separate proof
defect: a malformed baseline raw digest could pass accepted-variation
classification. The expanded proof grammar rejects that original helper in
three checks while 370 neighbors pass. A digest-only repair passes all 373.
A separate frozen prototype reduces repeated certificate validation to the
existing Zod library, preserves null prototypes and signed zero, and keeps
unsupported data fail-closed. It is integrated into this checkout. Repository receipt 5c88147135fa
passes 397 checks twice, with 319 law kills, one allowed encoding alternative
and zero gaps or nondeterminism; the seven authored proof controls all fail
at their intended laws.

No new oracle test file is added. The source cleanup removes payload guards
guaranteed by buildReadingFeed, empty-input guards already enforced by
tupleRead, and empty-object variants consumed only through object spread.
The same receiving checks pass before and after that cleanup. The model
comparison preserves earlier observations in 1,208 edition cases and 50,000
source histories, seed 20261130, after projecting away added observations.
This bounded comparison does not prove every history. Final pushed-head CI
and branch integration remain unverified.

The complete projection audit derives every site in the static call trees
of readingEntries and withLabels and the complete d1-tuples helper, limited
to their three source files. Receipt5a602d564fd6 passes 491 checks twice and
on final recheck:196 candidates,61 law kills,135 compiler-invalid programs,
zero gaps, unowned candidates or nondeterminism. Compiler rejection is validity
evidence, not sensitivity. The earlier15 projection gaps are superseded by
stronger histories/observations or by removing code whose result the existing
callers cannot distinguish. The same native receiving checks pass before and
after cleanup; the source and oracle files stayed frozen during each audit.

Cursor receipt 0590cc1eb923 covers the unchanged final cursor source:405
checks twice and final recheck,242 candidates,152 law kills,89 compiler-invalid
programs and one allowed earlier-switch encoding, with zero gaps or
nondeterminism. Empty/alternative source titles complete separately as two
allowed variations in receipt 9e34d0142126; named titles, schema validity and
all other fields stay exact.

The complete 69-control CI lane retains every owning file and its individual
timeouts, seeds and assertions. Its outer job limit is180 minutes: the measured
local 59-control mutation phase alone took104 minutes. This allocates execution
time rather than omitting controls or weakening their tests.

The integrated Worker capture is verified separately in receipt bd286ae7db53:
305 checks pass twice and on final recheck; the required-nullable omission
receives a law kill and both title alternatives remain recognized choices,
with zero gaps or nondeterminism. The final ordinary API runs pass 39 tests
in nine existing files. All three TypeScript projects, oracle lint, registry
accounting and diff whitespace checks pass.

### Hosted CI test-hook follow-up

The first Check on `af9c277` found two ordinary body-read counters that observed
`all()` but missed the new native batches. They now use the existing D1 meter.
The exact three-body hopper bound and six-body two-page bound remain unchanged;
all 16 tests in the two affected files pass. Application source is unchanged.

Two existing mutation controls also needed current source anchors: ignored
continuation ranges and a duplicated full search query. Their faults remain
unchanged, including offset bindings. Focused supported receipts `505c9182bc5f`
and `26df878ec661` pass 15 and 16 baseline checks twice, respectively, then
reject their selected controls with zero gaps or nondeterminism. These are
two-control transport checks, not a new full mutation audit. Typed lint and
the Worker TypeScript project pass. Hosted CI must check the follow-up commit.

The next hosted run passes the body counters and all six search controls. It
then finds the same stale continuation anchor in the native Worker capture
check. That final copy now targets the current source. The existing single
control passes and rejects the captured pagination replay at the complete-walk
law. Application code and assertions remain unchanged.
