import { encodeLossless, validAllowedChoices, validAllowedEvidence } from './allowed-evidence.mjs';
/** Accepted choices are explicit contract data, never a mutant allowlist.
 * Raw observations remain intact. Only a declared own JSON field can vary;
 * the complete remaining trace, captured work and all ordinary assertions must agree.
 */
const owns = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const routes = new Set(['fixed seed', 'fixed history', 'case']);
const domains = new Set(['nonempty-string', 'string']);
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
// encodeLossless has already rejected cycles, accessors, holes and custom
// prototypes before this clone runs. Keep null prototypes and signed zero.
function copyJson(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(copyJson);
  return Object.create(Object.getPrototypeOf(value), Object.fromEntries(
    Object.entries(value).map(([key, field]) => [key, { value: copyJson(field), enumerable: true, configurable: true }])));
}
/** Invalid declarations or rejected field values produce no certificate. */
export function normaliseAllowedObservation(value, declaration) {
  try {
    if (!declaration || typeof declaration.law !== 'string' || !declaration.law.trim() || typeof declaration.authority !== 'string' || !declaration.authority.trim() || !Array.isArray(declaration.fields) || !declaration.fields.length) return undefined;
    if (encodeLossless(value) === undefined) return undefined;
    const normalised = copyJson(value), fields = [];
    for (const field of declaration.fields) {
      if (!field || !domains.has(field.accepts) || !Array.isArray(field.path) || !field.path.length || field.path.some(key => typeof key !== 'string' || !key.length)) return undefined;
      const path = [...field.path];
      // Replacing an accepted string by null also makes repeated or
      // ancestor/descendant paths fail the own-field and string checks.
      let parent = normalised;
      for (const key of path.slice(0, -1)) {
        if (!owns(parent, key)) return undefined;
        parent = parent[key];
      }
      const key = path[path.length - 1];
      if (!owns(parent, key)) return undefined;
      const actual = parent[key];
      if (typeof actual !== 'string' || field.accepts === 'nonempty-string' && actual.length === 0) return undefined;
      fields.push({ path, accepts: field.accepts, value: actual });
      Object.defineProperty(parent, key, { value: null });
    }
    return { value: normalised, declaration: { law: declaration.law, authority: declaration.authority, fields: fields.map(({ path, accepts }) => ({ path, accepts })) }, choices: fields };
  } catch { return undefined; }
}
/** All changed rows need matching certificates, not merely a passing check. */
export function recogniseAllowedVariation(changedTests, rows, baseline) {
  if (!changedTests.length || changedTests.some(key => baseline.nondeterministic.has(key))) return undefined;
  // A certificate resolves the whole candidate, so unchanged-output rows
  // must preserve work too. Incomplete instrumentation is not equality proof.
  for (const [key, after] of rows) {
    const before = baseline.firstRows.get(key);
    const repeated = baseline.secondRows.get(key);
    if (before?.background === true && repeated?.background === true && after.background === true) continue;
    if (!before || !repeated || repeated.calls !== before.calls || !Number.isSafeInteger(before.calls) || before.calls < 0 ||
        before.calls !== after.calls) return undefined;
  }
  const evidence = [];
  for (const key of changedTests) {
    const before = baseline.firstRows.get(key), after = rows.get(key);
    if (!before || !after || before.state !== 'pass' || after.state !== 'pass' || !digest(before.observedExact) || before.observedExact === after.observedExact || before.hash !== after.hash || !digest(before.assertedExact) || before.assertedExact !== after.assertedExact || !before.allowedCount || before.allowedCount !== after.allowedCount || !before.allowedInvariant || before.allowedInvariant !== after.allowedInvariant || !validAllowedChoices(after.allowedChoices) || !validAllowedChoices(before.allowedChoices)) return undefined;
    evidence.push({ test: key, route: after.route, invariant: after.allowedInvariant, observed:after.observedExact, observations: after.allowedCount, choices: after.allowedChoices });
  }
  if (!evidence.some(row => routes.has(row.route)) || !validAllowedEvidence(evidence)) return undefined;
  return evidence;
}
