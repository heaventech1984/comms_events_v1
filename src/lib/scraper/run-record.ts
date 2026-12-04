import { canonicalEventbriteUrl } from "./eventbrite-search";
import { frozenDiscoveryUrls } from "./discovery-pack";
import type { SourceResult } from "./live-adapter";

/** Why a listing was kept as new, or left out of the calendar. */
export type ListingOutcome = "new" | "outside-miles" | "near-duplicate" | "type-off" | "edited";

export type ListingNote = {
  title: string;
  startsAt: string;
  url: string | null;
  host: string;
  outcome: ListingOutcome;
};

export type FeedPage = {
  url: string;
  error: string;
  kind: "failed" | "empty";
};

export type FeedSite = {
  host: string;
  failed: number;
  empty: number;
  issue: string;
  nextStep: string;
  pages: FeedPage[];
};

const LISTING_CAP = 2000;

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function listingNote(
  event: { title: string; startsAt: Date; externalUrl?: string | null; fetchedFrom?: string | null },
  outcome: ListingOutcome
): ListingNote {
  const url = event.externalUrl || event.fetchedFrom || null;
  return {
    title: event.title.slice(0, 180),
    startsAt: event.startsAt.toISOString(),
    url: url ? url.slice(0, 300) : null,
    host: hostOf(event.fetchedFrom || event.externalUrl || ""),
    outcome
  };
}

/** Old runs stored a bare list of feeds. New runs store feeds and listing names together. */
export function encodeRunRecord(feeds: SourceResult[], listings: ListingNote[]): string {
  return JSON.stringify({ feeds, listings: listings.slice(0, LISTING_CAP) });
}

export function parseRunRecord(raw: string | null | undefined): {
  feeds: SourceResult[];
  listings: ListingNote[];
  namesKept: boolean;
} {
  try {
    const parsed = JSON.parse(raw || "[]") as unknown;
    if (Array.isArray(parsed)) return { feeds: parsed as SourceResult[], listings: [], namesKept: false };
    if (parsed && typeof parsed === "object" && Array.isArray((parsed as { feeds?: unknown }).feeds)) {
      const record = parsed as { feeds: SourceResult[]; listings?: ListingNote[] };
      return {
        feeds: record.feeds,
        listings: Array.isArray(record.listings) ? record.listings : [],
        namesKept: true
      };
    }
  } catch {
    /* empty */
  }
  return { feeds: [], listings: [], namesKept: false };
}

export function nextStepFor(error: string): string {
  const text = error.toLowerCase();
  if (text.includes("405")) {
    return "The site is blocking this fetch. Leave the page, or take it off the scraper list if it keeps failing.";
  }
  if (text.includes("406") || text.includes("robots.txt returned")) {
    return "The robots note refused the visit. Run again. If it still refuses, take the page off the list.";
  }
  if (text.includes("disallow")) {
    return "The robots note disallows that path. Use the site's calendar file, or add the event by hand.";
  }
  if (text.includes("cloudflare")) {
    return "The site asked for a browser check. Use its calendar file, or add the event by hand.";
  }
  if (text.includes("404")) return "That page has gone. Take the address off the scraper list.";
  if (text.includes("no calendar")) {
    return "The page loaded and had no listings. If the next run is empty too, take it off the list.";
  }
  if (text.includes("timed out") || text.includes("timeout")) {
    return "The request timed out. Run it once more before removing the page.";
  }
  if (text.includes("too large")) {
    return "The page was larger than Gather will read. Use a smaller calendar file, or take it off the list.";
  }
  return "This page did not return events. If the next run fails the same way, take it off the scraper list.";
}

/** Pages the next run still fetches, plus event links from the latest Brave search. */
export function watchedFeedUrls(
  runs: { startedAt: Date; sourceResults?: string | null }[],
  extraUrls: string[] = []
): Set<string> {
  const watched = new Set<string>();
  for (const url of [...frozenDiscoveryUrls(), ...extraUrls]) watched.add(url.toLowerCase());
  const newest = [...runs].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0];
  if (!newest) return watched;
  for (const feed of parseRunRecord(newest.sourceResults).feeds) {
    const canonical = canonicalEventbriteUrl(feed.url);
    if (!canonical) continue;
    watched.add(canonical.toLowerCase());
    watched.add(feed.url.toLowerCase());
  }
  return watched;
}

function feedStillWatched(url: string, watched: Set<string>): boolean {
  if (watched.has(url.toLowerCase())) return true;
  const canonical = canonicalEventbriteUrl(url);
  return canonical ? watched.has(canonical.toLowerCase()) : false;
}

/** Latest result for each page, then one row per site that failed or came back empty. */
export function feedSiteReport(
  runs: { startedAt: Date; sourceResults?: string | null }[],
  watched?: Set<string>
): FeedSite[] {
  const ordered = [...runs].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  const seen = new Set<string>();
  const pages: { host: string; url: string; kind: "failed" | "empty"; error: string }[] = [];
  for (const run of ordered) {
    for (const feed of parseRunRecord(run.sourceResults).feeds) {
      if (!feed?.url || seen.has(feed.url)) continue;
      if (watched && !feedStillWatched(feed.url, watched)) continue;
      seen.add(feed.url);
      const empty = feed.ok && feed.eventCount === 0;
      const failed = !feed.ok;
      if (!empty && !failed) continue;
      pages.push({
        host: hostOf(feed.url),
        url: feed.url,
        kind: failed ? "failed" : "empty",
        error: feed.error || (empty ? "No calendar events in this response." : "This page failed.")
      });
    }
  }
  const byHost = new Map<string, FeedSite>();
  for (const page of pages) {
    const site = byHost.get(page.host) ?? {
      host: page.host,
      failed: 0,
      empty: 0,
      issue: page.error,
      nextStep: nextStepFor(page.error),
      pages: []
    };
    if (page.kind === "failed") site.failed += 1;
    else site.empty += 1;
    if (page.kind === "failed" && site.failed === 1) {
      site.issue = page.error;
      site.nextStep = nextStepFor(page.error);
    }
    site.pages.push({ url: page.url, error: page.error, kind: page.kind });
    byHost.set(page.host, site);
  }
  return [...byHost.values()].sort((a, b) => b.failed - a.failed || b.empty - a.empty || a.host.localeCompare(b.host));
}
