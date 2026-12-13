# Membership mutation classifications

This record resolves the two local membership mutation entries described in
`read-efficiency-190.md`. It does not change an API promise. The original base was
upstream/main `956dee30d21992f54f5381ae7897e87e313aa1b7`. Kyle Mathews authorized resolving the classifications and making the
complete affected mutation gate pass on 2026-11-30.

PR preparation refreshed the base to upstream/main
`3e018c414bbabef7c0caa4b7ea05cee5f149f372` (0.75.0). The application release is
0.75.1. Our migrations moved from0066/0067 to0067/0068 because upstream now has
`0066_met_origins`. Earlier receipts and source cuts remain historical. The final
PR preparation section records the refreshed verification and source cut.

## What the contract permits

`docs/api-cleanup-plan.md` requires a stable error code and a human message.
`docs/api.md` documents the private error envelope. Neither fixes its literal
wording. Removing `error: 'not found'` (`read-api.ts:M228`) preserves status 404,
code `not-found` and a nonempty message through the common `request failed`
fallback. The oracle now records the complete raw response and declares precisely
one allowed set: nonempty strings at `body.message`. It still checks the status,
stable code, envelope and message domain. Empty messages and wrong codes have
separate negative controls. Exact wording is not a new expectation.

`read-api.ts:M232` removes the required `name` from a `CursorSource` argument.
The runtime transpiler can execute that JavaScript, but the actual configured
TypeScript project rejects it. The compiler classification requires a clean
unmodified project baseline and an exact single-candidate source overlay, using
the project's compiler and configuration. It retains the original and modified
source hashes and the actual diagnostics. It does not add an expectation about
cursor fingerprint bytes.

## Framework change

This historical record originally pinned the package to 97a4e7a. The 0.0.7
upgrade rebases `scripts/oracle-classifications.patch` onto release commit
8b8a3d1ee4dcfffcc331069c9d2026e39d054902 and extends that runner with two separate terminal outcomes: `allowed` and `compile-invalid`.
They are reported separately from oracle kills. This is a versioned local
framework repair, with upstream tracking in [TanStack/oracles#453](https://github.com/TanStack/oracles/issues/453).

An `allowed` result needs a passing registered reproducible route, stable
baseline evidence, unchanged lossless matcher inputs and an unchanged complete trace
after replacing only explicitly declared fields with their domain markers.
Every selected value must belong to its declared domain. The classifier retains
the raw choices and their law, authority, path and domain bindings. It cannot
accept an arbitrary passing survivor. Undeclared changes, unsupported data,
malformed certificates, missing routes and nondeterminism remain unresolved.

Matcher evidence binds the name, actual value, arguments and every own Chai
flag. Only the already-recorded actual object and Chai's `ssfi`/`lockSsfi` stack
bookkeeping are omitted from the flags. Unknown JSON flags remain in the digest;
unsupported flags and values block the certificate. An empty matcher trace has
an ordinary complete digest. This digest is published only for an allowance
proof, so unrelated oracles retain their existing diagnostic normalization.

The proof codec preserves all finite JSON data without truncating long strings,
deep trees, dates encoded as strings, UUIDs or other diagnostic normalization.
It distinguishes negative zero and null-prototype objects. Unsupported values
receive no partial proof. A whole trace must have lossless evidence before a
choice can be classified.

Compiler checks run in a separate thread so they cannot block Miniflare's main
RPC event loop. Both generated and authored candidates use the same validity
boundary. Dirty baselines, changed files/configuration, unsupported overlays and
unavailable compilers remain unresolved and go through the runtime gate.

All direct CLI wrappers apply the patch. Bootstrap verifies recognized pinned
input hashes, supports the existing CI dispatcher in either order, and refuses
unknown runner bytes. Helper modules participate in the runner fingerprint.
The formatting baseline path recovers pristine bytes only in a disposable copy,
then requires the complete existing pristine manifest before applying its own
baseline patch. It does not modify the installed package or loosen the manifest.
Negative-control scripts still require a real registered law kill.

## Review ledger

| Finding | Witness and repair | Evidence |
| --- | --- | --- |
| Diagnostic rendering is insufficient proof | A fixed field can change after a 5000-character prefix or below depth 8 while its diagnostic digest stays equal. Added a separate complete tagged codec; unsupported observations block certification. | Generated long/deep constructors and the truncation source control. |
| Ordinary matcher inputs still used diagnostic rendering | A declared message change could accompany a change beyond the diagnostic bound in an ordinary matcher input. Added a separate lossless digest of matcher name, actual value, arguments and flags; it participates in stability, change detection and the allowed invariant. Unsupported proof data blocks classification. | Independent source review found this after `709aeea92027`; that receipt is superseded by the final assertion-proof campaign. |
| A label or partial certificate is insufficient | Unknown routes, unbound paths, invalid counts/digests, missing choices, unsupported objects and incomplete rows must not resolve a gap. Shared validation now guards the classifier and final wrapper. | Generated premise constructors and wrong-route/path controls. |
| Authored candidates need the same checks | The new outcomes must not bypass authored ownership, stability or project validity. Added the same compiler and certificate checks to both candidate paths. | Source review, generated proof oracles, native authored runtime control. |
| A nonenumerable data property was missed by the grammar | `allowed-evidence.mjs:M81` initially survived the sampled codec campaign. Added a generated fault axis and required constructor for nonenumerable data. | `974e2daf4775`: 109 checks twice; M81 rejected by the law. |
| Compiler work blocked native RPC | The first full run stalled in Miniflare termination while synchronous compiler work occupied the runner thread. Moved compilation to a worker thread with explicit request and cleanup handling. | Worker protocol tests and the final native gate. Stopped run is not a kill. |
| A control was itself type-invalid | The native replay's old `const ranges = null` control failed TS6133/2339/7006. Kept the same null-range runtime fault with its proper nullable declared type. | Native Worker/D1 capture replay rejects the type-valid control at `page (complete walk)`. |
| Return overlay manufactured a type error | A pure `return n` was rewritten as `(n, undefined)`, causing TS2695 even where an undefined return was assignable. Added generated inferred/declared return cases, obtained RED, and changed the overlay to `void (n)`. | RED `ec83df3df1cb`; GREEN `0a1e14920917`: 52 checks twice, both the original comma defect and invalid-program acceptance rejected. |
| Long-prefix shrinking exhausted the control timeout | The codec law rejected truncated data, but shortening thousands of interchangeable text characters took the run past its limit. Only the text arbitrary now retains its original value during shrinking; all generated values,100 runs, fixed seed, constructors and other shrinking dimensions remain. | Full normal campaign `cc3c1abbd39a`: 111 checks twice, truncation control rejected at the law under unchanged limits. The directly replayable fixed witness remains. |
| Formatting expected pristine installed bytes | Applying the local framework extension made the strict formatting derivation refuse. Recover recognized extensions in staging, then verify the unchanged complete pristine manifest. | Fresh, repeated, dispatcher-order and tamper-refusal tests. |

The initial focused native receipt `9c6c723fc3b4` demonstrated the two candidate
classifications but preceded the lossless-proof and certificate repairs. It is
superseded evidence, not the final gate. Combined proof receipt `f226a0b0f965`
contained the M81 survivor above. Later receipts `8e71855e4fdf`, `fd072d3f304d`
and `e3b60c2fde6f` had a truncation-control timeout, never a kill. Focused fixed
replay `f3e9c520576b` rejected that defect at its intended law; the complete
campaign must also finish. Initial Worker run `blygger-membership-classified-full1`
was stopped after the RPC problem. `blygger-membership-classified-final` was
stopped after both 128-check baselines passed to include the return-overlay repair.
`blygger-membership-classified-final2` also passed both 128-check baselines and was
stopped before a completed mutation report to include lossless matcher evidence.
No stopped run, setup refusal, compiler refusal or timeout is credited as a kill.

## Oracle design and review

The design-grammar trigger applies because the runner gains two classifications.
Each does a distinct job: a law kill proves a promised behavior was violated;
compiler evidence rejects a source program that the project cannot compile;
allowed-choice evidence preserves an implementation freedom. Any missing premise
leaves an unresolved gap. No mutant ID is a classifier input, and no source site
is dropped from the affected operation.

The three tool oracles independently model assignability from primitive field
tables, membership in an explicit string domain, and conjunctions of certificate
premises. They use the real compiler/codec/classifier as drivers. Their legal
grammars include required/optional and inferred/declared return neighbors,
first/middle/last property removal, source/config/dependency changes, message and
path boundaries, complete/missing proof premises, long/deep deltas and unsupported
data. Constructors force each declared state; all fixed seeds, random campaigns
and budgets remain. These bounded proof laws do not claim arbitrary TypeScript
syntax, project references, proxies, arbitrary accepted predicates or a complete
operator sweep over the framework itself.

| Checklist | Result |
| --- | --- |
| ORC-001 | API authority fixes status/code and leaves message wording free; the user's request authorizes the framework classification laws. Limits sit beside each law. |
| ORC-002 | Models use primitive input premises, not production compiler, codec or classifier results. |
| ORC-003 | Each oracle explains law, grammar, independent model, real driver, returned observation and comparison. |
| ORC-004 | Reconstructs both original entries and nearby malformed evidence; finite dimensions have constructors, bounded ranges and excluded invalid states. No legal history is removed. |
| ORC-005 | Compiler results and proof admission are observed at return; native membership uses complete raw HTTP responses. |
| ORC-006 | Source controls challenge type-invalid acceptance, unknown routes, truncated data, wrong path binding, nonenumerable data and the original return-overlay defect. |
| ORC-007 | Fixed228232 and unseeded campaigns use the same budgets, driver and check; failures print direct replay. |
| ORC-008 | Applies to the new classification distinctions: clean/dirty, assignable/unassignable, declared/undeclared and stable/unstable continuations produce different results. No extra history state is maintained. |
| ORC-009 | `allowed` is a framework choice certificate; `compile-invalid` is compiler evidence; neither is an oracle kill. |
| ORC-010 | Disposable compiler files and compiler threads are released; timeouts/setup failures remain distinct. |
| ORC-011 | Assignability comes from a field table; proof admission comes from independent premises. Complete native traces give a second formulation of the message-only choice. |
| ORC-012 | This ledger, receipts and source cut preserve findings and limits. Independent review challenged the framework proof and compatibility paths. |
| ORC-013 | Long/deep fixed neighbors, empty/nonempty strings, invalid/valid returns and exact/malformed certificates distinguish the boundaries. |
| ORC-014 | Actual TypeScript supplies compile evidence; actual Worker/D1 supplies the error and cursor receiving evidence. No deployment or remote-provider claim. |
| ORC-015 | All three generated properties declare required states and construct histories to enter them. |
| ORC-016 | Fixed regressions reuse the generated property model/driver/check; lifecycle/bootstrap examples live in ordinary test files. |

All sixteen requirements apply to some part of this change. The proof oracles
do not claim a full framework audit. The affected operation's full mutation
campaign is derived from its current AST call tree, including shared module data;
it does not use a hand-maintained ID allowlist or impose literal message/hash
requirements on the API.

## Final proof receipts

`2b9246c36af2`, `/private/tmp/classification-assertion-meta7-final`: 248 checks
pass twice, zero nondeterminism, seven selected controls killed and zero gaps.
The source controls restore the pure-return comma defect, admit an invalid
program, ignore reproducible routes, truncate long data, unbind a choice path,
ignore exact matcher evidence and admit nonenumerable data (`M81`). This is a
selected control campaign, not every operator over the helper modules. Every
normal generated campaign, fixed regression, constructor and budget remains.

`/private/tmp/classification-final-ordinary.log`:19 tests pass across four
ordinary files. They check compiler-thread protocol/cleanup, patch bootstrap,
strict formatting recovery and real capture wiring. The capture witness reads
the actual runner rows: long/deep matcher values, changed expected arguments and
custom JSON flags retain the old diagnostic digest but change the exact matcher
digest and certificate invariant. Unsupported non-JSON flags block proof;
wording-only changes preserve matcher proof; an empty matcher trace certifies.
This is a bounded receiving witness, not support for arbitrary matcher internals.

Actual formatting recovery with the final patch also passes, recorded in
`/private/tmp/formatting-baseline-final-capture.log`. It derives the same pinned
baseline runner, preserves installed bytes and leaves the exact original
pristine manifest in force. The final capture SHA256 is
`6b8f220c4e88da596255bb26b25826dba6f502f95a16a2a71cbe4542e09f3cf6`.

## Complete membership gate

Receipt `cb4ade4ea9c4`: `npm run test:oracles:hopper-memberships -- --contexts 2`.
The completed report is `/private/var/folders/m3/r413t_qj4kxg1mdnmk1zb8q80000gn/T/blygger-membership-classified-final3/results.json`.
Both 128-check native baselines pass, with zero nondeterminism. The complete
operation has 42 generated sites and two authored controls: 16 law kills,
27 compiler-invalid candidates, one allowed choice, zero gaps and zero unowned
candidates. Profiling was enabled only to record phase timing; no budget or
history selection changed.

The pinned framework describes this as a partial *source file* run because
its `--only` option selects an operation. The wrapper derives every current
same-file site in the operation call tree from its AST, including shared
`HIDE_OWN_PRIVATE` data. The earlier 41-site sweep omitted that shared site.
`M202` is now included and rejected by the private-scope law. Both authored
dependency controls are rejected through reproducible membership and private
scope laws. No ID-based exemption, sample or skipped owning history is used.

| Candidate | Terminal evidence |
| --- | --- |
| `read-api.ts:M202` | Law rejection: `private scope laws` |
| `read-api.ts:M222` | Law rejection: `invalidation follows returned dependencies` |
| `read-api.ts:M223` | Law rejection: `membership cursor follows returned dependencies` |
| `read-api.ts:M224` | Law rejection: `invalidation follows returned dependencies` |
| `read-api.ts:M225` | Law rejection: `invalidation follows returned dependencies` |
| `read-api.ts:M226` | Clean configured-project compiler rejection: TS1360, TS2769 |
| `read-api.ts:M227` | Clean configured-project compiler rejection: TS1360, TS2769 |
| `read-api.ts:M228` | Allowed nonempty `body.message` choice; 42 fully bound passing rows |
| `read-api.ts:M229` | Clean configured-project compiler rejection: TS1360, TS2769 |
| `read-api.ts:M230` | Clean configured-project compiler rejection: TS1360, TS2769, TS6133, TS6196 |
| `read-api.ts:M231` | Clean configured-project compiler rejection: TS6133, TS6196 |
| `read-api.ts:M232` | Clean configured-project compiler rejection: TS2345 |
| `read-api.ts:M233` | Law rejection: `membership cursor follows returned dependencies` |
| `read-api.ts:M234` | Law rejection: `membership cursor follows returned dependencies` |
| `read-api.ts:M235` | Clean configured-project compiler rejection: TS2345 |
| `read-api.ts:M236` | Clean configured-project compiler rejection: TS2345 |
| `read-api.ts:M237` | Clean configured-project compiler rejection: TS2873 |
| `read-api.ts:M238` | Law rejection: `invalidation follows returned dependencies` |
| `read-api.ts:M239` | Clean configured-project compiler rejection: TS2345 |
| `read-api.ts:M240` | Clean configured-project compiler rejection: TS2741 |
| `read-api.ts:M241` | Clean configured-project compiler rejection: TS2741 |
| `read-api.ts:M242` | Clean configured-project compiler rejection: TS2741 |
| `read-api.ts:M243` | Clean configured-project compiler rejection: TS2741 |
| `read-api.ts:M244` | Clean configured-project compiler rejection: TS2741 |
| `read-api.ts:M245` | Clean configured-project compiler rejection: TS2741 |
| `read-api.ts:M246` | Clean configured-project compiler rejection: TS6196 |
| `read-api.ts:M247` | Clean configured-project compiler rejection: TS6196, TS2532, TS7006 |
| `read-api.ts:M248` | Law rejection: `invalidation follows returned dependencies` |
| `read-api.ts:M249` | Law rejection: `invalidation follows returned dependencies` |
| `read-api.ts:M250` | Clean configured-project compiler rejection: TS2322 |
| `read-api.ts:M251` | Clean configured-project compiler rejection: TS2322, TS6133 |
| `read-api.ts:M252` | Clean configured-project compiler rejection: TS2322, TS6133, TS2769 |
| `read-api.ts:M253` | Clean configured-project compiler rejection: TS6133, TS2698, TS2339 |
| `read-api.ts:M254` | Law rejection: `invalidation follows returned dependencies` |
| `read-api.ts:M255` | Law rejection: `invalidation follows returned dependencies` |
| `read-api.ts:M256` | Law rejection: `invalidation follows returned dependencies` |
| `read-api.ts:M257` | Clean configured-project compiler rejection: TS2322 |
| `read-api.ts:M258` | Clean configured-project compiler rejection: TS2698 |
| `read-api.ts:M259` | Clean configured-project compiler rejection: TS2322, TS6133 |
| `read-api.ts:M260` | Clean configured-project compiler rejection: TS2322 |
| `read-api.ts:M261` | Law rejection: `invalidation follows returned dependencies` |
| `read-api.ts:M262` | Clean configured-project compiler rejection: TS2322 |
| `authored:hopper-cursor-restores-reading-dependency` | Law rejection: `membership cursor follows returned dependencies`, `private scope laws` |
| `authored:hopper-cursor-loses-returned-dependencies` | Law rejection: `membership cursor follows returned dependencies`, `private scope laws` |

`M232` is rejected by TypeScript 5.9.3 with TS2345 because `CursorSource.name`
is required. Its original `read-api.ts` SHA256 is
`0f61eb38e39657d42d9c68d751ae58fd6a94dac66bb26532dbf8cf814624058d`
and its exact overlaid source SHA256 is
`970e641dd3cc39fba4561d73ee2c828fe92e71d63ba361c95e5323bef1aedb1d`.
The baseline is clean. `M228` preserves 404, `not-found` and a nonempty message;
the full raw trace and exact matcher evidence preserve everything outside that
declared choice. Neither classification is counted as a kill.

The current full gate resolves the two historical open classifications. The
five affected operation campaigns in `read-efficiency-190.md` remain separate
evidence for those operations; their API/migration source hashes are unchanged.
This work does not claim coverage of all 99 API operations or all framework
operators.

## Historical control compatibility

The new source-validity check exposed type-invalid historical controls. They
still require a registered law kill; a compiler rejection cannot satisfy them.
The release pagination control repeated the native replay's constant-null
problem. Its original release shard fails with compiler evidence in
`oracle-control-0H3PYY/oracle-mutation-2-authored.json`; the replacement keeps the
same null-range behavior with the original nullable range type.

Three polling controls also needed type-valid forms of the same runtime faults:

| Control | Old compiler error | Same runtime fault after repair | Native law receipt |
| --- | --- | --- | --- |
| body-only ETag ABA | TS6133: unused `stamp` | `const body = (void stamp, xml)` still publishes XML without its generation stamp | `cd3eda90b791`: feed generation bytes / feed publication |
| mixed feed read | TS6133: unused `same` | `void same; await readFeedRevision(...)` still reads then ignores the changed revision | `1a7b945de18f`: feed response / feed publication |
| unchanged token skips changed feed | TS2339: inferred predicate over-narrows later code | `Boolean(artifact)` still admits any existing artifact, without an inferred type predicate | `ed71995a0030`: feed settled values, with captured seed/path/unit replay |

Read-only exact-overlay probes show all three replacements compile cleanly in
the full root project. Checkpoints, laws, patterns and replay settings are
unchanged. Their final strict native CLI runs all pass. Initial un-escalated
polling attempts could not start local Worker sockets and produced provisional
zero-test reports; neither those attempts nor a Node-version retry count as
kills. The successful runs use the same Node26 environment as the main gate and
the required scoped local-socket permission.

These later edits change control replacement strings only. The owned API,
migrations, full-gate histories and classification framework remain the same
as the complete `cb4ade4ea9c4` receipt. Final type and lint checks also pass with
these metadata edits. The final ordinary capture/bootstrap/protocol/formatting
rerun passes19 tests after making its capture fixture bootstrap the patch on a
fresh installation.

The complete `npm run test:mutations` release command also exits zero after all
nine historical controls receive their original registered law rejections,
including the repaired pagination control and the generated mention replays.
Its log is `/private/tmp/blygger-classification-release-controls-green.log`.
The three repaired polling controls pass their original strict commands and
the independent full-project overlay compiler check. Type checks, oracle lint,
the migration/registry check and `git diff --check` pass. There is no outstanding
classification or confirmed compatibility finding from this review.

## Historical source cut before PR preparation

The API and migration hashes remain those in the preceding review record.
This cut binds the final local framework, oracle and control changes:

```text
f953ae6767d4295c5055e1dc269f6d5ba86eebb33ca0f83061b85b9bfd4e4ccf  package.json
f56a967d1c183d66a7716943504938f2074541f05e185934ac196f281c6b39f4  scripts/apply-oracle-classifications.ts
da4a3a01ecdc4954d1a527019b4deb670f640f2da5ccaa14ba735dd8a81665d2  scripts/check-hopper-mutations.ts
14bf1ece0a563eb1d56cc99c8a2cd4cff3c0c93b5d1160adfaa754ed500794d8  scripts/formatting-baseline-runner.ts
64bb022fb8b967bc4931ecc3d5f765c362c48e44e1d494c5caa32f9c2f68fe3c  scripts/formatting-oracles.ts
a99afe868568d7c24a024e7c44b8045ab022ff1eb63ba3ab6a8eb460bb7a6d8b  scripts/oracle-classification-inputs.json
af95008d6c65f28c57c96a169db6971fc7878bc141267ba5822be7c2e2307d3c  scripts/oracle-classifications.patch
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
c4c438c124f607261aeb4006cc6ca71f8629a4020f7f583e6b21f8feb494c685  scripts/run-browser-oracle-gaps.ts
28f8de9435f9ac4a62c42e795ef1177c6f115821becfb05a8379fbca7d6776c9  scripts/run-oracle-gaps.ts
e41786ef58997d92bb6e7ea71e8f5bf64834315593e71f5629061e2e868ad340  scripts/run-publish-oracle-gaps.ts
ec6288152630e132c0ec89b377314764d1a48d0f6d36d064536b93c32b5b00d9  scripts/run-search-oracle-gaps.ts
4885491cf2423c3344ce569591027ead8850e0d88b33ba45d23950236f0b9444  scripts/verify-oracle-mutations.ts
a72f8328e930a969a00dff5e761d791ed7ff544a023606372e17e5d2de4ac640  scripts/verify-polling-cache-mutations.ts
ab0b6044b98942dfb2e86f758e11e7018750d314f6f296a145b0fe8fe8166de9  scripts/verify-worker-oracle-runtime.ts
1155f3c684b036569b00ebd86690bbcb43af0b9364e42af2c81ff9906dee6472  test-oracles/allowed-evidence.oracle.test.ts
207c48350f43cdbfc0739d83d2312f86ff9ce9a4b0413ed2a172e434eed445cf  test-oracles/allowed-observation.ts
2ed46f155842c55f819f624c1e0ce6862a089bdfa4fb44839af35929de196f75  test-oracles/allowed-observations.oracle.test.ts
5ad60d3bd57e91b98a1889fa02fb3b86425b450969a7ce71bb1ea6f799ff8d1d  test-oracles/mutant-types.oracle.test.ts
7ed4e8441afbcbd522348fed86baba3de1d9d0915d53726dccdd0dbf5faa9527  test-oracles/mutants/classifications.json
e0ee3c01dd21436af38364cedb6253d48bebd95263b1b8d27052d74da67aa5d4  test-ui/classification-capture.test.ts
547785534646bb2bca29b22834733193d288a7a5185e020e9d156e69fef81b07  test-ui/classification-patch.test.ts
880dbb15a4ba2527226c927e02776117583a1ca72f5b9b87312307e7bceb0ab7  test-ui/formatting-baseline-runner.test.ts
0dd5563f7403cda58b87bf8e26ee167ca50e51e51badf6ac659700e2d06117de  test-ui/mutation-type-worker.test.ts
0f350824fc90145140d766cf2ddf63f64110dd83b73a7d52f786ac04dcae85a4  test/hopper-dependencies.oracle.test.ts
59568e6a8585982f16dfe3dfda539be44cd7373931f044c2b326ae1f3316a7c2  test/oracle-property-registry.ts
```


## PR preparation on current upstream

The current PR base is upstream/main
`3e018c414bbabef7c0caa4b7ea05cee5f149f372`. Client0.75.1 follows upstream0.75.0.
Upstream owns migration0066, so the application migrations are now
`0067_reader_held_inputs` and `0068_collection_revisions`. All original
classification receipts and source cuts above remain historical evidence.

A fresh install/build and current-base replay reproduce the complete membership
result `cb4ade4ea9c4`:128 checks twice,44 candidates,16 law kills,27 compiler
rejections,1 allowed choice, zero gaps and zero nondeterminism. This fresh report
is in `blygger-pr-membership-final`. The identical run fingerprint describes
unchanged selected source/tool inputs, not reuse of the earlier execution.
The same fresh replay of the proof oracles gives `2b9246c36af2`:248 checks twice,
7 selected controls killed, zero gaps/nondeterminism. Full UI verification passes
363 tests, including all19 native capture/bootstrap/protocol/formatting tests.

Prep reviews S1 and RPR-1 correctly required this new base/migration/source-cut
record. They found no further blocking source finding. Root's S2 control finding
and its valid work-law rejection are recorded in
[the current application record](read-efficiency-190.md#pr-preparation-on-current-upstream).
That section also holds the final combined-tree source cut and remaining
integration checks. No adopted API law changed during preparation.

The only patch-artifact cleanup removes the space prefix from empty context
lines. Git applies and reverses it to the same complete pinned runner bytes.
The fresh19-test bootstrap/formatting/native-capture run verifies both patch
orders, idempotence and strict pristine recovery. This is a format change to the
patch data, not a change to the installed classifier or capture implementation.


## CI follow-up: planned baseline bytes

CI job142177461275 on PR215 exposed FMT-1 before any browser history executed.
`formatting-oracles.ts` unconditionally applied the classification patch before
`readBaselineScope` compared the installed dependencies with the planner's full
input manifest. The planner had recorded pristine package bytes. The partition
therefore correctly refused the added helper files and changed runner modules.
This is a bootstrap-ordering defect, not a product or oracle-law failure.

The wrapper now computes its existing baseline-mode selector before bootstrap.
Only mutation mode applies classifications. Baseline mode uses its existing
pristine derived runner and preserves installed bytes. The later parsed-mode
comparison, complete manifest check, contexts, seeds, histories and budgets are
unchanged. No manifest path or hash is exempted.

Two ordinary native regressions execute the real entry in disposable fixtures.
The baseline case reaches `Unknown baseline partition` before host startup and
checks that the complete fixture package snapshot stays unchanged. On the old
entry it reaches that same checkpoint but the snapshot gains the four helpers
and changed runner bytes: `/private/tmp/blygger-ci-baseline-bootstrap-red.log`.
The neighboring mutation case reaches the browser-selection checkpoint and
requires the real bootstrap to change the package. This rejects disabling the
bootstrap for every mode. These fixtures prove entry ordering without a browser
or Linux cgroup. The rerun CI supplies the actual valid partition path.

After the fix, `/private/tmp/blygger-ci-baseline-bootstrap-green.log` passes all
21 protocol tests. The full UI suite passes365 tests. Type checks and oracle lint pass. The application, its
migrations and classification implementation are unchanged. The following hashes
supersede only these files in the earlier source cuts:

```text
f24732bc93a2b8a153908c44d1b774a6ba2d896f97a799fa25205637ef09b808  scripts/formatting-oracles.ts
d2a6fc1d8485c8eee9f6daa9f1ae2470d6eae625b7a8a9e244fa874beea51c2b  test-ui/classification-patch.test.ts
```

## CI follow-up: complete Studio shard time

Run46514094859 on head8125da19a803de5da878603f01963bbe9ea15ce0 passed
all14 formatting partitions and their aggregate. In particular,
job142197925496 passed the workflows-1/interactions-3 partition that had exposed
FMT-1. The strict planned dependency manifest remains enabled. These are
baseline passes, not mutation kills.

Studio paging job142185448625 then reached its35-minute outer job ceiling.
Both unmutated passes passed2160 checks across17 files. Its last progress
receipt judged300 of352 candidates with zero gaps before cancellation. That
partial result does not establish a complete mutation audit. Configured-project
compiler checks now run for the generated candidates in this shard.

Only this job's outer ceiling increases to60 minutes. The candidate selection,
history grammar, seed, assertions, contexts, per-candidate timeouts and complete
result gate stay unchanged. The neighboring Studio shard keeps its35-minute
ceiling. No application code or API promise changes. The rerun must complete
the same352 candidates before this CI finding can close.


## CI follow-up: blocked baselines and valid controls

Run46523385964 on7138815bf42f7efcacab84f951415a411031ee92 completed the
Studio paging shard:2160 checks twice;365 candidates (352 generated and13
authored),283 law kills,82 compiler-invalid and no gaps or nondeterminism.
The other Studio shard, formatting partitions and ordinary test jobs passed.
Four auth mutation jobs then correctly refused compiler-invalid controls.
Those refusals were not security law kills.

The controls now retain references used only by the bypassed defense, and
preserve TypeScript narrowing where later code needs it. Their runtime faults
and intended receiving checkpoints stay the same. No security implementation,
permission or API promise changes. Configured-project preflight validates each
repaired source overlay; native verification must still produce a law kill.

The intact multi-file raw-logging experiment also exposed compiler work on
candidates whose every owning baseline was already failing. The runner now
leaves those candidates blocked without compiling them. It still selects and
reports them; passing owners retain the compiler and runtime gates. This does
not convert a failing baseline into a pass or a blocked candidate into a kill.
The separate type-valid single-file witness receives a registered law kill,
while the intact multi-file experiment is recorded as manual baseline RED.
The native compound experiment completes under its existing180-second limit
in `/private/tmp/blygger-auth-compound-blocked-final-20261130.log`.

The complete365-test UI suite, Worker/UI/oracle type checks, oracle lint and
migration/registry accounting pass with the updated pinned-runner hashes.
Fresh bootstrap tests remain part of that UI suite. Remaining auth controls
and the final CI run are recorded in the PR's checks; an interrupted or
provisional run is not credited as successful evidence.

## CI follow-up: native report destination

New reader job142278761369 on4bf6733 failed before its histories because the
native capture bridge rejected a build-directory destination with403. That
restriction is intentional: captures belong only in the active runner's
temporary tree. The workflow now runs in a fresh temporary directory, then
copies only its membership/authored reports to the artifact directory. A
failing command still copies reports and returns its original failure status.
The bridge and its path checks are unchanged.

The exact YAML command passes bash syntax validation. Disposable command
fixtures verify both exit0 and exit9 and all eight copied report files.
The complete native local entry uses the same accepted temporary placement;
final-head CI supplies the real workflow receiving witness. These command
fixtures establish plumbing, not product behavior or mutation kills.

The repaired MCP control retains native request counting and ignores only the
refusal decision. The unchanged receiving property rejects the third discovery
at `MCP discovery admission` under `bounded admission`. The broader removal of
the entire call timed out locally, and is not credited as a kill. The strict
control now targets the defense decision directly, with the same history,
model, checkpoint and limits. Native evidence is
`/private/tmp/blygger-pr215-mcp-neighbor-control.log`.

The exact strict MCP command also completes successfully in
`/private/tmp/blygger-pr215-mcp-refusal-final.log`. Every repaired auth control
now has a native receiving verdict: the original seven CI failures and the
additional type-invalid controls found by preflight. The two multi-file
controls retain their intact manual RED experiments beside authored witnesses.
No timeout is included in those verdicts.

The final local reader entry's membership phase passes all128 checks twice
and all44 selected operation candidates (16 law kills,27 compiler-invalid,
one permitted message choice), with zero gaps or nondeterminism. Its native
report is `blygger-pr215-reader-final/membership`, summaryf026838b9f3a.
The first complete nine-file reader baseline passes622 checks; the remaining
reader-control phase and final-head CI are separate required results.


## CI follow-up: cursor fixture positions

Run46543555000 on0edfefd completed all44 membership candidates with zero
gaps, but its stability gate found one varying calibration trace. Both clean
baselines passed. This was not a green gate. The old-trigger renamed-member
calibration recorded either an exact or shifted stale page while rejecting
both for missing expiry.

`nowIso` has second precision, and fixture IDs are random. A native receiving
probe placed the newly dangling member on either side of the first-page cut:
`z-hidden` gave expired=false/exact=true; `a-hidden` gave
expired=false/exact=false. The input order was not part of the history.

Restricted cursor histories now cross every existing event with explicit
hidden-member placement before and after the cut. Visible memberships retain
timestamp ties and random IDs. Membership times are set before acquisition,
so wall time cannot select the placement. The original ten events and both
owner-lens histories remain:12 histories become22. All four old-trigger
calibrations run at both positions, so five calibrations become nine. The
model, expiry promise, exact-page comparison and runtime limits are unchanged.

Focused native GREENb90f7e8909fb passes32 checks twice with zero
nondeterminism, two authored law kills and no compiler rejections, permitted
variations or gaps. Type checks, oracle lint and registry accounting pass.
The complete reader entry and final CI still supply the wider receiving gate.
The following SHA-256 supersedes only the earlier private-scope fixture bytes:

```text
97b395818e2c4509bed872e51b62aa3232d926d84ce80fc477470ab4fc98b39d  test/private-scope.oracle.test.ts
```

## Complete reader gate: receiving owner and note control

Run46552614490 on9f0da49 passed the other42 checks. Its membership
phase6145212bbfe4 passed142 checks twice and all44 candidates:16 law
kills,27 compiler-invalid programs and one permitted message choice. No gap
or nondeterminism remained in that operation campaign.

The authored phase15e317499e2e passed644 checks twice in nine files, but
its51 controls produced49 law kills, one compiler rejection and one survivor.
This was a failed gate. `reader-orphans-in-raw` missed its existing receiving
owner, `reading-owner-work.oracle.test.ts`, in the gate's file list. That
oracle places orphan imports before held imports and compares the completed
Raw HTTP page with independently predicted held identities. The complete file
now joins the nine existing files; none of their histories or checks changes.

`reader-current-fallback-note-missing` omitted a required `FeedVersion.note`
and failed TypeScript before a law could judge its runtime result. Its fixture
now casts that same omitted-field object through `unknown` to `FeedVersion`.
The cast erases at runtime: the field remains absent. The unchanged note
model predicts explicit nulls and rejects the returned undefined note.
Production, the API contract, all51 controls and their strict law-kill
requirement remain unchanged.

Focused native run31d9b196a8ab passes32 checks twice in both complete
owning files. Both controls receive registered law kills, with zero compiler
rejections, allowed variations, gaps or nondeterminism. Evidence is
`/private/tmp/blygger-pr215-gate-owners-controls-native.log`; the earlier
outside-temp-tree attempt failed capture setup and supplies no oracle result.
Type checks, lint and registry accounting pass. A fresh independent reviewer
confirmed both receiving paths and the cast's runtime fault. The full
ten-file reader gate and final-head CI remain separate required results.

## Complete CI: workflow reach and reader execution time

Run46559492223 onf5df661 passed39 checks. Its reader job reached the
one-hour outer limit after both649-check ten-file baselines passed, with
zero nondeterminism. The complete membership phase passed; the51-control
phase had not finished. Cancellation is not a completed gate or a law kill.
The reader job now allows90 minutes. Candidate selection, ten owning files,
two contexts, seeds, assertions and individual execution limits are unchanged.

The formatting failure came from reach metadata. `workflowStates` counted a
tracker-fragment boundary in an `invalidTyped` action's unused raw URL. That
action submits invalid text instead. A first-failure diagnostic with seed
`-1055638432` exposed the undeclared state in22.1 seconds. Normal shrinking
had obscured it behind a120-second timeout. A temporary300-second diagnostic
also timed out and was reverted. Neither timeout is an oracle law kill.

Reach now follows clipboard insertion, denied fallback or intercepted paste.
It uses the typed URL when a modeled sheet supplies the target. Ignored
targets and native caret paste do not claim cleanup. The expected-value model,
input grammar, public comparisons, default timeout and shrinking are unchanged.
The declared state catalogue is identical before and after this correction.

Eight fixed receiving histories cover five ignored target kinds, synthetic
and native caret paste, and a typed clipboard fallback. They remain separate
from the examples that declare states. Old-predicate runc0b5cfdba8d2 fails
five reach validations and passes three neighboring histories. This is an
oracle metadata failure, not a product-law RED. The failing seed joins the
original fixed seed; all25 runs and the fresh lane remain.

The corrected complete native file passes its first258-check baseline.
Its generated campaigns complete in41.5,37.5 and34.7 seconds, including
the formerly timed-out seed, with the original timeout. The repeat and
authored typed-target control are separate pending results. Evidence is
`/private/tmp/blygger-pr215-workflow-reach-green.log`. Types, lint and registry
accounting pass. A fresh independent reviewer confirmed the receiving paths
and the reach correction. Linux two-CPU CI remains the host-specific gate.

The design-grammar review preserves the same source, caret, feedback, sheet
and paste observations. Reusing modeled interception and sheet facts avoids
duplicating target-selection rules. A kind-only whitelist misses caret paste
and fallback targets; a new target-model abstraction adds an unnecessary
refactor. No product decision or law changes. The branch-heavy existing
action model warranted this review even though its rules remain unchanged.

ORC-001–007,009,012,013,015 and016 retain the existing law, grammar,
independent model, native receiver, comparisons and calibration checks, with
the added seed and fixed histories. ORC-008 has no model-state change.
ORC-010 retains driver cleanup and distinguishes timeout and metadata errors
from law rejection; general framework cancellation behavior is not repaired
here. ORC-011 has no new shared semantic fault to distinguish. ORC-014 keeps
local Chromium and the required Linux host evidence separate. No filter,
history, freedom, assertion or original execution budget was removed.

```text
4b57ba74cd20f2e34fc2ab21669e363470cf949f94375b369aa41a84c64001fd  test-ui/editor-oracles/workflow-model-oracle.ts
076a6f01422f66c440cf4e6eac4450d0735423bc7b7fe65628ac129c0355d5da  test-ui/editor-workflows.oracle.test.ts
```

## Complete proof-data validation and allowed strings

The source-title contract permits every string when no stored name exists,
including empty. The proof declaration therefore supports `string` beside
`nonempty-string`. It still requires an own JSON field, a bound path/domain
certificate, fixed remaining observations and exact matcher evidence. An
empty value is not a waiver for a missing field or a nonstring value.

Independent review reproduced a separate classifier defect: a truthy malformed
baseline raw digest could obtain accepted-variation evidence. The candidate
digest was validated, but the baseline needed only to be nonempty. The extended
shared oracle rejects the unchanged helper in three checks; 370 neighbors
pass. The digest-only fix passes all 373. Both sides now have constructed
missing/malformed raw-digest cases.

The expanded grammar also carries null prototypes and signed zero through
normalization. JSON.stringify alone cannot establish that preservation. Raw
input snapshots do not invoke accessors, and classifier hashes use the actual
lossless codec. Own-field and prefix-overlap controls include inherited paths,
boxed names, numeric/empty keys and both ancestor orders. Throwing record
reads are unsupported fault inputs; general proxy behavior remains outside
this finite experiment.

Certificate structure now has one closed Zod schema, using the repository's
existing dependency. Schema creation stays inside the validator's fail-closed
try/catch. The copy runs only after the lossless codec rejects holes, accessors,
cycles and custom prototypes. Replacing an accepted field with null rejects
subsequent overlapping paths through the same own-field/string checks. Original
choices and declarations remain in the certificate. No exact placeholder or
codec spelling becomes an API promise.

The unchanged strengthened oracle passes on the prior helpers with only the
digest fix and on the schema/copy repair. A fresh independent reviewer found
matching admission for 76 certificate variants and verified the important
prototype, signed-zero, unsupported-data and empty-string neighbors. The
review found no new concrete defect in the final frozen helper.

Final repository receipt 5c88147135fa passes 397 checks twice and on final
recheck, with zero nondeterminism. All313 generated candidates and seven
authored controls finish:319 registered law kills, one recognized encoding
alternative, zero compiler rejections, gaps or unowned candidates. The
alternative swaps the ordinary/null-prototype tags; it keeps their distinction
while changing only recorded strings whose exact encoding is free. It is not
a law kill. The cycle-guard controls receive the framework's work-bound law
under a loose 10x site-evaluation ratio. This makes no wall-clock, memory,
production billing or general CPU claim.

All prior proof controls remain. The path-unbinding control now attacks the
schema comparison instead of a removed samePath call. New controls restore
truthy digest admission, a JSON round-trip clone, and truncation of an undeclared
long value. All111 shared Node/reader fixtures have one exact source match.
The two proof sources join the existing Studio mutation roster, so their
operators and controls run in CI's second Studio shard. No new test file,
package, lowered run count, weaker assertion or removed seed is introduced.

```text
4686522cc6a541db7f8a1a30746ba0c11a4d93e08a2ef558cdf061635012477e  scripts/oracle-gaps/allowed-evidence.mjs
c9e409781d1686c5db93d2ded1e6136a1e1a4f90e31e11618908db0edad0b081  scripts/oracle-gaps/allowed-observations.mjs
cc6ac73f297ceb4710a7acad8669ba8eeea9672b8df9db1c55214a2514928467  test-oracles/allowed-evidence.oracle.test.ts
6c595b2a900e4ef83cac7367d593948f73e1c7ff520c757e5e2f588a0dd921c8  test-oracles/allowed-observations.oracle.test.ts
```
