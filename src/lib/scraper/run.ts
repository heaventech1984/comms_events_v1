import { isHttpUrl, LIMITS } from "../security";
import { prisma } from "../db";
import { writeAudit } from "../audit";
import { categoryEnabledKey, type ScraperCategory, SCRAPER_CATEGORIES } from "../constants";
import { dropEndedStars } from "../stars";
import { persistCleanPriorityUrls } from "../settings";
import { scrapeDecision } from "./apply";
import { preferExternalUrl, preferNotes, preferPlace } from "./enrich";
import { fixtureEvents } from "./fixtures";
import { selectHarvestEvents } from "./harvest";
import { loadClockMisses, saveClockMisses } from "./clock-misses";
import {
  backfillPendingDateOnlyTimes,
  DETAIL_TIME_CAP,
  discardPendingSpans,
  enrichDateOnlyEvents,
  expandSeriesEvents,
  inReviewWeek,
  splitPendingSeriesSpans
} from "./detail-time";
import { parseScrapeRadiusMiles, urlWithinRadius } from "./geo";
import { fetchLiveEvents, type SourceResult } from "./live-adapter";
import { encodeRunRecord, listingNote, type ListingNote } from "./run-record";
import { discoverEventbriteUrls, forceEventbritePending, upcomingEventbriteEvents } from "./eventbrite-search";
import { parseEventbriteSearchConfig, shouldRunEventbriteSearch } from "./eventbrite-settings";
import { claimScrapeLock, releaseScrapeLock } from "./lock";
import { clip, stripHtml } from "./text";
import { encodeTags, inferTags, withAttendance, withCostDefault } from "../tags";

function nameKey(name: string) {
  return name.trim().toLowerCase();
}

export async function runScraper(opts: {
  trigger: "MANUAL" | "SCHEDULED";
  actorId?: string | null;
  eventbriteOnly?: boolean;
}) {
  const eventbriteOnly = opts.eventbriteOnly === true;
  await claimScrapeLock();
  let runId: string | null = null;
  const counts = {
    createdCount: 0,
    updatedCount: 0,
    discardedByRule: 0,
    leftPending: 0,
    publishedCount: 0,
    skippedHumanEdited: 0
  };
  let sources: SourceResult[] = [];
  let listings: ListingNote[] = [];

  try {
    const run = await prisma.scraperRun.create({
      data: {
        trigger: opts.trigger,
        status: "RUNNING"
      }
    });
    runId = run.id;
    const settings = await prisma.settings.findUnique({ where: { id: "default" } });
    const radiusMiles = parseScrapeRadiusMiles(settings?.scrapeRadiusMiles);
    const urls = eventbriteOnly
      ? []
      : (await persistCleanPriorityUrls(opts.actorId)).urls.filter((url) => urlWithinRadius(url, radiusMiles));
    await prisma.scraperRun.update({
      where: { id: runId },
      data: { priorityUrlsSnapshot: JSON.stringify(urls) }
    });

    const enabled = new Set<ScraperCategory>();
    if (settings) {
      for (const category of SCRAPER_CATEGORIES) {
        if (settings[categoryEnabledKey(category)]) enabled.add(category);
      }
    } else {
      SCRAPER_CATEGORIES.forEach((c) => enabled.add(c));
    }

    const live = eventbriteOnly
      ? { events: [], sources: [] as SourceResult[], droppedGeo: 0, dropped: [] }
      : await fetchLiveEvents(urls, { radiusMiles });
    const eventbriteConfig = parseEventbriteSearchConfig(settings?.eventbriteSearchConfig);
    const searchEventbrite = eventbriteOnly
      ? eventbriteConfig.enabled
      : shouldRunEventbriteSearch(eventbriteConfig, opts.trigger);
    const eventbriteDiscovery = process.env.SCRAPE_LIVE === "0" || !searchEventbrite
      ? { urls: [], sources: [] as SourceResult[] }
      : await discoverEventbriteUrls(undefined, fetch, eventbriteConfig);
    const eventbriteLive = eventbriteDiscovery.urls.length
      ? await fetchLiveEvents(eventbriteDiscovery.urls, { radiusMiles })
      : { events: [], sources: [], droppedGeo: 0, dropped: [] };
    // Search-discovered Eventbrite pages always enter Pending for a human check.
    const eventbriteEvents = forceEventbritePending(upcomingEventbriteEvents(eventbriteLive.events));
    sources = [...live.sources, ...eventbriteDiscovery.sources, ...eventbriteLive.sources];
    const droppedGeo = live.droppedGeo + eventbriteLive.droppedGeo;
    const geoDropped = [...live.dropped, ...eventbriteLive.dropped];
    const harvest = selectHarvestEvents(
      [...live.events, ...eventbriteEvents],
      eventbriteOnly ? [] : fixtureEvents(),
      enabled
    );
    let events = harvest.events;
    if (!eventbriteOnly && process.env.SCRAPE_LIVE !== "0") {
      const budget = { left: DETAIL_TIME_CAP };
      const pauseMs = Number(process.env.SCRAPE_PAUSE_MS ?? "1500") || 1500;
      const missedUrls = loadClockMisses();
      // The week on the Pending screen is opened before a large new harvest spends the allowance.
      await backfillPendingDateOnlyTimes({ budget, pauseMs, missedUrls, week: "only" });
      const weekFirst = [...events].sort((a, b) => {
        const aw = inReviewWeek(a.startsAt) ? 0 : 1;
        const bw = inReviewWeek(b.startsAt) ? 0 : 1;
        if (aw !== bw) return aw - bw;
        return a.startsAt.getTime() - b.startsAt.getTime();
      });
      const enriched = await enrichDateOnlyEvents(weekFirst, { budget, pauseMs, missedUrls });
      const byKey = new Map(enriched.events.map((event) => [event.sourceKey, event]));
      events = events.map((event) => byKey.get(event.sourceKey) ?? event);
      const series = await expandSeriesEvents(events, { budget, pauseMs });
      events = series.events;
      await discardPendingSpans(series.retiredKeys);
      await backfillPendingDateOnlyTimes({
        budget,
        pauseMs,
        missedUrls,
        week: "outside",
        skipSourceKeys: new Set(events.map((event) => event.sourceKey))
      });
      await splitPendingSeriesSpans({ budget, pauseMs, skipUrls: new Set(series.splitUrls) });
      saveClockMisses(missedUrls);
    }
    const droppedDisabledCategory = harvest.droppedDisabledCategory;
    const droppedNearDupe = harvest.droppedNearDupe;
    listings = [
      ...geoDropped.map((event) => listingNote(event, "outside-miles")),
      ...harvest.droppedDisabled.map((event) => listingNote(event, "type-off")),
      ...harvest.droppedNear.map((event) => listingNote(event, "near-duplicate"))
    ];

    const organisations = await prisma.organisation.findMany();
    const orgByKey = new Map(organisations.map((o) => [o.nameKey, o]));

    for (const incoming of events) {
      const key = nameKey(incoming.organisationName);
      let org = orgByKey.get(key);
      if (!org) {
        org = await prisma.organisation.create({
          data: {
            name: incoming.organisationName.trim(),
            nameKey: key,
            status: "STANDARD"
          }
        });
        orgByKey.set(key, org);
      }
      const existingEvent = await prisma.event.findUnique({
        where: { sourceKey: incoming.sourceKey }
      });
      const decision = scrapeDecision(existingEvent?.status, org.status, {
        humanEditedAt: existingEvent?.humanEditedAt,
        needsTypeReview: incoming.needsTypeReview,
        forcePending: incoming.forcePending
      });
      const incomingUrl = safeExternalUrl(incoming.externalUrl);
      const incomingNotes = incoming.notes
        ? clip(stripHtml(incoming.notes), LIMITS.textLength)
        : null;
      const fields = {
        title: incoming.title,
        organisationName: incoming.organisationName,
        organisationId: org.id,
        category: incoming.category,
        tags: encodeTags(
          withAttendance(
            withCostDefault(
              incoming.tags ??
                inferTags({
                  title: incoming.title,
                  organisationName: incoming.organisationName,
                  notes: incoming.notes,
                  externalUrl: incoming.externalUrl,
                  online: incoming.online
                }),
              `${incoming.title}\n${incoming.notes ?? ""}`
            ),
            incoming.online
          )
        ),
        startsAt: incoming.startsAt,
        endsAt: incoming.endsAt,
        online: incoming.online,
        // Refresh place / link / notes when the feed has more detail; keep prior when thin.
        placeName: preferPlace(incoming.placeName, existingEvent?.placeName),
        lat: incoming.lat ?? existingEvent?.lat ?? null,
        lng: incoming.lng ?? existingEvent?.lng ?? null,
        externalUrl: preferExternalUrl(incomingUrl, existingEvent?.externalUrl),
        notes: preferNotes(incomingNotes, existingEvent?.notes)
      };
      if (decision.action === "skip-discarded") continue;
      if (decision.action === "skip-human-edited") {
        counts.skippedHumanEdited += 1;
        if (existingEvent) listings.push(listingNote(existingEvent, "edited"));
        continue;
      }
      if (decision.action === "update" && existingEvent) {
        await prisma.event.update({ where: { id: existingEvent.id }, data: fields });
        counts.updatedCount += 1;
        continue;
      }
      const status = decision.status ?? "PENDING";
      if (status === "PUBLISHED") counts.publishedCount += 1;
      else if (status === "DISCARDED") counts.discardedByRule += 1;
      else counts.leftPending += 1;
      await prisma.event.create({
        data: {
          sourceKey: incoming.sourceKey,
          ...fields,
          status,
          recurrence: "NONE"
        }
      });
      counts.createdCount += 1;
      listings.push(listingNote(incoming, "new"));
    }

    if (!eventbriteOnly) await dropEndedStars();
    await prisma.scraperRun.update({
      where: { id: runId },
      data: {
        ...counts,
        droppedGeo,
        droppedNearDupe,
        droppedDisabledCategory,
        sourceResults: encodeRunRecord(sources, listings),
        status: "OK",
        finishedAt: new Date()
      }
    });
    await writeAudit({
      actorId: opts.actorId ?? null,
      action: "scraper.run",
      entityType: "ScraperRun",
      entityId: runId,
      summary: `${opts.eventbriteOnly ? "MANUAL Eventbrite-only" : opts.trigger} scraper created ${counts.createdCount}, updated ${counts.updatedCount}, skipped ${counts.skippedHumanEdited} human-edited`
    });
    return {
      id: runId,
      ...counts,
      sources,
      listings,
      droppedDisabledCategory,
      droppedNearDupe,
      droppedGeo,
      status: "OK" as const
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Scraper failed";
    if (runId) {
      await prisma.scraperRun.update({
        where: { id: runId },
        data: {
          status: "ERROR",
          errorText: message,
          sourceResults: encodeRunRecord(sources, listings),
          finishedAt: new Date()
        }
      });
    }
    throw error;
  } finally {
    await releaseScrapeLock();
  }
}

function safeExternalUrl(value: string | null | undefined): string | null {
  return value && isHttpUrl(value) ? value : null;
}
