import { describe, expect, it } from "vitest";
import { scrapeDecision, isUpdatedScrapedRow } from "@/lib/scraper/apply";
import {
  MEETUP_BIRMINGHAM_FIND_URL,
  GAS_STREET_CALENDAR_URL,
  KINGS_CHURCH_ICAL_URL,
  parsePriorityUrls,
  scrapeUrlAllowed,
  STARTER_PRIORITY_URL,
  validatePublicImportUrl
} from "@/lib/scraper/allowlist";
import { droppedPriorityUrlMessage, runFinishedMessage } from "@/lib/scraper/priority-copy";
import { inferCategory, TYPE_REVIEW_NOTE, TYPE_WEAK_NOTE } from "@/lib/scraper/categorise";
import { filterLocalEvents, geoKeepEvent, urlWithinRadius } from "@/lib/scraper/geo";
import { fixtureEvents } from "@/lib/scraper/fixtures";
import { buildCoverageReport, formatCoverageReport } from "@/lib/scraper/coverage-report";
import { RUN_EVENT_CAP, collapseNearDuplicates, selectHarvestEvents } from "@/lib/scraper/harvest";
import { notesNeedTypeReview, settleScrapedType, stripTypeReviewNotes } from "@/lib/scraper/type-review";
import { parseIcsDate, parseIcsEvents } from "@/lib/scraper/ics";
import { eventsFromJsonLd, extractJsonLdScripts } from "@/lib/scraper/jsonld";
import { scrapeLockAcquired, scrapeLockUntil } from "@/lib/scraper/lock";
import { discoverGasStreetEventUrls, fetchLiveEvents, parseScrapedBody, type FetchLike } from "@/lib/scraper/live-adapter";
import { discoverCalendarLinks, eventsFromMicrodata } from "@/lib/scraper/microdata";
import { eventsFromMslHtml, parseMslTimeRange } from "@/lib/scraper/msl";
import { encodeRunRecord, feedSiteReport, nextStepFor, parseRunRecord, watchedFeedUrls } from "@/lib/scraper/run-record";
import { frozenDiscoveryUrls, MEETUP_SEARCH_GROUPS } from "@/lib/scraper/discovery-pack";
import { stripHtml } from "@/lib/scraper/text";
import { londonDate, londonParts } from "@/lib/time";
import type { ScrapedEvent } from "@/lib/scraper/types";
import { CATEGORIES, type Category } from "@/lib/constants";
import { pinnedLookup } from "@/lib/scraper/public-fetch";
import { robotsPathDisallowed } from "@/lib/scraper/robots";

describe("new church discovery sources", () => {
  it("allowlists and schedules the verified King’s Church feed and Gas Street calendar", () => {
    expect(scrapeUrlAllowed(KINGS_CHURCH_ICAL_URL).ok).toBe(true);
    expect(scrapeUrlAllowed(GAS_STREET_CALENDAR_URL).ok).toBe(true);
    expect(frozenDiscoveryUrls()).toContain(KINGS_CHURCH_ICAL_URL);
    expect(frozenDiscoveryUrls()).toContain(GAS_STREET_CALENDAR_URL);
  });

  it("restores the selected direct Meetup searches and their query-free path check", () => {
    const meetupRobots = "User-agent: *\nDisallow: /*?keywords=*\nDisallow: /*&keywords=*\nDisallow: /*?location=*\nDisallow: /*&location=*\nDisallow: /*?distance=*\nDisallow: /*&distance=*\n";
    expect(MEETUP_BIRMINGHAM_FIND_URL).toBe("https://www.meetup.com/find/gb--43--birmingham/");
    expect(robotsPathDisallowed(meetupRobots, MEETUP_BIRMINGHAM_FIND_URL)).toBe(false);
    expect(robotsPathDisallowed(meetupRobots, "https://www.meetup.com/find/?keywords=church&location=gb--Birmingham")).toBe(true);
    const meetupUrls = frozenDiscoveryUrls().filter((url) => url.includes("meetup.com/find/"));
    expect(meetupUrls).toHaveLength(36);
    expect(meetupUrls).toContain("https://www.meetup.com/find/?keywords=christian&location=gb--Birmingham");
    expect(meetupUrls).toContain("https://www.meetup.com/find/?keywords=entrepreneur&location=gb--Birmingham");
    expect(meetupUrls).toContain("https://www.meetup.com/find/?keywords=ai&location=gb--Birmingham");
    expect(meetupUrls.some((url) => /distance=|keywords=$/.test(url))).toBe(false);
    expect(MEETUP_SEARCH_GROUPS.map((group) => [group.label, group.terms.length])).toEqual([
      ["Faith", 19],
      ["Networking", 3],
      ["Professional", 3],
      ["Student", 3],
      ["Social and activities", 8]
    ]);
  });

  it("matches robots rules against query strings while respecting specific allow rules", () => {
    const robots = "User-agent: *\nDisallow: /*?format=ical\nDisallow: /ical/\nAllow: /ical/*.ics*\n";
    expect(robotsPathDisallowed(robots, "https://gasstreet.church/fullcalendar/carols?format=ical")).toBe(true);
    expect(robotsPathDisallowed(robots, "https://gasstreet.church/fullcalendar/carols")).toBe(false);
    expect(robotsPathDisallowed(robots, "https://example.org/ical/embed.ics")).toBe(false);
  });

  it("discovers only bounded same-host event links in Gas Street’s upcoming section", () => {
    const rows = Array.from({ length: 25 }, (_, i) => `<a href="/fullcalendar/event-${i}">Event</a>`).join(" ");
    const html = `<div class="eventlist eventlist--upcoming">${rows}<a href="https://evil.example/event">External</a></div><div class="eventlist eventlist--past"><a href="/fullcalendar/past-event">Past</a></div>`;
    const urls = discoverGasStreetEventUrls(html, GAS_STREET_CALENDAR_URL);
    expect(urls).toHaveLength(20);
    expect(urls[0]).toBe("https://gasstreet.church/fullcalendar/event-0");
    expect(urls.some((url) => url.includes("past-event") || url.includes("evil.example"))).toBe(false);
    expect(discoverGasStreetEventUrls(html, "https://gasstreet.church/another-page")).toEqual([]);
  });

  it("fetches permitted upcoming Gas Street details but never robots-blocked iCal queries", async () => {
    const requested: string[] = [];
    const listing = `<div class="eventlist eventlist--upcoming"><a href="/fullcalendar/carols-2099">Carols</a><a href="/fullcalendar/carols?format=ical">ICS</a></div><div class="eventlist eventlist--past"><a href="/fullcalendar/past">Past</a></div>`;
    const jsonLd = `<script type="application/ld+json">${JSON.stringify({
      "@context": "https://schema.org", "@type": "Event", name: "Carols at Gas Street", startDate: "2099-12-06T17:00:00+00:00", endDate: "2099-12-06T19:00:00+00:00", location: { "@type": "Place", name: "Birmingham" }, organizer: { "@type": "Organization", name: "Gas Street Church" }
    })}</script>`;
    const fetchFn: FetchLike = async (input) => {
      requested.push(input);
      if (input.endsWith("/robots.txt")) return { ok: true, status: 200, headers: { get: () => "text/plain" }, text: async () => "User-agent: *\nDisallow: /*?format=ical\nAllow: /fullcalendar\n" };
      if (input === GAS_STREET_CALENDAR_URL) return { ok: true, status: 200, headers: { get: () => "text/html" }, text: async () => listing };
      if (input === "https://gasstreet.church/fullcalendar/carols-2099") return { ok: true, status: 200, headers: { get: () => "text/html" }, text: async () => jsonLd };
      return { ok: true, status: 200, headers: { get: () => "text/calendar" }, text: async () => "BEGIN:VCALENDAR\nEND:VCALENDAR" };
    };
    const harvest = await fetchLiveEvents([
      GAS_STREET_CALENDAR_URL,
      "https://gasstreet.church/fullcalendar/carols?format=ical"
    ], { fetchFn, pauseMs: 0 });
    expect(requested).toContain("https://gasstreet.church/fullcalendar/carols-2099");
    expect(requested).not.toContain("https://gasstreet.church/fullcalendar/carols?format=ical");
    expect(harvest.events.map((event) => event.title)).toEqual(["Carols at Gas Street"]);
    expect(harvest.sources[0]?.eventCount).toBe(1);
    expect(harvest.sources[1]?.error).toMatch(/robots\.txt disallows/i);
  });

  it("keeps only future entries from King’s Church’s ICS feed", async () => {
    const feed = `BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:future\nSUMMARY:Future Birmingham prayer\nDTSTART:20991206T170000Z\nDTEND:20991206T180000Z\nLOCATION:Birmingham\nEND:VEVENT\nBEGIN:VEVENT\nUID:past\nSUMMARY:Past Birmingham prayer\nDTSTART:20000106T170000Z\nDTEND:20000106T180000Z\nLOCATION:Birmingham\nEND:VEVENT\nEND:VCALENDAR`;
    const fetchFn: FetchLike = async (input) => input.endsWith("/robots.txt")
      ? { ok: true, status: 200, headers: { get: () => "text/plain" }, text: async () => "User-agent: *\nDisallow: /\nAllow: /ical/*.ics*\n" }
      : { ok: true, status: 200, headers: { get: () => "text/calendar" }, text: async () => feed };
    const harvest = await fetchLiveEvents([KINGS_CHURCH_ICAL_URL], { fetchFn, pauseMs: 0 });
    expect(harvest.events.map((event) => event.title)).toEqual(["Future Birmingham prayer"]);
  });
});

describe("one-off page import URL policy", () => {
  it("allows public HTTPS pages outside the recurring allowlist", () => {
    expect(validatePublicImportUrl("https://example.org/events").ok).toBe(true);
  });

  it.each([
    "http://example.org/events",
    "https://127.0.0.1/private",
    "https://192.168.1.10/",
    "https://localhost/",
    "https://user:pass@example.org/",
    "https://example.org:8443/"
  ])("rejects unsafe URL %s", (url) => {
    expect(validatePublicImportUrl(url).ok).toBe(false);
  });

  it("returns the address shape Node requests when auto-selecting pinned DNS", () => {
    const answers: unknown[][] = [];
    const lookup = pinnedLookup({ address: "104.20.18.249", family: 4 });
    lookup("gasstreet.churchsuite.com", { all: true }, (...args) => answers.push(args));
    lookup("gasstreet.churchsuite.com", { all: false }, (...args) => answers.push(args));
    expect(answers).toEqual([
      [null, [{ address: "104.20.18.249", family: 4 }]],
      [null, "104.20.18.249", 4]
    ]);
  });
});

describe("fixture harvest", () => {
  const events = fixtureEvents();

  it("uses fixture- keys, unique, and real Event Links except one blank", () => {
    const keys = events.map((e) => e.sourceKey);
    expect(keys.every((k) => k.startsWith("fixture-"))).toBe(true);
    expect(new Set(keys).size).toBe(keys.length);
    const blank = events.filter((e) => !e.externalUrl);
    expect(blank).toHaveLength(1);
    expect(blank[0].sourceKey).toBe("fixture-poetry-tbc");
    expect(events.filter((e) => e.externalUrl).every((e) => e.externalUrl?.startsWith("https://"))).toBe(true);
  });

  it("includes a duplicate title from two organisations and a weekly prayer series", () => {
    const openMic = events.filter((e) => e.title === "Open mic night");
    expect(openMic.map((e) => e.organisationName).sort()).toEqual([
      "Birmingham City University",
      "Birmingham Tech Meetup"
    ]);
    const prayers = events.filter((e) => e.sourceKey.startsWith("fixture-carrs-lane-prayer-"));
    expect(prayers).toHaveLength(4);
    const days = prayers.map((e) => londonParts(e.startsAt).day);
    expect(new Set(days).size).toBe(4);
  });
});

describe("scrapeDecision", () => {
  it("never undeletes a discarded event", () => {
    expect(scrapeDecision("DISCARDED", "WHITELIST")).toEqual({ action: "skip-discarded" });
    expect(scrapeDecision("DISCARDED", "STANDARD", { humanEditedAt: new Date() })).toEqual({
      action: "skip-discarded"
    });
  });

  it("updates published and pending in place", () => {
    expect(scrapeDecision("PUBLISHED", "STANDARD")).toEqual({ action: "update" });
    expect(scrapeDecision("PENDING", "WHITELIST")).toEqual({ action: "update" });
  });

  it("skips a human-edited published event and still updates pending without a freeze", () => {
    expect(scrapeDecision("PUBLISHED", "STANDARD", { humanEditedAt: new Date("2026-10-17T12:00:00Z") })).toEqual({
      action: "skip-human-edited"
    });
    expect(scrapeDecision("PENDING", "STANDARD")).toEqual({ action: "update" });
  });

  it("does not auto-publish unclassified events even on a whitelist org", () => {
    expect(scrapeDecision(null, "WHITELIST", { needsTypeReview: true })).toEqual({
      action: "create",
      status: "PENDING"
    });
  });

  it("leaves every new listing in Pending", () => {
    expect(scrapeDecision(null, "WHITELIST")).toEqual({ action: "create", status: "PENDING" });
    expect(scrapeDecision(null, "BLACKLIST")).toEqual({ action: "create", status: "PENDING" });
    expect(scrapeDecision(undefined, "STANDARD")).toEqual({ action: "create", status: "PENDING" });
  });

  it("marks a row updated when timestamps differ", () => {
    const created = new Date("2026-10-17T10:00:00Z");
    expect(isUpdatedScrapedRow(created, created)).toBe(false);
    expect(isUpdatedScrapedRow(created, new Date("2026-10-17T10:01:00Z"))).toBe(true);
  });
});

describe("allowlist", () => {
  it("splits two links written on one line and allows selected Meetup search URLs", () => {
    const split = parsePriorityUrls(["https://www.birminghamcathedral.com/whats-on/, https://www.meetup.com/"]);
    expect(split.urls).toEqual([
      "https://www.birminghamcathedral.com/whats-on/",
      "https://www.meetup.com/"
    ]);
    const meetup = parsePriorityUrls(["https://www.meetup.com/find/?keywords=christian&location=gb--Birmingham"]);
    expect(meetup.urls).toEqual(["https://www.meetup.com/find/?keywords=christian&location=gb--Birmingham"]);
    expect(meetup.rejected).toEqual([]);
  });

  it("drops the old BCU calendar and Eventbrite listing pages from the standing feeds", () => {
    const parsed = parsePriorityUrls([
      "https://www.bcusu.com/whats-on/",
      "https://www.bcusu.com/eventscalendar/",
      "https://www.eventbrite.co.uk/d/united-kingdom--birmingham/all-events/"
    ]);
    expect(parsed.urls).toEqual(["https://www.bcusu.com/whats-on/"]);
    expect(parsed.rejected.map((row) => row.url)).toEqual([
      "https://www.bcusu.com/eventscalendar/",
      "https://www.eventbrite.co.uk/d/united-kingdom--birmingham/all-events/"
    ]);
    const pack = frozenDiscoveryUrls();
    expect(pack.some((url) => url.includes("bcusu.com/whats-on"))).toBe(true);
    expect(pack.some((url) => url.includes("eventbrite."))).toBe(false);
    expect(scrapeUrlAllowed("https://www.eventbrite.co.uk/e/open-mic-123").ok).toBe(true);
  });

  it("accepts the cathedral what's-on page we use as the starter feed", () => {
    const parsed = parsePriorityUrls([STARTER_PRIORITY_URL]);
    expect(parsed.urls).toEqual([STARTER_PRIORITY_URL]);
    expect(parsed.rejected).toHaveLength(0);
  });

  it("accepts cathedral https and a calendar file on an allowlisted host", () => {
    expect(scrapeUrlAllowed("https://birminghamcathedral.com/worship/").ok).toBe(true);
    expect(scrapeUrlAllowed("https://birminghamcathedral.com/calendar.ics").ok).toBe(true);
  });

  it("rejects a .ics path on an unknown host", () => {
    const result = scrapeUrlAllowed("https://evil.example/cal.ics");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/allowlist/i);
  });

  it("rejects loopback in production and private IPs always", () => {
    expect(scrapeUrlAllowed("https://127.0.0.1/foo.ics", "production").ok).toBe(false);
    expect(scrapeUrlAllowed("http://127.0.0.1/foo.ics", "development").ok).toBe(true);
    expect(scrapeUrlAllowed("http://dev.localhost/cal.ics", "development").ok).toBe(true);
    expect(scrapeUrlAllowed("https://10.0.0.8/cal.ics", "development").ok).toBe(false);
    expect(scrapeUrlAllowed("https://192.168.1.8/cal.ics").ok).toBe(false);
    expect(scrapeUrlAllowed("https://172.16.0.8/cal.ics").ok).toBe(false);
    expect(scrapeUrlAllowed("https://169.254.169.254/latest/meta-data", "development").ok).toBe(false);
    expect(scrapeUrlAllowed("https://[fd12::1]/cal.ics").ok).toBe(false);
    expect(scrapeUrlAllowed("https://[fe80::1]/cal.ics").ok).toBe(false);
    expect(scrapeUrlAllowed("https://[fc00::1]/cal.ics").ok).toBe(false);
    expect(scrapeUrlAllowed("https://8.8.8.8/cal.ics").ok).toBe(false);
    expect(scrapeUrlAllowed("https://0.1.2.3/cal.ics").ok).toBe(false);
  });

  it("rejects http off localhost and unknown html hosts", () => {
    expect(scrapeUrlAllowed("http://evil.example/x").ok).toBe(false);
    expect(scrapeUrlAllowed("https://evil.example/events").ok).toBe(false);
    expect(scrapeUrlAllowed("javascript:alert(1)").ok).toBe(false);
  });

  it("accepts Meetup https and still refuses a 101st feed or unknown host", () => {
    const meetup = parsePriorityUrls([MEETUP_BIRMINGHAM_FIND_URL, "https://www.meetup.com/"]);
    expect(meetup.urls).toEqual([MEETUP_BIRMINGHAM_FIND_URL, "https://www.meetup.com/"]);
    expect(meetup.rejected).toHaveLength(0);
    expect(scrapeUrlAllowed("https://meetup.com/").ok).toBe(true);
    expect(scrapeUrlAllowed(MEETUP_BIRMINGHAM_FIND_URL).ok).toBe(true);
    const rejected = parsePriorityUrls(["https://evil.example/cal.ics", "not-a-url"]);
    expect(rejected.urls).toHaveLength(0);
    expect(rejected.rejected.length).toBeGreaterThanOrEqual(2);
    const many = parsePriorityUrls(
      Array.from({ length: 101 }, (_, i) => `https://birminghamcathedral.com/cal-${i}.ics`)
    );
    expect(many.urls).toHaveLength(100);
    expect(many.rejected).toHaveLength(1);
    const dup = parsePriorityUrls([
      "https://birminghamcathedral.com/calendar.ics",
      "https://birminghamcathedral.com/calendar.ics"
    ]);
    expect(dup.urls).toHaveLength(1);
    expect(dup.rejected).toHaveLength(0);
  });

  it("keeps an allowlisted feed when a leftover unknown host sits next to it", () => {
    const mixed = parsePriorityUrls([
      "https://evil.example/find/?keywords=birmingham",
      "https://birminghamcathedral.com/calendar.ics"
    ]);
    expect(mixed.urls).toEqual(["https://birminghamcathedral.com/calendar.ics"]);
    expect(mixed.rejected).toHaveLength(1);
    expect(droppedPriorityUrlMessage(mixed.rejected)).toMatch(/evil\.example/i);
    expect(droppedPriorityUrlMessage(mixed.rejected)).toMatch(/not saved/i);
    expect(droppedPriorityUrlMessage([])).toBeNull();
  });

  it("explains a demo-only run that leaves pending looking the same", () => {
    const text = runFinishedMessage({ createdCount: 0, updatedCount: 12, sources: [], dropped: [] });
    expect(text).toMatch(/12 refreshed/i);
    expect(text).toMatch(/place and Event Link/i);
    expect(text).toMatch(/Pending can look the same/i);
    const dropped = runFinishedMessage({
      createdCount: 0,
      sources: [],
      dropped: [{ url: "https://evil.example/find/?keywords=birmingham" }]
    });
    expect(dropped).toMatch(/not saved/i);
    expect(dropped).toMatch(/No live feed was fetched/);
  });
});

describe("inferCategory", () => {
  it("uses the host when known and leaves a review note when not", () => {
    expect(inferCategory({ host: "birminghamcathedral.com", title: "Talk", organisationName: "X" })).toEqual({
      category: "Faith",
      inferred: true,
      strength: "strong"
    });
    const unknown = inferCategory({ host: "calendar.google.com", title: "Community gathering", organisationName: "Anon" });
    expect(unknown.inferred).toBe(false);
    expect(unknown.strength).toBe("none");
    expect(TYPE_REVIEW_NOTE.length).toBeGreaterThan(10);
    expect(inferCategory({ title: "University careers fair", organisationName: "UoB" }).category).toBe("Professional");
    expect(inferCategory({ title: "Christain night", organisationName: "X" }).category).toBe("Faith");
    expect(inferCategory({ title: "Campus freshers fair", organisationName: "Guild" }).category).toBe("Social");
  });

  it("uses a search page only when the title agrees", () => {
    const pro = inferCategory({
      host: "www.eventbrite.co.uk",
      title: "Generic listing",
      organisationName: "Org",
      pageUrl: "https://www.eventbrite.co.uk/d/united-kingdom--birmingham/professional--events/"
    });
    expect(pro.category).toBe("Social");
    expect(pro.strength).toBe("strong");
    const stamped = inferCategory({
      host: "www.meetup.com",
      title: "DevOps Society - The Human API Workshop",
      organisationName: "DevOps Society",
      pageUrl: "https://www.meetup.com/find/?keywords=christian&location=gb--Birmingham"
    });
    expect(stamped.category).toBe("Social");
    expect(stamped.strength).toBe("strong");
    const faith = inferCategory({
      host: "www.meetup.com",
      title: "Sunday prayer night",
      organisationName: "City Church",
      pageUrl: "https://www.meetup.com/find/?keywords=christian&location=gb--Birmingham"
    });
    expect(faith.category).toBe("Faith");
    expect(faith.strength).toBe("strong");
    expect(TYPE_WEAK_NOTE).toMatch(/confirm/i);
  });
});

describe("geo filter", () => {
  it("keeps Birmingham places and online, drops far cities", () => {
    expect(
      geoKeepEvent({
        online: false,
        placeName: "Digbeth, Birmingham",
        title: "Open mic",
        organisationName: "Local",
        fetchedFrom: "https://allevents.in/birmingham-uk/all"
      }).keep
    ).toBe(true);
    expect(
      geoKeepEvent({
        online: true,
        placeName: null,
        title: "Zoom call",
        organisationName: "Org",
        fetchedFrom: "https://www.meetup.com/find/"
      }).keep
    ).toBe(true);
    expect(
      geoKeepEvent({
        online: false,
        placeName: "Nottingham city centre",
        title: "Gig",
        organisationName: "Venue",
        fetchedFrom: "https://allevents.in/nottingham/all"
      }).keep
    ).toBe(false);
    expect(
      geoKeepEvent({
        online: false,
        placeName: null,
        lat: 52.48,
        lng: -1.9,
        title: "Talk",
        organisationName: "Org",
        fetchedFrom: "https://www.eventbrite.co.uk/e/x"
      }).keep
    ).toBe(true);
    const filtered = filterLocalEvents([
      sampleEvent({
        sourceKey: "live:a",
        category: "Social",
        placeName: "London Bridge",
        title: "Far",
        fetchedFrom: "https://allevents.in/london/all"
      }),
      sampleEvent({
        sourceKey: "live:b",
        category: "Faith",
        placeName: "St Philip’s Cathedral, Birmingham",
        title: "Eucharist",
        fetchedFrom: "https://www.birminghamcathedral.com/whats-on/"
      })
    ]);
    expect(filtered.droppedGeo).toBe(1);
    expect(filtered.kept).toHaveLength(1);
    // Far trip title must not ride a Birmingham org / Meetup feed alone.
    expect(
      geoKeepEvent({
        online: false,
        placeName: null,
        title: "HIKE THE HIGH ATLAS MOUNTAINS, MOROCCO",
        organisationName: "Birmingham Walkers",
        fetchedFrom: "https://www.meetup.com/find/?location=gb--Birmingham&distance=tenMiles"
      })
    ).toEqual({ keep: false, reason: "far-title" });
    expect(
      geoKeepEvent({
        online: false,
        placeName: "KK's Steel Mill, Wolverhampton",
        title: "Currents + Erra",
        organisationName: "KK's Steel Mill",
        fetchedFrom: "https://allevents.in/wolverhampton/all"
      }).keep
    ).toBe(false);
    expect(
      geoKeepEvent(
        {
          online: false,
          placeName: "KK's Steel Mill, Wolverhampton",
          title: "Currents + Erra",
          organisationName: "KK's Steel Mill",
          fetchedFrom: "https://allevents.in/wolverhampton/all"
        },
        15
      ).keep
    ).toBe(true);
    expect(
      geoKeepEvent({
        online: false,
        placeName: "HMV Empire, Coventry",
        title: "Gig",
        organisationName: "Empire",
        fetchedFrom: "https://allevents.in/coventry/all"
      }).keep
    ).toBe(false);
    expect(
      geoKeepEvent(
        {
          online: false,
          placeName: "HMV Empire, Coventry",
          title: "Gig",
          organisationName: "Empire",
          fetchedFrom: "https://allevents.in/coventry/all"
        },
        20
      ).keep
    ).toBe(true);
    expect(urlWithinRadius("https://allevents.in/wolverhampton/all", 10)).toBe(false);
    expect(urlWithinRadius("https://allevents.in/birmingham-uk/all", 10)).toBe(true);
    expect(urlWithinRadius("https://allevents.in/coventry/all", 20)).toBe(true);
  });
});

const ICS = `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:eucharist-1
SUMMARY:Sung Eucharist
DTSTART;TZID=Europe/London:20261019T110000
DTEND;TZID=Europe/London:20261019T121500
LOCATION:Colmore Row
URL:https://birminghamcathedral.com/worship/regular-worship/
END:VEVENT
END:VCALENDAR`;

describe("ICS", () => {
  it("parses a London wall-clock start", () => {
    const start = parseIcsDate("20261019T110000");
    expect(start).not.toBeNull();
    expect(londonParts(start as Date)).toMatchObject({ year: 2026, month: 10, day: 19, hour: 11, minute: 0 });
  });

  it("maps VEVENT into a scraped event with a stable key", () => {
    const [event] = parseIcsEvents(ICS, "https://birminghamcathedral.com/calendar.ics");
    expect(event.sourceKey).toBe("live:birminghamcathedral.com:eucharist-1");
    expect(event.title).toBe("Sung Eucharist");
    expect(event.placeName).toBe("Colmore Row");
    expect(event.externalUrl).toContain("https://");
  });
});

describe("JSON-LD", () => {
  it("reads Event blocks from a script tag", () => {
    const html = `<script type="application/ld+json">{"@type":"Event","name":"Careers fair","startDate":"2026-10-20T10:00:00+01:00","url":"https://www.birmingham.ac.uk/study/student-experience/careers"}</script>`;
    const [payload] = extractJsonLdScripts(html);
    const [event] = eventsFromJsonLd(payload, "https://www.birmingham.ac.uk/events");
    expect(event.title).toBe("Careers fair");
    expect(event.externalUrl).toContain("birmingham.ac.uk");
  });

  it("recognizes Event subtypes such as Eventbrite SocialEvent", () => {
    const html = `<script type="application/ld+json">${JSON.stringify({
      "@type": "SocialEvent",
      name: 'Philosophy Meetup "Environmentalism"',
      startDate: "2026-11-19T18:30:00Z",
      endDate: "2026-11-19T20:30:00Z",
      location: { "@type": "Place", name: "BRIG Café at The Warehouse" },
      organizer: { "@type": "Organization", name: "The Philosophers' Yard" }
    })}</script>`;
    const [event] = parseScrapedBody(
      "https://www.eventbrite.co.uk/e/philosophy-meetup-environmentalism-tickets-2003411627107",
      "text/html",
      html,
      { fallbackOrganisation: false }
    );

    expect(event).toMatchObject({
      title: 'Philosophy Meetup "Environmentalism"',
      organisationName: "The Philosophers' Yard",
      placeName: "BRIG Café at The Warehouse"
    });
    expect(event.startsAt.toISOString()).toBe("2026-11-19T18:30:00.000Z");
    expect(event.endsAt.toISOString()).toBe("2026-11-19T20:30:00.000Z");
  });

  it("recognizes a structured event by its title, start and supporting details without an Event type", () => {
    const event = eventsFromJsonLd({
      "@type": "Thing",
      name: "Community discussion",
      startDate: "2026-11-19",
      location: { name: "Birmingham" }
    }, "https://example.org/event");
    expect(event).toHaveLength(1);
    expect(event[0]?.title).toBe("Community discussion");

    expect(eventsFromJsonLd({ "@type": "WebPage", name: "Community events", datePublished: "2026-11-19" }, "https://example.org/")).toHaveLength(0);
    expect(eventsFromJsonLd({ "@type": "Event", startDate: "2026-11-19" }, "https://example.org/")).toHaveLength(0);
  });

  it("walks @graph, skips broken scripts and events without a start", () => {
    const html = `<script type="application/ld+json">not-json</script>
<script type="application/ld+json">{"@graph":[{"@type":["Event","Thing"],"name":"Panel","startDate":"2026-10-21T16:00:00Z","organizer":{"name":"Aston SU"},"eventAttendanceMode":"https://schema.org/OnlineEventAttendanceMode","location":{"name":"Online"}}]}</script>`;
    const blocks = extractJsonLdScripts(html);
    expect(blocks).toHaveLength(1);
    const [event] = eventsFromJsonLd(blocks[0], "https://www.astonsu.com/events/");
    expect(event.title).toBe("Panel");
    expect(event.organisationName).toBe("Aston SU");
    expect(event.online).toBe(true);
    expect(eventsFromJsonLd({ "@type": "Event", name: "No date" }, "https://www.astonsu.com/events/")).toHaveLength(0);
    const [fallback] = eventsFromJsonLd(
      { "@type": "Event", name: "Loose", startDate: "2026-10-21T16:00:00Z" },
      "not a url"
    );
    expect(fallback.sourceKey.startsWith("live:jsonld:")).toBe(true);
  });

  it("leaves an unknown organiser blank for a manually imported event", () => {
    const [event] = eventsFromJsonLd(
      { "@type": "Event", name: "Community panel", startDate: "2026-11-19T18:00:00Z" },
      "https://www.eventbrite.co.uk/e/example-123",
      { fallbackOrganisation: false }
    );
    expect(event.organisationName).toBe("");
  });

  it("reads a Meetup-shaped JSON array of Events with start and end", () => {
    // Live Meetup find pages put Events in a top-level ld+json array (not @graph).
    const html = `<script type="application/ld+json">${JSON.stringify([
      {
        "@context": "https://schema.org",
        "@type": "Event",
        name: "Canal Walk - Birmingham to Hamstead",
        startDate: "2026-11-07T12:00:00.000Z",
        endDate: "2026-11-07T15:00:00.000Z",
        url: "https://www.meetup.com/birminghampeople/events/316895414/",
        organizer: { name: "Birmingham People" }
      },
      {
        "@context": "https://schema.org",
        "@type": "Event",
        name: "Evening drinks - meet people in Tech!",
        startDate: "2026-11-10T19:00:00.000Z",
        url: "https://www.meetup.com/birmingham-tech-network/events/315465806/"
      }
    ])}</script>`;
    const events = extractJsonLdScripts(html).flatMap((block) =>
      eventsFromJsonLd(block, MEETUP_BIRMINGHAM_FIND_URL)
    );
    expect(events).toHaveLength(2);
    expect(events[0].title).toMatch(/Canal Walk/i);
    expect(events[0].endsAt.getTime() - events[0].startsAt.getTime()).toBe(3 * 60 * 60 * 1000);
    expect(events[0].externalUrl).toContain("meetup.com/birminghampeople");
    expect(events[1].endsAt.getTime()).toBeGreaterThan(events[1].startsAt.getTime());
  });
});

describe("ICS extras", () => {
  it("unfolds lines and skips a vevent with no start", () => {
    const folded = `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:fold-1
SUMMARY:A long
  title
DTSTART:20261022T180000Z
DTEND:20261022T190000Z
END:VEVENT
BEGIN:VEVENT
UID:no-start
SUMMARY:Missing
END:VEVENT
END:VCALENDAR`;
    const parsed = parseIcsEvents(folded, "not a url");
    expect(parsed).toHaveLength(1);
    expect(parsed[0].title).toBe("A long title");
    expect(parsed[0].sourceKey.startsWith("live:ics:")).toBe(true);
  });

  it("defaults an end time when DTEND is missing", () => {
    const raw = `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:no-end
SUMMARY:Open
DTSTART:20261022T180000Z
END:VEVENT
END:VCALENDAR`;
    const [event] = parseIcsEvents(raw, "https://birminghamcathedral.com/calendar.ics");
    expect(event.endsAt.getTime() - event.startsAt.getTime()).toBe(60 * 60 * 1000);
  });
});

describe("live adapter", () => {
  it("records a failed feed without dropping a good ICS", async () => {
    const fetchFn: FetchLike = async (input) => {
      if (input.endsWith("/robots.txt")) {
        return { ok: true, status: 200, headers: { get: () => "text/plain" }, text: async () => "User-agent: *\nAllow: /\n" };
      }
      if (input.includes("calendar.ics")) {
        return { ok: true, status: 200, headers: { get: () => "text/calendar" }, text: async () => ICS };
      }
      return { ok: false, status: 500, headers: { get: () => "" }, text: async () => "nope" };
    };
    const harvest = await fetchLiveEvents(
      ["https://birminghamcathedral.com/calendar.ics", "https://www.meetup.com/find/?broken=1"],
      { fetchFn, pauseMs: 0 }
    );
    expect(harvest.events.some((e) => e.title === "Sung Eucharist")).toBe(true);
    expect(harvest.sources).toHaveLength(2);
    expect(harvest.sources.filter((s) => s.ok).length).toBe(1);
    expect(harvest.sources.some((s) => s.ok === false)).toBe(true);
  });

  it("does not fetch a host off the allowlist", async () => {
    const harvest = await fetchLiveEvents(["https://evil.example/events"], { fetchFn: async () => {
      throw new Error("should not fetch");
    }, pauseMs: 0 });
    expect(harvest.events).toHaveLength(0);
    expect(harvest.sources[0]?.error).toMatch(/allowlist/i);
  });

  it("harvests the restored filtered Meetup feeds while checking their path", async () => {
    const meetupUrl = "https://www.meetup.com/find/?keywords=christian&location=gb--Birmingham";
    const meetupHtml = `<html><script type="application/ld+json">${JSON.stringify({
      "@type": "Event",
      name: "DevOps Society - The Human API Workshop",
      startDate: "2026-11-12T18:00:00.000Z",
      endDate: "2026-11-12T20:00:00.000Z",
      url: "https://www.meetup.com/devops-society/events/316811039/",
      organizer: { name: "DevOps Society" },
      location: { name: "The Exchange", address: { addressLocality: "Birmingham" } }
    })}</script></html>`;
    const fetchFn: FetchLike = async (input) => {
      if (input.endsWith("/robots.txt")) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => "text/plain" },
          text: async () => "User-agent: *\nAllow: /\nDisallow: /*?keywords=*\nDisallow: /*&location=*\n"
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => "text/html; charset=utf-8" },
        text: async () => meetupHtml
      };
    };
    const harvest = await fetchLiveEvents([meetupUrl], { fetchFn, pauseMs: 0 });
    expect(harvest.sources).toEqual([
      expect.objectContaining({ url: meetupUrl, ok: true, eventCount: 1 })
    ]);
    expect(harvest.events).toHaveLength(1);
    expect(harvest.events[0].category).toBe("Social");
    expect(harvest.events[0].tags).toContain("Meetup");
    expect(harvest.events[0].tags).not.toContain("Christian");
    expect(harvest.events[0].title).toMatch(/DevOps Society/i);
    expect(harvest.events[0].externalUrl).toContain("meetup.com/devops-society");
    expect(harvest.events[0].needsTypeReview).toBe(false);
  });

  it("records Response too large and keeps zero events", async () => {
    const harvest = await fetchLiveEvents(["https://birminghamcathedral.com/calendar.ics"], {
      fetchFn: async (input) => {
        if (input.endsWith("/robots.txt")) {
          return { ok: true, status: 200, headers: { get: () => "text/plain" }, text: async () => "User-agent: *\nAllow: /\n" };
        }
        return {
          ok: true,
          status: 200,
          headers: { get: () => "text/calendar" },
          text: async () => "X".repeat(1024 * 1024 + 1)
        };
      },
      pauseMs: 0
    });
    expect(harvest.events).toHaveLength(0);
    expect(harvest.sources[0]?.error).toBe("Response too large.");
  });

  it("keeps 300 events from a 350-event ICS", async () => {
    const vevents = Array.from({ length: 350 }, (_, i) => {
      const n = String(i).padStart(3, "0");
      return `BEGIN:VEVENT
UID:bulk-${n}
SUMMARY:Event ${n}
DTSTART:20261022T180000Z
DTEND:20261022T190000Z
END:VEVENT`;
    }).join("\n");
    const ics = `BEGIN:VCALENDAR\n${vevents}\nEND:VCALENDAR`;
    const harvest = await fetchLiveEvents(["https://birminghamcathedral.com/calendar.ics"], {
      fetchFn: async (input) => {
        if (input.endsWith("/robots.txt")) {
          return { ok: true, status: 200, headers: { get: () => "text/plain" }, text: async () => "User-agent: *\nAllow: /\n" };
        }
        return { ok: true, status: 200, headers: { get: () => "text/calendar" }, text: async () => ics };
      },
      pauseMs: 0
    });
    expect(harvest.events).toHaveLength(300);
    expect(harvest.sources[0]?.eventCount).toBe(300);
  });
});

function sampleEvent(overrides: Partial<ScrapedEvent> & Pick<ScrapedEvent, "sourceKey" | "category">): ScrapedEvent {
  return {
    title: "Sample",
    organisationName: "Org",
    startsAt: new Date("2026-10-20T10:00:00Z"),
    endsAt: new Date("2026-10-20T11:00:00Z"),
    online: false,
    needsTypeReview: false,
    ...overrides
  };
}

describe("harvest select", () => {
  it("keeps unclassified events when Meetup is disabled and caps the run", () => {
    const enabled = new Set<Category>(["Faith"]);
    const unclassified = sampleEvent({
      sourceKey: "live:calendar.google.com:anon",
      category: "Social",
      needsTypeReview: true
    });
    const droppedMeetup = sampleEvent({ sourceKey: "live:meetup.com:known", category: "Social" });
    const kept = selectHarvestEvents([unclassified, droppedMeetup], [], enabled);
    expect(kept.events.map((e) => e.sourceKey)).toEqual(["live:calendar.google.com:anon"]);
    expect(kept.droppedDisabledCategory).toBe(1);
  });

  it("slices combined live and fixture events to the run cap", () => {
    const enabled = new Set<Category>(["Social"]);
    const live = Array.from({ length: RUN_EVENT_CAP + 10 }, (_, i) =>
      sampleEvent({
        sourceKey: `live:n:${i}`,
        category: "Social",
        title: `Sample event ${i}`,
        startsAt: new Date(Date.UTC(2026, 10, 1, 12, 0) + i * 60 * 60 * 1000)
      })
    );
    expect(selectHarvestEvents(live, [], enabled).events).toHaveLength(RUN_EVENT_CAP);
  });

  it("collapses cross-host near-duplicates keeping the first (Christian-first) row", () => {
    const start = new Date("2026-11-12T18:00:00+00:00");
    const faith = sampleEvent({
      sourceKey: "live:eventbrite.co.uk:faith",
      category: "Faith",
      title: "Praise and Worship Night",
      startsAt: start
    });
    const twin = sampleEvent({
      sourceKey: "live:meetup.com:twin",
      category: "Social",
      title: "Praise and Worship Night!!!",
      startsAt: new Date(start.getTime() + 5 * 60 * 1000)
    });
    const other = sampleEvent({
      sourceKey: "live:meetup.com:other",
      category: "Social",
      title: "Board Games",
      startsAt: start
    });
    const collapsed = collapseNearDuplicates([faith, twin, other]);
    expect(collapsed.droppedNearDupe).toBe(1);
    expect(collapsed.events.map((e) => e.sourceKey)).toEqual([
      "live:eventbrite.co.uk:faith",
      "live:meetup.com:other"
    ]);
    const selected = selectHarvestEvents([faith, twin, other], [], new Set(CATEGORIES));
    expect(selected.droppedNearDupe).toBe(1);
    expect(selected.events).toHaveLength(2);
  });
});

describe("type review notes", () => {
  it("detects and strips weak / unknown type notes", () => {
    const notes = `${TYPE_WEAK_NOTE}\n\nSource feed: https://example.com`;
    expect(notesNeedTypeReview(notes)).toBe(true);
    expect(stripTypeReviewNotes(notes)).toBe("Source feed: https://example.com");
    expect(notesNeedTypeReview(TYPE_REVIEW_NOTE)).toBe(true);
    expect(stripTypeReviewNotes(TYPE_REVIEW_NOTE)).toBeNull();
  });

  it("drops a search-page Christian label the title does not support, and keeps a real one", () => {
    const devops = settleScrapedType({
      title: "DevOps Society - The Human API Workshop",
      organisationName: "DevOps Society",
      category: "Faith",
      notes: `${TYPE_WEAK_NOTE}\n\nSource feed: https://www.meetup.com/find/?keywords=christian`
    });
    expect(devops.changed).toBe(true);
    expect(devops.category).toBe("Social");
    expect(devops.notes).not.toMatch(/confirm/i);
    expect(notesNeedTypeReview(devops.notes)).toBe(false);

    const prayer = settleScrapedType({
      title: "Sunday prayer night",
      organisationName: "City Church",
      category: "Faith",
      notes: TYPE_WEAK_NOTE
    });
    expect(prayer.changed).toBe(false);
    expect(prayer.category).toBe("Faith");
    expect(notesNeedTypeReview(prayer.notes)).toBe(true);
  });
});

describe("MSL SU event list", () => {
  it("parses Guild-style event cards and time ranges", () => {
    const range = parseMslTimeRange("11th November 6pm - 9pm", 2026, new Date("2026-12-03T12:00:00Z"));
    expect(range?.startsAt.toISOString()).toBe("2026-11-11T18:00:00.000Z");
    expect(range?.endsAt.toISOString()).toBe("2026-11-11T21:00:00.000Z");
    const openMic = parseMslTimeRange("8th December 7pm - 11pm", 2026, new Date("2026-12-03T12:00:00Z"));
    expect(openMic?.startsAt.toISOString()).toBe("2026-12-08T19:00:00.000Z");
    expect(openMic?.endsAt.toISOString()).toBe("2026-12-08T23:00:00.000Z");
    const across = parseMslTimeRange("27th November noon - 4th December 9am", 2026, new Date("2026-12-03T12:00:00Z"));
    expect(across?.startsAt.toISOString()).toBe("2026-11-27T12:00:00.000Z");
    expect(across?.endsAt.toISOString()).toBe("2026-12-04T09:00:00.000Z");
    const nextYear = parseMslTimeRange("11th January 5pm - 9pm", 2026, new Date("2026-12-03T12:00:00Z"));
    expect(nextYear?.startsAt.toISOString()).toBe("2027-01-11T17:00:00.000Z");
    expect(nextYear?.endsAt.toISOString()).toBe("2027-01-11T21:00:00.000Z");
    const html = `
      <div class="event_item item1">
        <dl>
          <dt><a href="/ents/event/14934/" class="msl_event_name">University Challenge Tryouts</a></dt>
          <dd class="msl_event_time">11th November 6pm - 9pm</dd>
          <dd class="msl_event_location">Guild Council Chambers</dd>
          <dd class="msl_event_description">Come and try out</dd>
        </dl>
      </div>`;
    const events = eventsFromMslHtml(html, "https://www.guildofstudents.com/events/");
    expect(events).toHaveLength(1);
    expect(events[0].title).toMatch(/University Challenge/i);
    expect(events[0].category).toBe("Social");
    expect(events[0].placeName).toMatch(/Guild Council/i);
    expect(events[0].externalUrl).toContain("/ents/event/14934/");
  });

  it("reads a What's On card and a time that ends on a later day", () => {
    const html = `
      <div class="event_item item33 itemOdd">
        <dl>
          <dt>
            <a href="/events/9273/9095/"><span class="msl_event_image"><img src="/asset/x.png" alt="" /></span></a>
            <a href="/events/9273/9095/" class="msl_event_name">BCU Live Sound Society Open Mic Night</a>
          </dt>
          <dd class="msl_event_time">8th December 7pm - 11pm</dd>
          <dd class="msl_event_location">Eagle and Ball - Upstairs area</dd>
          <dd class="msl_event_description">ALL WELCOME</dd>
        </dl>
      </div>`;
    const events = eventsFromMslHtml(html, "https://www.bcusu.com/whats-on/");
    expect(events).toHaveLength(1);
    expect(events[0].title).toMatch(/Open Mic/i);
    expect(events[0].placeName).toMatch(/Eagle and Ball/);
    expect(events[0].externalUrl).toBe("https://www.bcusu.com/events/9273/9095/");
    expect(events[0].startsAt.getUTCMonth()).toBe(11);
    expect(events[0].startsAt.getUTCHours()).toBe(19);
  });
});

describe("fixture gate", () => {
  it("yields no fixture- keys when SCRAPE_FIXTURES=0", () => {
    const previous = process.env.SCRAPE_FIXTURES;
    process.env.SCRAPE_FIXTURES = "0";
    try {
      expect(fixtureEvents()).toEqual([]);
    } finally {
      if (previous === undefined) delete process.env.SCRAPE_FIXTURES;
      else process.env.SCRAPE_FIXTURES = previous;
    }
  });
});

describe("scrape lock helper", () => {
  it("treats an empty RETURNING set as not acquired", () => {
    expect(scrapeLockAcquired([])).toBe(false);
    expect(scrapeLockAcquired([{ id: "scrape" }])).toBe(true);
    expect(scrapeLockUntil(0).getTime()).toBe(5 * 60 * 1000);
  });
});

describe("destruction / robust capture", () => {
  it("strips HTML descriptions and keeps readable notes", () => {
    expect(stripHtml("<p>Hello<br/>world</p><script>x()</script>")).toMatch(/Hello/);
    expect(stripHtml("<p>Hello<br/>world</p><script>x()</script>")).not.toMatch(/script/i);
  });

  it("keeps GEO, organiser CN, categories, and skips cancelled ICS rows", () => {
    const raw = `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:geo-1
SUMMARY:Lunch club
DESCRIPTION:<p>Soup &amp; bread</p>
DTSTART:20261110T120000Z
DTEND:20261110T130000Z
LOCATION:Carrs Lane
GEO:52.479;-1.895
ORGANIZER;CN=Carrs Lane Church:MAILTO:hello@carrslane.co.uk
CATEGORIES:Community,Food
END:VEVENT
BEGIN:VEVENT
UID:cancel-1
SUMMARY:Cancelled talk
STATUS:CANCELLED
DTSTART:20261111T120000Z
END:VEVENT
END:VCALENDAR`;
    const events = parseIcsEvents(raw, "https://carrslane.co.uk/calendar.ics");
    expect(events).toHaveLength(1);
    expect(events[0].lat).toBeCloseTo(52.479);
    expect(events[0].lng).toBeCloseTo(-1.895);
    expect(events[0].organisationName).toBe("Carrs Lane Church");
    expect(events[0].notes).toMatch(/Soup/);
    expect(events[0].notes).toMatch(/Categories:/);
    expect(events[0].fetchedFrom).toContain("carrslane.co.uk");
  });

  it("walks ItemList → ListItem → item Event nodes (Eventbrite-style)", () => {
    const payload = {
      "@type": "ItemList",
      itemListElement: [
        {
          "@type": "ListItem",
          position: 1,
          item: {
            "@type": "Event",
            name: "Mind Body Spirit Festival",
            startDate: "2026-11-20T10:00:00Z",
            endDate: "2026-11-20T18:00:00Z",
            url: "https://www.eventbrite.co.uk/e/example"
          }
        }
      ]
    };
    const events = eventsFromJsonLd(payload, "https://www.eventbrite.co.uk/d/united-kingdom--birmingham/all-events/");
    expect(events).toHaveLength(1);
    expect(events[0]?.title).toBe("Mind Body Spirit Festival");
  });

  it("reads PostalAddress, offers, VirtualLocation, and trailing-comma JSON-LD", () => {
    const html = `<script type="application/ld+json">{
  "@type": "Event",
  "name": "Founders breakfast",
  "startDate": "2026-11-12T08:00:00Z",
  "endDate": "2026-11-12T09:30:00Z",
  "description": "<p>Coffee &amp; chat</p>",
  "eventAttendanceMode": "https://schema.org/OnlineEventAttendanceMode",
  "location": {
    "@type": "VirtualLocation",
    "name": "Zoom",
    "url": "https://zoom.example/x"
  },
  "organizer": { "name": "Impact Hub Birmingham" },
  "offers": { "price": "0", "priceCurrency": "GBP", "availability": "https://schema.org/InStock" },
}</script>
<script type="application/ld+json">{"@type":"Event","name":"Street food","startDate":"2026-11-13T17:00:00Z","location":{"@type":"Place","name":"Digbeth","address":{"@type":"PostalAddress","streetAddress":"Floodgate St","addressLocality":"Birmingham","postalCode":"B5 5SA"},"geo":{"@type":"GeoCoordinates","latitude":52.475,"longitude":-1.886}}}</script>`;
    const events = extractJsonLdScripts(html).flatMap((block) =>
      eventsFromJsonLd(block, "https://birmingham.impacthub.net/events")
    );
    expect(events).toHaveLength(2);
    expect(events[0].online).toBe(true);
    expect(events[0].notes).toMatch(/Coffee/);
    expect(events[0].notes).toMatch(/Price: 0 GBP/);
    expect(events[1].placeName).toMatch(/Digbeth/);
    expect(events[1].placeName).toMatch(/B5 5SA/);
    expect(events[1].lat).toBeCloseTo(52.475);
    expect(events[1].lng).toBeCloseTo(-1.886);
  });

  it("walks itemListElement nests and survives one broken script beside a good one", () => {
    const html = `<script type="application/ld+json">NOPE</script>
<script type="application/ld+json">${JSON.stringify({
      "@type": "ItemList",
      itemListElement: [
        {
          "@type": "Event",
          name: "Nested panel",
          startDate: "2026-11-14T18:00:00Z",
          organizer: { name: "Aston SU" }
        }
      ]
    })}</script>`;
    const events = extractJsonLdScripts(html).flatMap((b) => eventsFromJsonLd(b, "https://www.astonsu.com/events/"));
    expect(events).toHaveLength(1);
    expect(events[0].title).toBe("Nested panel");
  });

  it("survives a mixed live harvest where robots block, timeout, empty, and good feeds all appear", async () => {
    const fetchFn: FetchLike = async (input) => {
      if (input.endsWith("/robots.txt")) {
        if (input.includes("meetup.com")) {
          return {
            ok: true,
            status: 200,
            headers: { get: () => "text/plain" },
            text: async () => "User-agent: *\nDisallow: /find\n"
          };
        }
        return {
          ok: true,
          status: 200,
          headers: { get: () => "text/plain" },
          text: async () => "User-agent: *\nAllow: /\n"
        };
      }
      if (input.includes("calendar.ics")) {
        return { ok: true, status: 200, headers: { get: () => "text/calendar" }, text: async () => ICS };
      }
      if (input.includes("empty")) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => "text/html" },
          text: async () => "<html><body>no events</body></html>"
        };
      }
      const err = new Error("Aborted");
      err.name = "AbortError";
      throw err;
    };
    const harvest = await fetchLiveEvents(
      [
        "https://birminghamcathedral.com/calendar.ics",
        "https://www.meetup.com/find/?location=gb--Birmingham",
        "https://birminghamcathedral.com/empty",
        "https://www.birmingham.ac.uk/events"
      ],
      { fetchFn, pauseMs: 0 }
    );
    expect(harvest.events.some((e) => e.title === "Sung Eucharist")).toBe(true);
    expect(harvest.events.every((e) => e.notes?.includes("Source feed:"))).toBe(true);
    expect(harvest.sources).toHaveLength(4);
    expect(harvest.sources.filter((s) => s.ok && s.eventCount > 0)).toHaveLength(1);
    expect(harvest.sources.some((s) => s.error?.match(/robots/i))).toBe(true);
    expect(harvest.sources.some((s) => s.error?.match(/Timed out/i))).toBe(true);
    expect(harvest.sources.some((s) => s.error?.match(/No calendar events/i))).toBe(true);
  });

  it("reports robots denial, robots connection failure, and Cloudflare challenges separately", async () => {
    const reply = (status: number, body: string, extra: Record<string, string> = {}) => ({
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (name: string) => ({ "content-type": "text/plain", ...extra }[name.toLowerCase()] ?? null) },
      text: async () => body
    });
    const fetchFn: FetchLike = async (input) => {
      if (input.includes("robots-denied.example") && input.endsWith("/robots.txt")) return reply(200, "User-agent: *\nDisallow: /\n");
      if (input.includes("robots-failed.example")) throw new Error("connection reset");
      if (input.includes("robots-challenge.example") && input.endsWith("/robots.txt")) return reply(403, "challenge", { "cf-mitigated": "challenge" });
      if (input.includes("page-challenge.example") && input.endsWith("/robots.txt")) return reply(200, "User-agent: *\nAllow: /\n");
      return reply(403, "challenge", { "cf-mitigated": "challenge" });
    };
    const harvest = await fetchLiveEvents([
      "https://robots-denied.example/events/one",
      "https://robots-failed.example/events/two",
      "https://robots-challenge.example/events/three",
      "https://page-challenge.example/events/four"
    ], { fetchFn, pauseMs: 0, publicSingleUrl: true });
    expect(harvest.sources.map((source) => source.error)).toEqual([
      "robots.txt disallows this page. Try the site's direct iCal (.ics) feed or add the event manually.",
      "Could not connect to robots.txt. Check the URL or try again.",
      "Cloudflare blocked access to robots.txt. Use an official iCal feed or add the event manually.",
      "The site presented a Cloudflare browser challenge. Use an official iCal feed or add the event manually."
    ]);
  });

  it("asks for robots.txt as plain text when the site refuses other formats", async () => {
    const seen: { url: string; accept: string }[] = [];
    const card = `<div class="event_item"><dl><a class="msl_event_name" href="/events/1/">Open Mic Night</a><dd class="msl_event_time">8th December 7pm - 11pm</dd><dd class="msl_event_location">Birmingham</dd></dl></div>`;
    const fetchFn: FetchLike = async (input, init) => {
      const accept = init?.headers?.Accept ?? "";
      seen.push({ url: input, accept });
      if (input.endsWith("/robots.txt")) {
        if (!accept.includes("text/plain")) {
          return { ok: false, status: 406, headers: { get: () => "text/html" }, text: async () => "not acceptable" };
        }
        return {
          ok: true,
          status: 200,
          headers: { get: () => "text/plain" },
          text: async () => "User-agent: *\nDisallow: /photos/\n"
        };
      }
      return { ok: true, status: 200, headers: { get: () => "text/html" }, text: async () => card };
    };
    const harvest = await fetchLiveEvents(["https://plain-robots.example/whats-on/"], {
      fetchFn,
      pauseMs: 0,
      publicSingleUrl: true
    });
    expect(seen.find((row) => row.url.endsWith("/robots.txt"))?.accept).toContain("text/plain");
    expect(seen.find((row) => row.url.endsWith("/whats-on/"))?.accept).toContain("text/html");
    expect(harvest.sources.map((source) => source.ok)).toEqual([true]);
    expect(harvest.events.map((event) => event.title)).toEqual(["Open Mic Night"]);
  });

  it("honours a specific robots Allow rule for direct iCal feed paths", async () => {
    const requested: string[] = [];
    const feed = `BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:carols\nSUMMARY:Carols at Birmingham\nDTSTART;TZID=Europe/London:20261206T170000\nDTEND;TZID=Europe/London:20261206T203000\nLOCATION:Birmingham\nEND:VEVENT\nEND:VCALENDAR`;
    const fetchFn: FetchLike = async (input) => {
      requested.push(input);
      if (input.endsWith("/robots.txt")) return {
        ok: true, status: 200, headers: { get: () => "text/plain" },
        text: async () => "User-agent: *\nDisallow: /\nAllow: /ical/*.ics*\n"
      };
      if (input.endsWith(".ics")) return {
        ok: true, status: 200, headers: { get: () => "text/calendar" }, text: async () => feed
      };
      return { ok: true, status: 200, headers: { get: () => "text/html" }, text: async () => "<html></html>" };
    };
    const harvest = await fetchLiveEvents([
      "https://gasstreet.churchsuite.com/events/tncebvhx",
      "https://gasstreet.churchsuite.com/ical/carols.ics"
    ], { fetchFn, pauseMs: 0, publicSingleUrl: true });
    expect(requested).not.toContain("https://gasstreet.churchsuite.com/events/tncebvhx");
    expect(requested).toContain("https://gasstreet.churchsuite.com/ical/carols.ics");
    expect(harvest.events.map((event) => event.title)).toEqual(["Carols at Birmingham"]);
  });

  it("parses Event microdata and discovers same-host ICS links", () => {
    const html = `
      <div itemscope itemtype="https://schema.org/Event">
        <span itemprop="name">Evening prayer</span>
        <meta itemprop="startDate" content="2026-11-15T18:00:00Z" />
        <meta itemprop="endDate" content="2026-11-15T18:45:00Z" />
        <span itemprop="location">Cathedral</span>
      </div>
      <a href="/feeds/whats-on.ics" type="text/calendar">ICS</a>
      <a href="https://evil.example/x.ics">skip</a>
    `;
    const events = eventsFromMicrodata(html, "https://birminghamcathedral.com/whats-on/");
    expect(events).toHaveLength(1);
    expect(events[0]?.title).toBe("Evening prayer");
    const links = discoverCalendarLinks(html, "https://birminghamcathedral.com/whats-on/");
    expect(links).toEqual(["https://birminghamcathedral.com/feeds/whats-on.ics"]);
  });

  it("follows linked ICS when HTML has no JSON-LD events", async () => {
    const fetchFn: FetchLike = async (input) => {
      if (input.endsWith("/robots.txt")) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => "text/plain" },
          text: async () => "User-agent: *\nAllow: /\n"
        };
      }
      if (input.includes("whats-on.ics")) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => "text/calendar" },
          text: async () => `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:linked-1
SUMMARY:Linked ICS service
DTSTART:20261120T110000Z
DTEND:20261120T120000Z
END:VEVENT
END:VCALENDAR`
        };
      }
      return {
        ok: true,
        status: 200,
        headers: { get: () => "text/html" },
        text: async () =>
          `<html><body><a href="/feeds/whats-on.ics" type="text/calendar">cal</a></body></html>`
      };
    };
    const harvest = await fetchLiveEvents(["https://birminghamcathedral.com/whats-on/"], {
      fetchFn,
      pauseMs: 0
    });
    expect(harvest.events.some((e) => e.title === "Linked ICS service")).toBe(true);
    expect(harvest.sources[0]?.eventCount).toBeGreaterThan(0);
  });

  it("builds a day × source coverage report for last week and next week", () => {
    const now = londonDate(2026, 11, 8, 12, 0);
    const events: ScrapedEvent[] = [
      sampleEvent({
        sourceKey: "live:birminghamcathedral.com:a",
        category: "Faith",
        title: "Past service",
        startsAt: londonDate(2026, 11, 5, 11, 0),
        endsAt: londonDate(2026, 11, 5, 12, 0),
        fetchedFrom: "https://birminghamcathedral.com/calendar.ics"
      }),
      sampleEvent({
        sourceKey: "live:meetup.com:b",
        category: "Social",
        title: "Tomorrow walk",
        startsAt: londonDate(2026, 11, 9, 12, 0),
        endsAt: londonDate(2026, 11, 9, 15, 0),
        fetchedFrom: MEETUP_BIRMINGHAM_FIND_URL
      }),
      sampleEvent({
        sourceKey: "fixture-x",
        category: "Social",
        title: "Demo tonight",
        startsAt: londonDate(2026, 11, 8, 19, 0),
        endsAt: londonDate(2026, 11, 8, 21, 0)
      })
    ];
    const report = buildCoverageReport(events, now);
    expect(report.lastWeek.total).toBe(1);
    expect(report.nextWeek.total).toBe(2);
    expect(report.nextWeek.days[0]?.total).toBe(1); // today
    expect(report.nextWeek.days[1]?.bySource[0]?.source).toBe("meetup.com");
    // 2026-11-08 is a Sunday → this week Mon 2 Nov – Sun 8 Nov
    expect(report.thisWeek.from).toBe("2026-11-02");
    expect(report.thisWeek.to).toBe("2026-11-08");
    expect(report.thisWeek.total).toBe(2); // past service + demo tonight
    expect(report.thisWeek.byCategory.Faith).toBe(1);
    expect(report.thisMonth.days).toHaveLength(30); // November
    expect(report.thisMonth.days[7]?.total).toBe(1); // day 8
    const text = formatCoverageReport(report);
    expect(text).toMatch(/THIS WEEK/);
    expect(text).toMatch(/THIS MONTH/);
    expect(text).toMatch(/LAST 7 DAYS/);
    expect(text).toMatch(/NEXT 7 DAYS/);
    expect(text).toMatch(/birminghamcathedral\.com/);
    expect(text).toMatch(/meetup\.com/);
    expect(text).toMatch(/demo fixtures/);
  });
});

describe("scrape run record", () => {
  it("reads an older feed list and a newer record that keeps listing names", () => {
    const older = parseRunRecord(JSON.stringify([{ url: "https://www.bcusu.com/whats-on/", ok: false, eventCount: 0, error: "robots.txt returned HTTP 406" }]));
    expect(older.namesKept).toBe(false);
    expect(older.feeds).toHaveLength(1);
    const note = { title: "Open Mic", startsAt: "2026-12-08T19:00:00.000Z", url: "https://www.bcusu.com/events/1/", host: "bcusu.com", outcome: "new" as const };
    const newer = parseRunRecord(encodeRunRecord([{ url: "https://www.bcusu.com/whats-on/", ok: true, eventCount: 1 }], [note]));
    expect(newer.namesKept).toBe(true);
    expect(newer.listings[0]?.title).toBe("Open Mic");
  });

  it("groups failed and empty pages by site and suggests a next step", () => {
    expect(nextStepFor("The event page returned HTTP 404.")).toMatch(/gone/i);
    const sites = feedSiteReport([
      {
        startedAt: new Date("2026-12-03T20:00:00Z"),
        sourceResults: JSON.stringify([
          { url: "https://www.meetup.com/one/", ok: true, eventCount: 12 },
          { url: "https://www.meetup.com/two/", ok: false, eventCount: 0, error: "Timed out." },
          { url: "https://www.bcusu.com/eventscalendar/", ok: true, eventCount: 0, error: "No calendar events in this response." }
        ])
      },
      {
        startedAt: new Date("2026-12-02T20:00:00Z"),
        sourceResults: JSON.stringify([
          { url: "https://www.meetup.com/two/", ok: false, eventCount: 0, error: "Timed out." }
        ])
      }
    ]);
    expect(sites.map((site) => site.host)).toEqual(["meetup.com", "bcusu.com"]);
    expect(sites[0]).toMatchObject({ failed: 1, empty: 0 });
    expect(sites[0]?.pages).toHaveLength(1);
    expect(sites[1]?.empty).toBe(1);
    expect(sites[1]?.nextStep).toMatch(/no listings/i);
    const watched = watchedFeedUrls([
      {
        startedAt: new Date("2026-12-03T21:00:00Z"),
        sourceResults: JSON.stringify([
          { url: "https://www.eventbrite.co.uk/e/open-mic-123", ok: false, eventCount: 0, error: "HTTP 405" }
        ])
      }
    ]);
    const kept = feedSiteReport(
      [
        {
          startedAt: new Date("2026-12-03T21:00:00Z"),
          sourceResults: JSON.stringify([
            { url: "https://www.bcusu.com/whats-on/", ok: false, eventCount: 0, error: "Timed out." },
            { url: "https://www.bcusu.com/eventscalendar/", ok: true, eventCount: 0, error: "No calendar events in this response." },
            { url: "https://www.eventbrite.co.uk/d/united-kingdom--birmingham/all-events/", ok: false, eventCount: 0, error: "HTTP 405" },
            { url: "https://www.eventbrite.co.uk/e/open-mic-123", ok: false, eventCount: 0, error: "HTTP 405" }
          ])
        }
      ],
      watched
    );
    const pages = kept.flatMap((site) => site.pages.map((page) => page.url));
    expect(pages).toContain("https://www.bcusu.com/whats-on/");
    expect(pages).toContain("https://www.eventbrite.co.uk/e/open-mic-123");
    expect(pages).not.toContain("https://www.bcusu.com/eventscalendar/");
    expect(pages.some((url) => url.includes("/d/"))).toBe(false);
  });
});
