import { isHttpUrl } from "../security";

/**
 * Hosts an admin may point Priority URLs at. Anything else is recorded as an error and not fetched.
 * HTTPS calendar files must still be on this list — a `.ics` path is not a wildcard.
 */
export const ALLOWED_HOSTS = new Set([
  "birminghamcathedral.com",
  "www.birminghamcathedral.com",
  "carrslane.co.uk",
  "www.carrslane.co.uk",
  "birmingham.ac.uk",
  "www.birmingham.ac.uk",
  "bcu.ac.uk",
  "www.bcu.ac.uk",
  "bcusu.com",
  "www.bcusu.com",
  "iod.com",
  "www.iod.com",
  "greaterbirminghamchambers.com",
  "www.greaterbirminghamchambers.com",
  "birmingham.impacthub.net",
  "digbethdiningclub.com",
  "www.digbethdiningclub.com",
  "aston.ac.uk",
  "www.aston.ac.uk",
  "astonsu.com",
  "www.astonsu.com",
  "meetup.com",
  "www.meetup.com",
  "eventbrite.co.uk",
  "www.eventbrite.co.uk",
  "eventbrite.com",
  "www.eventbrite.com",
  "visitbirmingham.com",
  "www.visitbirmingham.com",
  "guildofstudents.com",
  "www.guildofstudents.com",
  "skiddle.com",
  "www.skiddle.com",
  "allevents.in",
  "www.allevents.in",
  "ticketmaster.co.uk",
  "www.ticketmaster.co.uk",
  "calendar.google.com",
  "outlook.office365.com",
  "cloud.churchsuite.com",
  "kingschurchbirmingham.churchsuite.com",
  "churchsuite.com",
  "gasstreet.church",
  "achurchnearyou.com",
  "www.achurchnearyou.com"
]);

/** A page we have checked: https, on the allowlist, and it returns real events. */
export const STARTER_PRIORITY_URL = "https://www.birminghamcathedral.com/whats-on/";

/** Query-free Birmingham events page; Meetup robots.txt blocks location and keyword query URLs. */
export const MEETUP_BIRMINGHAM_FIND_URL = "https://www.meetup.com/find/gb--43--birmingham/";
/** Public ChurchSuite iCal embed verified as accessible and permitted by robots.txt. */
export const KINGS_CHURCH_ICAL_URL = "https://kingschurchbirmingham.churchsuite.com/ical/embed.ics";
/** Public Gas Street calendar index; individual event pages are discovered with a small cap. */
export const GAS_STREET_CALENDAR_URL = "https://gasstreet.church/fullcalendar";

/** Wider Birmingham discovery pack — still capped so a bad run cannot fan out forever. */
export const MAX_PRIORITY_URLS = 100;

/** One-off editor imports may use public HTTPS pages without changing the recurring crawler allowlist. */
export function validatePublicImportUrl(value: string): { ok: true; url: URL } | { ok: false; reason: string } {
  if (!isHttpUrl(value)) return { ok: false, reason: "Enter a valid page URL." };
  let url: URL;
  try { url = new URL(value); } catch { return { ok: false, reason: "URL is not valid." }; }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) {
    return { ok: false, reason: "Use a public HTTPS page on port 443." };
  }
  if (isLoopbackHost(host) || isPrivateOrLinkLocalIp(host) || host.includes(":") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    return { ok: false, reason: "Private and IP-address URLs are not allowed." };
  }
  return { ok: true, url };
}

function isLoopbackHost(host: string): boolean {
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host.endsWith(".localhost")
  );
}

function isPrivateOrLinkLocalIp(host: string): boolean {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const octets = v4.slice(1).map(Number);
    if (octets.some((n) => n > 255)) return false;
    const [a, b] = octets;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    return false;
  }
  if (host.includes(":")) {
    const h = host.toLowerCase();
    return h === "::1" || h === "::" || h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd");
  }
  return false;
}

export function scrapeUrlAllowed(
  value: string,
  env: string | undefined = process.env.NODE_ENV
): { ok: true; url: URL } | { ok: false; reason: string } {
  if (!isHttpUrl(value)) return { ok: false, reason: "URL must start with http:// or https://." };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, reason: "URL is not valid." };
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const loopback = isLoopbackHost(host);
  if (loopback) {
    if (env === "production") return { ok: false, reason: "Loopback hosts are not allowed." };
  } else if (isPrivateOrLinkLocalIp(host)) {
    return { ok: false, reason: "Private or link-local addresses are not allowed." };
  }
  if (url.protocol !== "https:") {
    if (!(loopback && env !== "production" && url.protocol === "http:")) {
      return { ok: false, reason: "Live fetch is https only." };
    }
  }
  if (loopback && env !== "production") return { ok: true, url };
  if (!ALLOWED_HOSTS.has(host)) return { ok: false, reason: "Host is not on the Gather allowlist." };
  return { ok: true, url };
}

/** A comma or space before another http(s) address is two feeds, not one path. */
export function splitFeedUrls(value: string): string[] {
  return value
    .split(/\s*(?:,\s*|\s+)(?=https?:\/\/)/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function standingFeedReason(url: URL): string | null {
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const meetupSearchKeys = new Set([
    "keywords", "source", "distance", "daterange", "eventtype", "sortfield", "categoryid", "s", "utf8", "location"
  ]);
  if (host === "meetup.com" && [...url.searchParams.keys()].some((key) => meetupSearchKeys.has(key.toLowerCase()))) {
    return "Meetup blocks these query parameters in robots.txt. Use the query-free Birmingham events page.";
  }
  if (host === "bcusu.com" && url.pathname.replace(/\/+$/, "") === "/eventscalendar") {
    return "The old BCU calendar has no listings. What's On is the feed.";
  }
  if (host === "eventbrite.co.uk" || host === "eventbrite.com") {
    return "Eventbrite listing pages are read only through Brave search.";
  }
  return null;
}

export function parsePriorityUrls(values: unknown[]): {
  urls: string[];
  rejected: { url: string; reason: string }[];
} {
  const urls: string[] = [];
  const rejected: { url: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    for (const url of splitFeedUrls(String(value))) {
      if (urls.length >= MAX_PRIORITY_URLS) {
        rejected.push({ url, reason: `No more than ${MAX_PRIORITY_URLS} Priority URLs.` });
        continue;
      }
      const allowed = scrapeUrlAllowed(url);
      if (!allowed.ok) {
        rejected.push({ url, reason: allowed.reason });
        continue;
      }
      const retired = standingFeedReason(allowed.url);
      if (retired) {
        rejected.push({ url, reason: retired });
        continue;
      }
      if (seen.has(url)) continue;
      seen.add(url);
      urls.push(url);
    }
  }
  return { urls, rejected };
}
