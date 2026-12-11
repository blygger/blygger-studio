# CI oracle coverage and reliability

This change starts from upstream/main `3e018c4`. Initial probes used `956dee3`.
The fork's origin/main was `9296b14`; it did not contain the reported oracles.
The user approved the upstream base. Existing Check lanes and the complete formatting aggregate stay
in place. OAuth and dependency workflow policy remains with the dependency lane.

## Optional PR mutation reports (#188)

PR mutation checks run in the separate `PR mutation report` workflow after a
successful PR Check completes. They do not delay or determine Check or Release.
Kyle Mathews approved this change on 2026-12-01 to target required CI below
15 minutes. The publish browser baseline remains required. No timing claim
replaces measurement of the updated Check run.

The completion trigger becomes active when its workflow reaches the default
branch. It resolves the current open PR from the checked run's fork and branch,
including fork runs whose event payload has no PR list. Closed PRs and heads
superseded since Check are not run. Each report names its PR head and the tested
merge commit. The merge includes the current base's planner even when the PR
branch predates it. Before running any PR code, the workflow verifies both merge
parents against the resolved base and the exact head that passed Check. A base
that advanced since Check gets fresh mutation baselines, not reused Check proof.
The separate run uses read-only repository permissions and read-only shared
caches, with no secrets or persisted checkout credentials. At most two mutation
shards run together, limiting interference with other Check runs.
GitHub enforces read-only cache tokens through the workflow's `cache-mode`.
The fork checkouts explicitly opt in to `actions/checkout`'s guarded operation
under those reduced permissions. The metadata checkout keeps its default guard.

The first published Check passed in 23m49s, including runner queues. Its publish
baseline occupied 13m51s and started nine minutes after the run was created.
The publish job now reserves an initial runner and computes the existing scope
locally, so it can overlap other checks before the formatting matrix fills the
queue. Both full passes and their comparisons remain unchanged. The subsequent
hosted run must establish whether this reaches the 15-minute target.

`pr-oracle-gaps.ts` computes the merge base and added-side diff ranges. It uses
`analyze()` and TypeScript-resolved ownership from the installed oracle pin,
then sends explicit `--only` IDs to the supported runners. The installed
`--diff-base` sets `inDiff` while evaluating mutants; it does not select them.
The planner does not rely on that annotation.

The default selects operator sites on changed lines in changed `src/` files.
Each runtime shard has at most 25 sites and retains all its selected owners.
Worker and formatting use Node 22.18.0. Studio uses Node 24.19.0 and four
contexts, matching its existing native SQLite lane. All use their existing
receiving runners. A mutant
may run in several runtimes; any registered kill satisfies its combined owners.
Browser-receiving sites without a registered operator transport are listed in
the plan and block the aggregate as incomplete execution. Static call-tree
ownership alone cannot establish transport; formatting accepts only the five
sources supplied by its browser bridge. They are not ownership warnings.
The existing authored browser campaigns remain separate.

The plan names every selected ID and owner. Receipts bind to the plan digest,
checkout commit and run attempt. The optional aggregate rejects missing, duplicate, extra or stale
shards, missing or extra mutant IDs, failed or skipped owner baselines,
nondeterminism, provisional results, timeouts and setup failures. A nonzero
runner exit remains a failure, including cleanup errors. Capture output is
created under `os.tmpdir()` and copied into artifacts only after execution.

The summary also names unowned code, changed lines without an owner, deletion-only
hunks and deleted files, lines without operator sites, and unsupported browser transport. Artifacts and plans bind to the run attempt;
rerun the complete PR gap lane rather than mixing earlier-attempt evidence.

Selection and enforcement have different consequences:

- Changed lines keep a small campaign but omit unchanged branches in a changed
  function, indirect effects of import edits, and the removed side of deletions.
  `plan <base> <out> function` selects all operator sites in the affected units;
  this costs more and can expose existing gaps outside the edited lines. The
  same probe selects 158 runtime executions in eight shards. Arrow and nested
  initializers are included even when they start after column zero. Deletion-only
  hunks remain explicit review warnings; removed code has no current sites.
- The user chose warning-level gap and ownership enforcement. Execution integrity
  failures make the optional workflow fail, but do not block Check or Release.
  Blocking survivors would prevent new unprotected behavior but also block on
  existing gaps in touched units. Blocking every ownership warning would also
  block module/import lines and newly unowned code. Neither stricter policy is
  silently adopted here. The original implementation made execution integrity
  block Check; the later optional-workflow decision supersedes that policy.

Probe against the 0.73.1 hopper change (`aa84919...956dee3`): 61 Worker
sites across three shards and one Studio site, plus explicit ownership warnings.
The Studio shard ran both owners (97 baseline tests in each pass), executed only
`client.ts:M2`, and reported its survivor. This is warning-path evidence, not
proof that the hopper change has no gaps.

## Formatting reach repair

The supported replay is:

```sh
npm run test:formatting -- --oracle workflows --seed -1321030585 \
  --only authored:workflow-cancel-inserts --out <fresh-temp-directory>
```

On unchanged code it fails `editor-browser-workflows > random seed: generated`
with `trackerFragmentBoundary-cancel`, matching the
[reported failure](https://github.com/blygger/blygger-studio/issues/73#issuecomment-7205988206).
The baseline is provisional and the cancel-insertion control is blocked. This is
an undeclared reach state, not a timeout or a source/caret mismatch.

Cancellation and invalid submission replace the generated clipboard URL with
invalid text. Files retain native paste, and full/inspect do not insert links.
The reach function now classifies tracker boundaries only for link-capable
receiving paths. The other paths keep arbitrary tracker-shaped unused data and
new constructed histories. Their source/caret checks, grammar, campaigns,
property IDs, calibrations and time budgets remain intact. No model or law
changes. The design-grammar preservation relation is the same observations at
every existing checkpoint: source, caret, sheet, clipboard delivery and paste
receipt. The existing branched model stays intact. Only reach metadata changes;
all added unused-data neighbors remain inside the original grammar.

The repaired replay on CI's Node 22.18.0 passes all 199 tests in both baseline
passes, records no capture differences, and kills the selected cancel-insertion
control. This is a one-control campaign, not a complete formatting mutation audit.
An earlier Node 26 run passed the assertions and killed that control but reported
eight capture differences. A diagnostic recorded matching observation JSON for
all 199 units; its unscoped mutation campaign was stopped with SIGTERM and has
no completed-audit credit. The eight flags remain unexplained. No capture check
was weakened or removed; the clean Node 22 replay used the normal wrapper.

## Publish baseline

`test:oracles:browser:publish -- --baseline-only` runs both complete unmutated
passes with the same registrations, inputs, comparisons, calibrations and
existing per-test budgets. It uses the existing fingerprinted derived runner,
leaves the installed pin pristine, and verifies the complete two-pass receipt.
The command without the flag retains all seven authored controls and its gate.
A baseline does not establish mutation sensitivity.

The user chose to require the baseline. Check gates on its browser lane for
code changes and main pushes. A documentation-only PR may skip it only when
the scope job explicitly says no browser work is expected. Release reuses the
exact commit's green Check, or runs the baseline in its existing fallback before
publication. The costly seven-control campaign remains outside routine CI;
making that campaign routine is still a separate choice.

## Polling configuration lint

`studio/focus-aware-polling` checks calls to the real TanStack
`queryCollectionOptions`, including import aliases, namespaces, factory bodies
and aliases, and re-exports resolved by TypeScript. It reads shared object
spreads, factory return values and initial QueryClient query defaults in their
actual override order. Every polling configuration must have a verifiable
`refetchOnWindowFocus: true` or `"always"`; background refetch must be false or
absent. An explicit later safe override can replace unknown earlier defaults.
Dynamic configurations that cannot be established statically fail with a
configuration diagnostic. Runtime mutation of QueryClient defaults is outside
this static rule.

Acceptance/rejection tests exercise the lint itself. No focus-manager behavior
tests were added. The repository's existing polling behavior tests stay intact.

PR review exposed a false proof from stale initializer values: a shared object
could be changed before constructing QueryClient, yet lint approved its original
background flag. The same path gave the real QueryClient a true background
flag. The rule now treats writes and argument escapes as unknown, follows
object aliases and helper parameter writes, and retains explicit safe overrides.
Nine new mutation/reassignment cases failed before the repair. These are static
configuration checks, not a general analysis of runtime QueryClient setters.

## Remaining reliability reports

The [mixed-editor timeout report](https://github.com/blygger/blygger-studio/issues/73#issuecomment-7206645251)
was traced to [main Check 45657480884](https://github.com/blygger/blygger-studio/actions/runs/45657480884),
seed `-405546639`. Both original baseline passes timed out at 120 seconds. The
model, driver and partition code had not changed since that commit.

The current generated unit reproduced the same timeout through the wrapper.
Existing stage diagnostics recorded 128 histories in a 25-run campaign, with
completed histories no slower than about 1.6 seconds. A diagnostic invocation
that stopped before shrinking exposed the first failure:
`newlineAfterSelectedCode` was not declared. Its reach exception bypassed the
pinned framework's shrink cutoff and hid behind the outer test timeout.

Four new constructed histories cover Enter/Shift+Enter after collision-selected
code, native and fallback modes, followed by typing. All original 391 histories
remain unchanged; no old declared state is lost. The classifier now gives
newline keys their own labels rather than crediting them as outdent keys.
The native flag selects execCommand or fallback for app-applied formatting.
Enter/Shift+Enter remain real browser keys in both modes.
With normal shrinking restored, the original generated unit passes both
baselines in 22.3/24.4 seconds, with zero nondeterminism and the same 120-second
budget. This is a focused replay, not a complete mixed-suite audit. The unrelated
extra-keydown control was not observed by that one selected unit and remains
unjudged in that diagnostic scope. The dedicated newline sensitivity run passes all 12 selected tests twice on
Node 22.18.0, with no nondeterminism. `authored:shift-enter-handler-hard-break`
is killed by `mixed browser editing history` on the fixed-seed
`selected-code-newline-Shift+Enter-false` case. No semantic model, comparison or run budget changed.

A separate raw-grammar probe samples 10,000 histories per oracle with
`fc.sample(arbitrary, { seed: 20261130, numRuns: 10000 })`. It compares the
classifiers and constructed-case state unions from `3e018c4` and this repair,
using identical histories and the unchanged dependencies/helpers.

| Reach failure | Before repair | After repair |
| --- | --- | --- |
| Workflow reports an undeclared tracker boundary | 57/10,000 (0.57%) | 0/10,000 |
| Mixed reports undeclared newline after selected code | 23/10,000 (0.23%) | 0/10,000 |

The workflow failures comprise cancel 14, files 10, full 10, inspect 15 and
invalid submission 8. The mixed failures all name `newlineAfterSelectedCode`.
The count is histories with any state outside the classifier's declared union.
These bounded plan/reach samples measure classifier exposure. The normal
campaign also mixes constructed histories, so these are not CI flake rates or
population estimates; browser and mutation evidence remain separate.

PR #185 already gives three lazy-HTTP Worker tests a 30-second budget. Under the
current CI configuration the three files pass all 47 tests in 11.65 seconds on
this host, with 6.24 seconds of transforms and 12.22 seconds of summed test time.
Those totals include parallel work; they do not measure a single cold import.
No failure or new required budget was demonstrated. The existing temporary
budgets remain unchanged.

## Initial validation and limits

- The publish baseline passes 109 tests in each complete pass on Node 22.18.0,
  with no failures, skips or capture differences. The seven-control campaign
  was not run for this change.
- Ordinary UI: 399 tests across 39 files pass on Node 22.18.0, including 34
  polling-lint cases and 21 PR-plan/receipt integrity cases. The integrity cases
  also pass after the deleted-file warning was added.
- Ordinary Worker tests under the CI lazy-load configuration: 2,034 pass,
  with five existing skips across 185 files. This run used Node 26.12.1;
  the browser replays above used CI's Node version.
- Typecheck, oracle lint, template and fixture checks, oracle-migration checks,
  generated OpenAPI drift, release build/verification and the upgrade test pass.
  The workflow YAML parses; all 19 existing nonaggregate Check jobs are
  unchanged. Local shell checks cover success, failure and expected-skip paths
  for the strengthened aggregate.

These are local results. Hosted Check, tag publication, the full end-to-end
suite and a full project mutation audit were not run in this lane. The PR
planner covers changed `src/` TypeScript only. The existing fixed campaigns
remain in place for other source roots and broader mutation coverage.

## Oracle review assessment

The branch was rebased onto upstream/main `3e018c4` for PR review. The oracle
repair commit is `e7d2281`; its grammar, model, driver, check and run budgets
remain unchanged during the subsequent CI/lint review repairs. The package
checklist takes precedence over the historical guide where they differ.

| Requirement | Assessment and evidence |
| --- | --- |
| ORC-001 | Existing adopted completed-link and mixed-editing laws and their authorities remain unchanged. The repair changes reach classification and adds histories, not expected results. |
| ORC-002 | The existing independent source/selection models remain unchanged. Neither repair imports production semantics. |
| ORC-003 | The oracle files retain their law blocks and direct references to model, grammar, real browser driver and per-action checks. |
| ORC-004 | All nine added histories are accepted by their existing arbitraries. The five workflow cases vary unused tracker input across cancel, invalid submission, files, full and inspect. Four mixed cases cross native/fallback with Enter/Shift+Enter. The unchanged arbitrary still permits either viewport for either key. No bounds or exclusions change. |
| ORC-005 | Workflow checks still compare source, selection, clipboard/sheet receipts and paste handling after each action. Mixed checks still compare source and selection after each editing action, including the native key receipt where required. |
| ORC-006 | The focused workflow campaign kills the cancel-insertion control under the completed-link law. The focused mixed campaign kills the hard-break control under the mixed-editing law. These controls establish their stated sensitivity; they do not replace the full audit. |
| ORC-007 | Existing fixed seeds, generated random registrations, replay interfaces and campaign budgets remain intact. |
| ORC-008 | Reach labels are metadata over a resolved plan, not semantic model state. Restricting tracker labels to paths that consume the URL does not merge model states. Naming native newline separately from indent/outdent does not change the independent step transition. The following typed action still observes newline insertion. No semantic field is removed or combined. |
| ORC-009 | The history's native flag selects execCommand versus forced fallback for app-applied formatting. The following Enter/Shift+Enter is a real browser key in either mode. Tracker labels describe URL input only on consuming paths; unused tracker input has no corresponding URL insertion. These labels introduce no protocol or item lifecycle state. |
| ORC-010 | Drivers, shrinking, capture and cleanup are unchanged. The earlier unexplained Node 26 capture flags remain recorded above; no flags are waived. The full audit result must be evaluated separately. |
| ORC-011 | Review identified no plausible shared semantic fault requiring a second formulation. For cancellation, the model predicts the unchanged source and captured selection independently of the sheet handler. For newline after selected code, it predicts literal LF followed by typing independently of browser key handlers. A second copy of either insertion algorithm would add no independent judgment. |
| ORC-012 | This versioned assessment supplies the applicable outcomes and nonapplicability reasons for the repaired oracle commit. Execution obligations remain open until their complete reports are evaluated. |
| ORC-013 | Existing receiving checks and wrong-result controls distinguish preservation from insertion on cancel, and ordinary newline from a hard break after selected code. The added histories preserve the neighboring noninserting workflows and both native/fallback modes. |
| ORC-014 | The workflow driver receives successful clipboard reads and native paste through Chromium's real clipboard. Denial and file-bearing paste remain controlled premises, as the existing law limits state; no claim about OS permission UI or image upload is added. Mixed Enter/Shift+Enter use real browser key delivery and record the receiving event. The forced fallback disables execCommand and claims only that application path; it does not establish browser-native undo. No broader host premise is inferred from a controlled event. |
| ORC-015 | Added histories enter their named states through existing plan predicates. The workflow classifier no longer labels unused raw URL data as an entered tracker boundary. The four mixed histories construct the previously undeclared newline continuation. |
| ORC-016 | No ordinary tests or concrete expected-answer assertions were added to oracle files. New histories use the existing model, driver and check. Lint/plan fixtures remain ordinary tests of build tools. |

Review also found that a deletion-only hunk disappeared from warnings when
another hunk added lines in the same file. The parser now retains deletion
metadata independently of added-side site selection, including deletion at the
start of a file. The warning policy remains unchanged.
An end-to-end planner probe supplies a controlled diff with a deletion-only
hunk and a changed version line in `src/client.ts`. The original planner emits
no warning; the repaired planner emits the deletion warning. Both select the
same `client.ts:M2` site and owners. Only the read-only diff input is replaced;
ownership and operator analysis use the real checkout.

The review fixtures also cover aliases created by assignment, parameters
retained for later mutation, and property views of a changed containing object.
The first two produced two further failing cases before assignment edges were
tracked; the property view produced one failing case before ordinary property
reads were changed to resolve their containing object. The immutable original
rule still accepts the unsafe fixtures. Explicit safe overrides and the
existing QueryClient lifecycle limit remain intact. The analysis is conservative:
it does not execute control flow to prove that a write or escaped value is safe.

After the rebase and review repairs, all 444 ordinary UI tests pass, including
77 polling-lint cases and 23 PR-plan integrity cases. All 2,039 ordinary Worker
tests pass across 186 files, with five existing skips. These runs use Node
22.18.0. Typecheck and oracle lint pass. Both workflows parse, and all 19
existing nonaggregate Check jobs match current upstream unchanged.

One final UI repeat, concurrent with typecheck and the browser audit, hit the
unchanged five-second limits in the extension-vendoring compile test and a safe
polling fixture. After typecheck finished, the same full suite passed with one
worker. No timeout or assertion was changed. Hosted CI remains the check for
its separate runner environment.

A real planned Studio shard on the rebased tree also completes on Node 24.19.0
with four contexts: both owner files pass 97 tests in each baseline pass, with
no capture differences. The runner executes only `client.ts:M2`, reports its
survivor as a warning, copies the raw report and writes a valid receipt. Other
shards from that historical-range probe were not run; it is transport and
warning-path evidence, not a complete campaign over that range.

The final binding-name checks also exposed two cases where a parameter named
`undefined` was mistaken for the global value. The resolver now checks its
TypeScript binding first. The fixture dimension varies the parameter name and
factory/body receiving path; global undefined and a bound false argument remain
accepted. The two unsafe shadowed-name cases fail before this repair and pass
the rejection checks afterward.

The assignment dimension includes `=`, `||=`, `??=` and `&&=`. The three logical
assignment variants also failed rejection checks before their alias edges were
retained. The widened suite passes after the repair.

The final helper-parameter review exposed four missed destructured-parameter
forms. The same family check found two missed generic/union object aliases and
two unnecessary diagnostics on primitive reads or copies. The repair propagates
destructured parameters to callers and stops alias propagation only for definite
primitives, including union/intersection and generic constraints. All 77 lint
fixtures pass, with read-only/default-initializer/final-override neighbors intact.

[The issue #73 follow-up](https://github.com/blygger/blygger-studio/issues/73#issuecomment-7232286261) also tracks separate reports about the reader-cache driver,
held-batch runner startup, navigation capture differences and release-preflight
policy. This branch addresses the linked workflow/mixed reports and publish
lane; it does not resolve that whole issue. A runner startup or baseline failure
in a selected PR shard remains an execution failure and blocks the aggregate.

The required full formatting mutation audit is not complete. An earlier run
timed out after 120 seconds while replaying an unmutated mixed-editing history,
before it recorded a production call or observation. That interrupted run is
retained as failed execution evidence. Fresh instrumented replays of the exact
history pass on macOS and Linux with the original limits. The Linux retry used
process-isolated Chromium, the same seed and unchanged histories, checks and
limits. It was stopped for runtime profiling after the replay planner scheduled
42,710 registrations across 92 overlapping suffixes before mutation execution.
The full audit remains incomplete. Neither partial run nor the focused replays
establish full mutation coverage.

## Full-audit runtime investigation (2026-12-01)

The Linux attempt was stopped for profiling; it supplies no completed full
mutation report. Its plan contains 92 selected suffix replays with 42,710 test
registrations, covering 6,149 distinct histories after temporary copy names are
normalised. Mixed editing alone appears in 14 suffixes: 15,824 registrations for
1,276 distinct histories. These checks occur after the two complete-file cycles
and before mutation execution. They validate whether omitted prefixes supplied
state that later tests need; overlapping histories cannot simply be deduplicated.
The planner has no cost check before scheduling those validations.

A profile snapshot records 18,859 application histories. Source verification
consumed 3,250 seconds, with a median of 166 ms per history. Each verification
hashes the compiled source and rereads 990 input files. Mixed-history navigation
has a median of 265 ms, editor readiness 138 ms, and native commands 5.3 ms.
These stages are nested, so their totals must not be added indiscriminately.
Database seeding stays near 7 ms. The same fixed history takes 910–1,059 ms across
six selected copies, with the same 1,282 instrumented calls. The profile does not
show an escalating database stall. A process snapshot shows one Chromium family,
about 175% of the two allocated CPUs, and 3.56 GiB used of 7.75 GiB. This does not
explain the earlier macOS timeout, whose cause remains unproved.

A separate, alternating filesystem probe reads and hashes the same 992 bootstrap
inputs, 6,409,733 bytes, thirty times per location. All hashes match. Median time
is 121.9 ms through the macOS bind mount and 11.1 ms on the container's native
filesystem. This isolates warm input-file I/O and SHA-256; it excludes gap capture
instrumentation, bundle hashing and browser work. It supports moving the test
checkout into the container without removing any freshness check.

A temporary runner prototype counts the extra prefix visits across the mutations
that could use a suffix. When that count does not exceed the suffix validation
visits, it runs the full owner file instead. A bounded comparison uses ten existing
keyboard histories and the same two mutations, seed, assertions and inner limits.
Both versions reject `M522` and `M523` at `key classification` on `chord1`, with no
baseline failures or nondeterminism. The prototype removes one selected replay;
computed units fall from five to four. The recorded check takes 9.698 seconds
before and 7.868 seconds after in this single pair. This is a focused scheduling
experiment, not a full-corpus speedup claim or a completed mutation audit.

The experiment changed only the copied runner in the disposable test checkout;
its original bytes were restored and verified afterward. The branch now derives
an explicit mutation runner from the pristine installation, using
`scripts/formatting-mutation-runner.patch`. Its manifest binds the original and
patched `check.mjs`; the existing complete package inventory and lockfile bind
all other files. The installed package remains unchanged. Browser topology
records the selected runner purpose, patch, manifest and derivation receipt.

The adopted planner counts baseline tests once per file and estimates extra
prefix visits across planned operator mutations. It uses the whole file when
those visits do not exceed a suffix validation. This is a test-count estimate,
not a wall-time promise; it can overestimate use when an earlier owner kills a
mutation. Useful suffixes retain the original reproduction check, including
observations and call counts. Failed reproduction still runs the whole file.
Authored mutations retain their existing whole-file execution.

An integration test drives both real CLIs on the same 48 enumerated fixture
histories and three operator mutations, seed 42. Both complete without baseline
failure or nondeterminism and reject all three at `fixture value`, on the same
histories. Selected validations fall from three to two. The final raw unit plan
shows a cheap prefix running as a whole file, a useful suffix remaining selected,
and a suffix that needs prefix state falling back to its whole file. These are
temporary runner fixtures selected to their sixteen case registrations per file;
they do not change any product oracle. The same test verifies baseline runner
reuse, mutation runner reuse, refusal of a tampered derived file or patch, and
unchanged installed bytes. Independent source review found no scheduler or
provenance defect; its two fixture findings (authored mutations bypass this
planner, and profiles summarize batches) were corrected before this test passed.

The resumed audit used an independently hash-checked copy on the container's
native filesystem. Oracle laws, histories, assertions, seeds and inner limits
remained unchanged. Planned suffix validations fell from 92 to 47, and their
test registrations fell from 42,710 to 11,435. This measures planned work,
not a completed full-audit speedup.

Both complete baseline passes finished: 6,664 checks per pass, with zero
nondeterminism. Twelve of 639 mutation candidates were judged before Kyle
Mathews requested stopping the gap audit on 2026-12-01. Ten received kills.
`ui/format-shortcuts.ts:M9` remained `not-distinguished`, and
`ui/format-shortcuts.ts:M10` remained `not-observed`. Both concern the
`html: false` parser option at line 21. Their causes remain unassessed.

The verified audit process stopped with exit 130. Its partial results and
diagnostics were retained; it produced no final mutation report. Full mutation
coverage and closure of these two gaps remain unverified. The user chose to
proceed with PR preparation while retaining this limit. This session exception
does not change CI gates, oracle assertions, or the repository's normal audit
requirement.
