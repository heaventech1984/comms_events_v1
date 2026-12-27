import { tidyPlaceName } from "../place";
import { scrapeUrlAllowed, validatePublicImportUrl, GAS_STREET_CALENDAR_URL, KINGS_CHURCH_ICAL_URL } from "./allowlist";
import { inferCategory, TYPE_REVIEW_NOTE, TYPE_WEAK_NOTE } from "./categorise";
import { withOwnPageClock } from "./detail-time";
import { inferTags } from "../tags";
import { FETCH_BODY_MAX, URL_EVENT_CAP } from "./harvest";
import { filterLocalEvents, parseScrapeRadiusMiles } from "./geo";
import { parseIcsEvents } from "./ics";
import { eventsFromJsonLd, extractJsonLdScripts } from "./jsonld";
import { discoverCalendarLinks, eventsFromMicrodata } from "./microdata";
import { eventsFromMslHtml } from "./msl";
import { robotsPathDisallowed } from "./robots";
import type { ScrapedEvent } from "./types";

export const SCRAPE_USER_AGENT = "GatherBirmingham/1.0 (community-events; +https://commseventsv1-production.up.railway.app)";
const FETCH_MS = 15000;
/** Default pause between Priority URL fetches — keep Eventbrite / Meetup from 429-ing. */
const GAP_MS = Number(process.env.SCRAPE_PAUSE_MS ?? "1500") || 1500;

export type SourceResult = {
  url: string;
  label?: string;
  ok: boolean;
  eventCount: number;
  error?: string;
};

export type LiveHarvest = {
  events: ScrapedEvent[];
  sources: SourceResult[];
  /** Rows removed by Birmingham / West Midlands geo filter. */
  droppedGeo: number;
  dropped: ScrapedEvent[];
};

export type FetchLike = (input: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

const GAS_STREET_DETAIL_CAP = 20;

/** Discover same-host detail pages only from Gas Street's upcoming event list. */
export function discoverGasStreetEventUrls(html: string, pageUrl: string): string[] {
  let base: URL;
  try { base = new URL(pageUrl); } catch { return []; }
  if (base.origin !== "https://gasstreet.church" || !/^\/fullcalendar\/?$/.test(base.pathname)) return [];
  const upcoming = /<[^>]*class=["'][^"']*\beventlist--upcoming\b[^"']*["'][^>]*>/i.exec(html);
  if (!upcoming) return [];
  const start = upcoming.index + upcoming[0].length;
  const rest = html.slice(start);
  const past = /<[^>]*class=["'][^"']*\beventlist--past\b[^"']*["'][^>]*>/i.exec(rest);
  const section = past ? rest.slice(0, past.index) : rest;
  const found = new Set<string>();
  const links = /<a\b[^>]*\bhref\s*=\s*(["'])(.*?)\1[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = links.exec(section)) && found.size < GAS_STREET_DETAIL_CAP) {
    try {
      const url = new URL(match[2]!, base);
      if (url.origin !== base.origin || url.search || url.hash || !/^\/fullcalendar\/[A-Za-z0-9-]+\/?$/.test(url.pathname)) continue;
      found.add(url.toString());
    } catch { /* Ignore malformed links. */ }
  }
  return [...found];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isEventbriteHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^www\./, "");
  return h === "eventbrite.co.uk" || h === "eventbrite.com";
}

/** Meetup search feeds historically checked the /find/ path, not its filter query. */
function robotsTarget(url: URL): URL {
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host === "meetup.com" && /^\/find\/?$/.test(url.pathname) && url.searchParams.has("keywords")) {
    return new URL(url.pathname, url.origin);
  }
  return url;
}

function retryAfterMs(header: string | null, fallbackMs: number): number {
  if (!header) return fallbackMs;
  const asInt = Number(header);
  if (Number.isFinite(asInt) && asInt >= 0) return Math.min(asInt * 1000, 60_000);
  const when = Date.parse(header);
  if (Number.isFinite(when)) return Math.min(Math.max(0, when - Date.now()), 60_000);
  return fallbackMs;
}

const PAGE_ACCEPT = "text/calendar, application/ld+json, application/json, text/html;q=0.5";
/** robots.txt is plain text. Some hosts answer 406 when Accept does not name that type. */
const ROBOTS_ACCEPT = "text/plain";

async function timedFetch(
  fetchFn: FetchLike,
  url: string,
  accept = PAGE_ACCEPT
): Promise<{ ok: boolean; status: number; contentType: string; body: string; retryAfter: string | null; cloudflareChallenge: boolean }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_MS);
  try {
    const response = await fetchFn(url, {
      headers: { "User-Agent": SCRAPE_USER_AGENT, Accept: accept },
      signal: ctrl.signal
    });
    const body = await response.text();
    return {
      ok: response.ok,
      status: response.status,
      contentType: response.headers.get("content-type") ?? "",
      body,
      retryAfter: response.headers.get("retry-after"),
      cloudflareChallenge: response.headers.get("cf-mitigated")?.toLowerCase() === "challenge"
    };
  } finally {
    clearTimeout(timer);
  }
}

export function decorateScrapedEvents(events: ScrapedEvent[], pageUrl: string): ScrapedEvent[] {
  let host = "";
  try {
    host = new URL(pageUrl).hostname;
  } catch {
    host = "";
  }
  return events.map((event) => {
    const inferred = inferCategory({
      host,
      title: event.title,
      organisationName: event.organisationName,
      pageUrl
    });
    const sourceLine = `Source feed: ${pageUrl}`;
    const reviewNote =
      inferred.strength === "none" ? TYPE_REVIEW_NOTE : inferred.strength === "weak" ? TYPE_WEAK_NOTE : null;
    const baseNotes = reviewNote ? [reviewNote, event.notes].filter(Boolean).join("\n\n") : event.notes;
    const notes = [baseNotes, sourceLine].filter(Boolean).join("\n\n");
    const tags = inferTags({
      host,
      externalUrl: event.externalUrl,
      title: event.title,
      organisationName: event.organisationName,
      notes,
      online: event.online
    });
    return {
      ...event,
      category: inferred.category,
      tags,
      placeName: tidyPlaceName(event.placeName),
      notes,
      fetchedFrom: event.fetchedFrom ?? pageUrl,
      // Strong skips the later flag. Weak and unknown stay flagged. The card still only has Approve and Discard.
      needsTypeReview: inferred.strength !== "strong"
    };
  });
}

export function parseScrapedBody(
  url: string,
  contentType: string,
  body: string,
  options: { fallbackOrganisation?: boolean } = {}
): ScrapedEvent[] {
  const lower = contentType.toLowerCase();
  const path = (() => {
    try {
      return new URL(url).pathname.toLowerCase();
    } catch {
      return "";
    }
  })();
  if (lower.includes("text/calendar") || path.endsWith(".ics") || body.includes("BEGIN:VEVENT")) {
    return parseIcsEvents(body, url, options);
  }
  if (lower.includes("ld+json") || lower.includes("application/json")) {
    try {
      return eventsFromJsonLd(JSON.parse(body), url, options);
    } catch {
      return [];
    }
  }
  const fromScripts = extractJsonLdScripts(body).flatMap((block) => eventsFromJsonLd(block, url, options));
  if (fromScripts.length) return withOwnPageClock(fromScripts, url, body);
  const micro = eventsFromMicrodata(body, url, options);
  if (micro.length) return withOwnPageClock(micro, url, body);
  return withOwnPageClock(eventsFromMslHtml(body, url, options), url, body);
}

/**
 * Fetches admin Priority URLs only. One URL failing does not fail the harvest.
 * HTML pages may discover same-host `.ics` links and fetch those too.
 * Set SCRAPE_LIVE=0 to skip the network (fixtures still run).
 */
export async function fetchLiveEvents(
  urls: string[],
  opts: { fetchFn?: FetchLike; pauseMs?: number; radiusMiles?: number; publicSingleUrl?: boolean } = {}
): Promise<LiveHarvest> {
  if (urls.length === 0 || process.env.SCRAPE_LIVE === "0") {
    return { events: [], sources: [], droppedGeo: 0, dropped: [] };
  }
  const fetchFn = opts.fetchFn ?? (globalThis.fetch as FetchLike);
  const pause = opts.pauseMs ?? GAP_MS;
  const robotsCache = new Map<string, { body: string; error?: string }>();
  const sources: SourceResult[] = [];
  const events: ScrapedEvent[] = [];
  const fetchedIcs = new Set<string>();
  /** After Eventbrite HTTP 405, skip remaining EB URLs this run (bad IP / WAF). */
  let eventbriteSoftFailed = false;

  async function robotsOk(url: URL): Promise<{ body: string; error?: string }> {
    const origin = url.origin;
    if (!robotsCache.has(origin)) {
      try {
        const robots = await timedFetch(fetchFn, `${origin}/robots.txt`, ROBOTS_ACCEPT);
        if (robots.cloudflareChallenge) {
          robotsCache.set(origin, { body: "", error: "Cloudflare blocked access to robots.txt. Use an official iCal feed or add the event manually." });
        } else if (robots.status === 404 || robots.status === 410) {
          robotsCache.set(origin, { body: "" });
        } else if (!robots.ok) {
          robotsCache.set(origin, { body: "", error: `robots.txt returned HTTP ${robots.status}; Gather stopped without fetching the page.` });
        } else {
          robotsCache.set(origin, { body: robots.body });
        }
      } catch (error) {
        const aborted = error instanceof Error && error.name === "AbortError";
        robotsCache.set(origin, {
          body: "",
          error: aborted
            ? "Timed out while checking robots.txt. Try again or add the event manually."
            : "Could not connect to robots.txt. Check the URL or try again."
        });
      }
      if (pause) await sleep(pause);
    }
    return robotsCache.get(origin) ?? { body: "", error: "Could not check robots.txt." };
  }

  for (const raw of urls) {
    const allowed = opts.publicSingleUrl ? validatePublicImportUrl(raw) : scrapeUrlAllowed(raw);
    if (!allowed.ok) {
      sources.push({ url: raw, ok: false, eventCount: 0, error: allowed.reason });
      continue;
    }
    const { url } = allowed;
    if (eventbriteSoftFailed && isEventbriteHost(url.hostname)) {
      sources.push({
        url: raw,
        ok: false,
        eventCount: 0,
        error: "Skipped: Eventbrite soft-failed earlier this run (HTTP 405)."
      });
      continue;
    }
    try {
      const robots = await robotsOk(url);
      if (robots.error) {
        sources.push({ url: raw, ok: false, eventCount: 0, error: robots.error });
        continue;
      }
      if (robots.body && robotsPathDisallowed(robots.body, robotsTarget(url))) {
        sources.push({
          url: raw,
          ok: false,
          eventCount: 0,
          error: "robots.txt disallows this page. Try the site's direct iCal (.ics) feed or add the event manually."
        });
        continue;
      }
      let page = await timedFetch(fetchFn, url.toString());
      if (!page.ok && page.status === 429) {
        const wait = retryAfterMs(page.retryAfter, Math.max(pause, 3000));
        await sleep(wait);
        page = await timedFetch(fetchFn, url.toString());
      }
      if (!page.ok) {
        if (page.status === 405 && isEventbriteHost(url.hostname)) {
          eventbriteSoftFailed = true;
          sources.push({
            url: raw,
            ok: false,
            eventCount: 0,
            error: "HTTP 405 — Eventbrite soft-fail; further Eventbrite URLs skipped this run."
          });
        } else {
          const error = page.cloudflareChallenge
            ? "The site presented a Cloudflare browser challenge. Use an official iCal feed or add the event manually."
            : `The event page returned HTTP ${page.status}.`;
          sources.push({ url: raw, ok: false, eventCount: 0, error });
        }
      } else if (page.body.length > FETCH_BODY_MAX) {
        sources.push({ url: raw, ok: false, eventCount: 0, error: "Response too large." });
      } else {
        let parsed = decorateScrapedEvents(
          parseScrapedBody(url.toString(), page.contentType, page.body, { fallbackOrganisation: !opts.publicSingleUrl }),
          url.toString()
        );
        if (url.toString() === KINGS_CHURCH_ICAL_URL) parsed = parsed.filter((event) => event.endsAt > new Date());

        // Follow same-host calendar links when the HTML page itself had no events.
        const lowerType = page.contentType.toLowerCase();
        const isHtml = lowerType.includes("text/html") || /<html[\s>]/i.test(page.body);
        if (!parsed.length && isHtml) {
          for (const icsUrl of discoverCalendarLinks(page.body, url.toString())) {
            if (fetchedIcs.has(icsUrl)) continue;
            const icsAllowed = opts.publicSingleUrl ? validatePublicImportUrl(icsUrl) : scrapeUrlAllowed(icsUrl);
            if (!icsAllowed.ok) continue;
            const icsRobots = await robotsOk(icsAllowed.url);
            if (icsRobots.error) continue;
            if (icsRobots.body && robotsPathDisallowed(icsRobots.body, icsAllowed.url)) continue;
            fetchedIcs.add(icsUrl);
            if (pause) await sleep(pause);
            try {
              const icsPage = await timedFetch(fetchFn, icsAllowed.url.toString());
              if (!icsPage.ok || icsPage.body.length > FETCH_BODY_MAX) continue;
              const fromIcs = decorateScrapedEvents(
                parseScrapedBody(icsAllowed.url.toString(), icsPage.contentType, icsPage.body, { fallbackOrganisation: !opts.publicSingleUrl }),
                url.toString()
              );
              parsed = [...parsed, ...fromIcs];
            } catch {
              // One ICS miss should not fail the Priority URL.
            }
          }
        }

        if (url.toString() === GAS_STREET_CALENDAR_URL && isHtml) {
          for (const detailUrl of discoverGasStreetEventUrls(page.body, url.toString())) {
            const detailAllowed = scrapeUrlAllowed(detailUrl);
            if (!detailAllowed.ok) continue;
            const detailRobots = await robotsOk(detailAllowed.url);
            if (detailRobots.error || (detailRobots.body && robotsPathDisallowed(detailRobots.body, detailAllowed.url))) continue;
            if (pause) await sleep(pause);
            try {
              const detailPage = await timedFetch(fetchFn, detailAllowed.url.toString());
              if (!detailPage.ok || detailPage.body.length > FETCH_BODY_MAX) continue;
              const detailEvents = decorateScrapedEvents(
                parseScrapedBody(detailAllowed.url.toString(), detailPage.contentType, detailPage.body, { fallbackOrganisation: true }),
                detailAllowed.url.toString()
              ).filter((event) => event.endsAt > new Date());
              parsed.push(...detailEvents);
            } catch { /* One event page miss should not fail the calendar source. */ }
          }
        }

        parsed = parsed.slice(0, URL_EVENT_CAP);
        events.push(...parsed);
        sources.push({
          url: raw,
          ok: true,
          eventCount: parsed.length,
          error: parsed.length ? undefined : "No calendar events in this response."
        });
      }
    } catch (error) {
      const aborted = error instanceof Error && error.name === "AbortError";
      sources.push({
        url: raw,
        ok: false,
        eventCount: 0,
        error: aborted ? "Timed out." : "Could not fetch this URL."
      });
    }
    if (pause) await sleep(pause);
  }

  const local = filterLocalEvents(events, parseScrapeRadiusMiles(opts.radiusMiles));
  return { events: local.kept, sources, droppedGeo: local.droppedGeo, dropped: local.dropped };
}
