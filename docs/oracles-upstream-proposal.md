# Move the local Oracle runner extensions upstream

Tracking issue: https://github.com/TanStack/oracles/issues/453

Blygger Studio's Oracles 0.0.7 upgrade retains three local runner patches.
They change runner behavior, rather than Blygger product behavior. They should
become framework features so adopters do not need to patch dependency files.
Checked against TanStack/oracles main `ef99779` on 2026-12-11: none of these
three extensions is present there. Open upstream PRs already cover parts of the
work, so extend them rather than open competing implementations:

- [#221](https://github.com/TanStack/oracles/pull/221) adds baseline-only runs,
  but deliberately runs one pass. Studio requires two passes and per-pass
  evidence. [#230](https://github.com/TanStack/oracles/pull/230) is a stacked
  extension for missing owns entries. Neither provides Studio's fixture hooks.
- [#277](https://github.com/TanStack/oracles/pull/277) proposes `notAllowed` and
  explicit freedoms. It explicitly leaves the gap classification to a follow-up;
  align the local allowance evidence with that API.
- [#291](https://github.com/TanStack/oracles/pull/291) reports static
  suspected-invalid evidence while keeping the gap open. This differs from
  compiler-invalid evidence against the adopter's actual TypeScript project.
- No scheduling PR appeared in the current open-PR inventory.

The laws below are proposals for framework maintainers to approve, not adopted
framework promises. Existing Studio laws and their budgets stay unchanged.

## Classification evidence

`scripts/oracle-classifications.patch` and the helpers under
`scripts/oracle-gaps/` add two results, separate from oracle kills:

- `compile-invalid`: materialize the original mutation and compare diagnostics
  with the adopter's own TypeScript project. A new compiler diagnostic is
  validity evidence, never an oracle kill. Validation runs in a worker thread.
- `allowed`: record the complete raw observation and an explicit allowed domain,
  while binding every remaining observation and assertion operand/flag. Different
  wording of a nonempty human error message may be permitted; a changed status,
  stable error code, or empty message must still fail.

Potential laws:

1. For every mutation classified compiler-invalid, the uninstrumented changed
   program introduces a diagnostic absent from the unchanged project, using the
   project's compiler and config; that result contributes zero oracle kills.
2. For every accepted variation, its only observable differences lie within an
   explicitly declared domain, and all other recorded observations and assertion
   semantics agree. Unsupported evidence cannot justify acceptance.

Authority: Studio's existing classification contract and controls in
`docs/oracle-classifications-190.md`, `test-ui/classification-patch.test.ts`,
`test-oracles/mutant-types.oracle.test.ts`, and the classification oracles.
Upstream needs its own independent models, rejection calibrations, and replayable
histories; copying the implementation and its tests alone is insufficient.

## Baseline reports and application fixtures

`scripts/formatting-baseline-runner.patch` derives a separate runner that executes
two unmutated passes, emits per-pass counts and capture digests, and labels its
report `baseline-only` with mutation audit `not-run`. It refuses mutation
selectors and inherited replay/budget narrowing. It also supports per-file
application fixture acquisition/release and retains completed evidence if
cleanup fails. Scratch files stay under build/, and Vite loads config natively.

Potential laws:

3. For every baseline-only run, every selected oracle file runs twice at its
   declared budget, and its report cannot claim mutation coverage or gap closure.
4. For every acquired application fixture, release is attempted exactly once,
   including after a failed unit; completed unit evidence survives release failure.

Authority: `scripts/formatting-baseline-evidence.ts`,
`scripts/formatting-baseline-runner.ts`, their ordinary tests, and the formatting
baseline oracles. The broker's HTTP details are Studio-specific; upstream should
provide a small runtime lifecycle integration rather than bake in those details.

## Scheduling

`scripts/worker-oracle-dispatch.patch` is a tested optional artifact for
upstreaming. Routine wrappers do not apply it. A manual installation can replace
static file partitions with its shared queue, ordered by prior file duration
when available. Baseline derivation recognizes and reverses that installation.

Potential law:

5. For every pass and positive worker count, each selected file executes exactly
   once, and the pass joins all workers before the next pass starts. Duration
   estimates affect scheduling only, never selection or outcomes.

## How to retire the patches

Implement each approved contract oracle first in TanStack/oracles, publish a
release, then upgrade Studio and remove the corresponding patch, hash allowlists,
and derivation code. Keep this branch on 0.0.7 until that release is selected.
The Cloudflare capture bridge remains an adopter integration; the upgrade also
exposes a separate framework need for explicit runtime capabilities because
Workerd cannot mutate Node builtin namespaces or run Node child processes.

The 0.0.7 Worker integration also bridges guarded replay witnesses from
`dist/esm/oracle-replay-witness.js` to the exact host-selected temporary channel.
Workerd filesystem writes alone cannot supply the host CLI with that witness.

## Open classification policy: captured work

The current downstream certificate covers declared JSON choices and the rest of
the recorded public trace and ordinary assertions. It does not compare the
framework's captured call count. A direct helper probe with identical fixed
evidence and an allowed message change certifies a baseline of 10 calls and a changed program of 20 calls.
The existing oracle's bounded JSON/ordinary-assertion law does not settle whether
those instrumentation counts belong in an allowed-choice certificate.

Potential law 2 therefore needs a work-policy decision: require identical work
counts, forbid only increases, or retain output-only certification. Preserve the
current certificate policy in the 0.0.7 compatibility upgrade. Adopting a stronger
work contract and its oracle is separate upstream work. No work gap is claimed
closed by this proposal.
