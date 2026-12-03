export type ScrapeAction = "create" | "update" | "skip-discarded" | "skip-human-edited";

export function scrapeDecision(
  existingStatus: string | null | undefined,
  _orgStatus: string,
  opts: { humanEditedAt?: Date | null; needsTypeReview?: boolean; forcePending?: boolean } = {}
): { action: ScrapeAction; status?: "PENDING" | "PUBLISHED" | "DISCARDED" } {
  if (existingStatus === "DISCARDED") return { action: "skip-discarded" };
  if (opts.humanEditedAt) return { action: "skip-human-edited" };
  if (existingStatus) return { action: "update" };
  // A new listing always waits in Pending. Organisation whitelist and blacklist are no longer applied.
  return { action: "create", status: "PENDING" };
}

export function isUpdatedScrapedRow(createdAt: Date, updatedAt: Date): boolean {
  return updatedAt.getTime() - createdAt.getTime() > 5000;
}
