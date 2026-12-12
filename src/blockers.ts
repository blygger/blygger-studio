// A blocked quote is editorial work, not a failure (blygger-spec
// docs/quote-refresh-plan.md §9.2): each has exactly one class, shown on the
// Updates list and carried by the editorial queue. Browser-safe: the Updates
// page classifies too, so nothing here may import server code.


export const BLOCKER_CLASSES = ["source-withdrawn", "source-gone", "passage-removed", "ambiguous-source"] as const;
export type BlockerClass = (typeof BLOCKER_CLASSES)[number];

/** A class as the studio names it. */
export const BLOCKER_LABEL: Record<BlockerClass, string> = {
  "source-withdrawn": "source withdrawn",
  "source-gone": "source gone",
  "passage-removed": "quoted passage removed",
  "ambiguous-source": "ambiguous source",
};

/**
 * The class of a blocking quote. Withdrawal is read from `resolveTarget`'s
 * reasons for an own item ("item is withdrawn") and an import ("source
 * withdrawn by origin"); an ambiguous id is its own class; any other failure
 * to resolve means the source is no longer held.
 */
export function blockerClass(q: { status: string; reason?: string }): BlockerClass {
  // A withdrawn source whose retained pin lacks the passage is a withdrawal (freshness.ts).
  if (q.status === "passage-missing") return /^source withdrawn/.test(q.reason ?? "") ? "source-withdrawn" : "passage-removed";
  if (/^ambiguous id/.test(q.reason ?? "")) return "ambiguous-source";
  if (/withdrawn/.test(q.reason ?? "")) return "source-withdrawn";
  return "source-gone";
}
