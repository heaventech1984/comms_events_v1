import type { ScraperCategory } from "../constants";
import {
  MAX_PRIORITY_URLS,
  KINGS_CHURCH_ICAL_URL,
  GAS_STREET_CALENDAR_URL,
  STARTER_PRIORITY_URL,
  parsePriorityUrls
} from "./allowlist";

/**
 * Frozen Birmingham + West Midlands discovery pack (Nov 2026 stretch).
 * Probe before seeding; Priority URL cap is MAX_PRIORITY_URLS (90).
 * Christian calendars are listed first so a real church listing keeps its own source URL.
 * The event type still comes from the title, not from the search page.
 */
export type DiscoveryCandidate = {
  url: string;
  category: ScraperCategory;
  label: string;
};

const AE = "https://allevents.in";
const MU = "https://www.meetup.com/find/";

export type MeetupSearchGroup = {
  label: string;
  category: ScraperCategory;
  terms: readonly string[];
};

export const MEETUP_SEARCH_GROUPS = [
  {
    label: "Faith",
    category: "Faith",
    terms: [
      "christian", "church", "prayer", "bible", "bible study", "worship", "gospel", "faith", "jesus",
      "catholic", "anglican", "baptist", "pentecostal", "evangelical", "sunday service", "youth church",
      "alpha course", "praise", "fellowship"
    ]
  },
  { label: "Networking", category: "Professional", terms: ["networking", "startup", "entrepreneur"] },
  { label: "Professional", category: "Professional", terms: ["professional", "business", "tech"] },
  { label: "Student", category: "Social", terms: ["student", "university", "freshers"] },
  {
    label: "Social and activities",
    category: "Social",
    terms: ["comedy", "music", "yoga", "board games", "hiking", "book club", "football", "ai"]
  }
] satisfies MeetupSearchGroup[];

function meetup(keywords: string, category: ScraperCategory, group: string): DiscoveryCandidate {
  return {
    url: `${MU}?keywords=${encodeURIComponent(keywords)}&location=gb--Birmingham`,
    category,
    label: `Meetup ${group} · ${keywords}`
  };
}

const MEETUP_SEARCHES: DiscoveryCandidate[] = MEETUP_SEARCH_GROUPS.flatMap((group) =>
  group.terms.map((term) => meetup(term, group.category, group.label))
);

export const DISCOVERY_PACK: DiscoveryCandidate[] = [
  { url: KINGS_CHURCH_ICAL_URL, category: "Faith", label: "King's Church calendar" },
  { url: GAS_STREET_CALENDAR_URL, category: "Faith", label: "Gas Street Church calendar" },
  // —— Christian primary calendars (first — first-wins dedupe) ——
  // Cathedral what’s-on exposes schema.org Event JSON-LD (iCal endpoints return 403 to bots).
  { url: STARTER_PRIORITY_URL, category: "Faith", label: "Cathedral what’s-on" },
  {
    url: "https://www.achurchnearyou.com/church/7326/service-and-events/events-all/",
    category: "Faith",
    label: "A Church Near You (cathedral parish)"
  },
  { url: `${AE}/birmingham-uk/religious`, category: "Faith", label: "Allevents Brum religious" },
  { url: `${AE}/solihull/religious`, category: "Faith", label: "Allevents Solihull religious" },
  { url: `${AE}/coventry/religious`, category: "Faith", label: "Allevents Coventry religious" },
  ...MEETUP_SEARCHES.slice(0, 19),
  // Extra Christian primary (ACNY parish page — keep for when Event nodes appear; Cathedral what’s-on is the working JSON-LD primary).

  // —— Student primary (MSL event cards on allowlisted Guild host) ——
  {
    url: "https://www.guildofstudents.com/events/",
    category: "Social",
    label: "Guild of Students events"
  },
  {
    url: "https://www.bcusu.com/whats-on/",
    category: "Social",
    label: "BCU SU what's on"
  },

  // —— Networking ——
  ...MEETUP_SEARCHES.slice(19, 22),

  // —— Professional ——
  { url: `${AE}/birmingham-uk/business`, category: "Professional", label: "Allevents business" },
  ...MEETUP_SEARCHES.slice(22, 25),

  // —— Student ——
  { url: `${AE}/birmingham-uk/education`, category: "Social", label: "Allevents education" },
  ...MEETUP_SEARCHES.slice(25, 28),

  // —— Volume / Meetup / West Midlands ——
  { url: `${AE}/birmingham-uk/all`, category: "Social", label: "Allevents Brum all" },
  { url: `${AE}/birmingham-uk/music`, category: "Social", label: "Allevents music" },
  { url: `${AE}/birmingham-uk/this-weekend`, category: "Social", label: "Allevents this weekend" },
  { url: `${AE}/solihull/all`, category: "Social", label: "Allevents Solihull" },
  { url: `${AE}/wolverhampton/all`, category: "Social", label: "Allevents Wolverhampton" },
  { url: `${AE}/walsall/all`, category: "Social", label: "Allevents Walsall" },
  { url: `${AE}/west-bromwich/all`, category: "Social", label: "Allevents West Brom" },
  { url: `${AE}/coventry/all`, category: "Social", label: "Allevents Coventry" },
  { url: `${AE}/sutton-coldfield/all`, category: "Social", label: "Allevents Sutton Coldfield" },
  { url: `${AE}/redditch/all`, category: "Social", label: "Allevents Redditch" },
  { url: `${AE}/cannock/all`, category: "Social", label: "Allevents Cannock" },
  { url: `${AE}/bromsgrove/all`, category: "Social", label: "Allevents Bromsgrove" },
  { url: `${AE}/lichfield/all`, category: "Social", label: "Allevents Lichfield" },
  { url: `${AE}/nuneaton/all`, category: "Social", label: "Allevents Nuneaton" },
  { url: `${AE}/kidderminster/all`, category: "Social", label: "Allevents Kidderminster" },
  { url: `${AE}/warwick/all`, category: "Social", label: "Allevents Warwick" },
  { url: `${AE}/stratford-upon-avon/all`, category: "Social", label: "Allevents Stratford" },
  // Far Midlands cities (Stoke / Leicester / Nottingham) dropped — geo quality over volume.
  {
    url: "https://www.ticketmaster.co.uk/search?q=birmingham",
    category: "Social",
    label: "Ticketmaster Birmingham"
  },
  {
    url: "https://www.visitbirmingham.com/whats-on",
    category: "Social",
    label: "Visit Birmingham"
  },
  ...MEETUP_SEARCHES.slice(28),
];

export const DISCOVERY_PACK_URLS = DISCOVERY_PACK.map((row) => row.url);

function isMeetupFindSearchUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return /^\/?find\/?$/.test(url.pathname) && url.hostname.toLowerCase().replace(/^www\./, "") === "meetup.com";
  } catch {
    return false;
  }
}

/** Allowlist-filtered, capped Priority URL list — install this on empty Settings. */
export function frozenDiscoveryUrls(): string[] {
  return parsePriorityUrls(DISCOVERY_PACK_URLS).urls;
}

/**
 * Every Run now fetches the frozen Birmingham pack first, then any extra admin URLs.
 * Priority box is an addition (gap-filler), not the whole internet — still allowlist-only.
 */
export function mergeDiscoveryWithExtras(extras: string[]): string[] {
  const pack = frozenDiscoveryUrls();
  const seen = new Set(pack.map((u) => u.toLowerCase()));
  const merged = [...pack];
  for (const url of parsePriorityUrls(extras).urls.filter((candidate) => !isMeetupFindSearchUrl(candidate))) {
    const key = url.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(url);
  }
  return merged.slice(0, MAX_PRIORITY_URLS);
}

/** Strip frozen-pack URLs so Settings only stores gap-fillers (Guillaume: box is an addition). */
export function extrasOnlyPriorityUrls(urls: string[]): string[] {
  const pack = new Set(frozenDiscoveryUrls().map((u) => u.toLowerCase()));
  return parsePriorityUrls(urls).urls.filter((url) => !pack.has(url.toLowerCase()) && !isMeetupFindSearchUrl(url));
}
