import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getSettings, persistCleanPriorityUrls } from "@/lib/settings";
import { ALLOWED_HOSTS } from "@/lib/scraper/allowlist";
import { buildCoverageReport, type CoverageDay, type CoverageWindow } from "@/lib/scraper/coverage-report";
import { droppedPriorityUrlMessage, runFinishedSummary } from "@/lib/scraper/priority-copy";
import { parseRunRecord } from "@/lib/scraper/run-record";
import { RecentRuns } from "@/components/ScrapeResultCard";
import { notesNeedTypeReview } from "@/lib/scraper/type-review";
import { ScraperForm } from "@/components/ScraperForm";
import { addDays, formatDateTime, londonDate, londonParts } from "@/lib/time";
import { SCRAPER_CATEGORIES, type ScraperCategory } from "@/lib/constants";
import type { ScrapedEvent } from "@/lib/scraper/types";
import { ScraperSourceHistory } from "@/components/ScraperSourceHistory";
import { DISCOVERY_PACK, frozenDiscoveryUrls, MEETUP_SEARCH_GROUPS } from "@/lib/scraper/discovery-pack";

async function loadCoverageEvents(): Promise<ScrapedEvent[]> {
  const now = new Date();
  const parts = londonParts(now);
  const today = londonDate(parts.year, parts.month, parts.day, 0, 0);
  const monthStart = londonDate(parts.year, parts.month, 1, 0, 0);
  const from = addDays(monthStart, -14);
  const to = addDays(today, 8);
  const rows = await prisma.event.findMany({
    where: { startsAt: { gte: from, lt: to } },
    orderBy: { startsAt: "asc" }
  });
  return rows.map((row) => {
    const fromNotes = row.notes?.match(/^Source feed:\s*(.+)$/m)?.[1]?.trim() ?? null;
    return {
      sourceKey: row.sourceKey ?? `db:${row.id}`,
      title: row.title,
      organisationName: row.organisationName,
      category: row.category as ScraperCategory,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      online: row.online,
      placeName: row.placeName,
      lat: row.lat,
      lng: row.lng,
      externalUrl: row.externalUrl,
      notes: row.notes,
      fetchedFrom: fromNotes,
      needsTypeReview: notesNeedTypeReview(row.notes)
    };
  });
}

function categorySummary(window: CoverageWindow): string {
  return SCRAPER_CATEGORIES.map((c) => `${c} ${window.byCategory[c]}`).join(" · ");
}

function DayTable({ days, showEmpty }: { days: CoverageDay[]; showEmpty: boolean }) {
  const rows = showEmpty ? days : days.filter((d) => d.total > 0);
  if (!rows.length) return <p className="muted">No events in this window.</p>;
  return (
    <div className="table-wrap">
      <table className="data stack-sm">
        <thead>
          <tr>
            <th>Day</th>
            <th>Total</th>
            <th>By type</th>
            <th>Sources</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((day) => (
            <tr key={day.dayKey}>
              <td className="date" data-label="Day">
                {day.label}
              </td>
              <td className="num" data-label="Total">
                {day.total}
              </td>
              <td data-label="By type">
                {SCRAPER_CATEGORIES.filter((c) => day.byCategory[c] > 0)
                  .map((c) => `${c} ${day.byCategory[c]}`)
                  .join(" · ") || "—"}
              </td>
              <td data-label="Sources">
                {day.bySource.length === 0
                  ? "—"
                  : day.bySource.map((s) => `${s.source} (${s.count})`).join("; ")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function ScraperPage() {
  const user = await requireUser(["admin"]);
  const cleaned = await persistCleanPriorityUrls(user.id);
  const settings = await getSettings();
  const runs = await prisma.scraperRun.findMany({ orderBy: { startedAt: "desc" }, take: 8 });
  const droppedNotice = droppedPriorityUrlMessage(cleaned.dropped);
  const coverageEvents = await loadCoverageEvents();
  const coverage = buildCoverageReport(coverageEvents);
  const weakInWindow = coverageEvents.filter((e) => e.needsTypeReview).length;
  const pendingRows = await prisma.event.findMany({
    where: { status: "PENDING" },
    select: { notes: true }
  });
  const pendingOpen = pendingRows.length;
  const pendingNeedsType = pendingRows.filter((row) => notesNeedTypeReview(row.notes)).length;
  const latestOk = runs.find((r) => r.status === "OK");
  const importedSources = await prisma.auditLog.findMany({ where: { action: "event.import-from-page" }, orderBy: { at: "desc" }, take: 100, select: { id: true, summary: true } });
  const builtInSources = DISCOVERY_PACK.filter((feed) => !feed.label.startsWith("Meetup "));
  const studentFeedLabels = new Set(["Guild of Students events", "BCU SU what's on", "Allevents education"]);
  const discoverySources = [
    { label: "Faith and church calendars", feeds: builtInSources.filter((feed) => feed.category === "Faith").map((feed) => feed.label) },
    { label: "Professional and business", feeds: builtInSources.filter((feed) => feed.category === "Professional").map((feed) => feed.label) },
    { label: "University and student sites", feeds: builtInSources.filter((feed) => studentFeedLabels.has(feed.label)).map((feed) => feed.label) },
    {
      label: "Social, activities, and regional listings",
      feeds: builtInSources.filter((feed) => feed.category === "Social" && !studentFeedLabels.has(feed.label)).map((feed) => feed.label)
    }
  ].filter((group) => group.feeds.length > 0);

  return (
    <main className="stack">
      <div className="page-head">
        <h1>Scraper settings</h1>
        <p className="lede">
          Daily run at 05:00 Europe/London via cron. Run now always fetches the frozen Birmingham discovery pack, then
          any extras in the box below. Re-runs refresh place and Event Link when the feed has them. Demo events run
          unless SCRAPE_FIXTURES=0. Live feeds are allowlisted https only — not an open crawl of the whole web.
        </p>
        {cleaned.stored.length === 0 ? (
          <p className="muted" data-testid="priority-empty">
            No extras saved — Run now still uses the built-in Birmingham pack ({cleaned.urls.length} feeds). Add an
            allowlisted https feed here only when something useful is missing.
          </p>
        ) : null}
      </div>
      <ScraperForm
        settings={settings}
        allowedHosts={[...ALLOWED_HOSTS].sort()}
        builtInFeedCount={frozenDiscoveryUrls().length}
        discoverySources={discoverySources}
        meetupSearchGroups={MEETUP_SEARCH_GROUPS}
        notice={droppedNotice}
      />
      <section className="stack">
        <h2>Recent runs</h2>
        <p className="muted">Each run stays closed. Open one to see the same summary as Last scrape.</p>
        <RecentRuns
          runs={runs.map((run) => {
            const record = parseRunRecord(run.sourceResults);
            return {
              id: run.id,
              when: formatDateTime(run.startedAt),
              trigger: run.trigger.toLowerCase(),
              status: run.status,
              created: run.createdCount,
              updated: run.updatedCount,
              skipped: run.skippedHumanEdited,
              summary: runFinishedSummary({
                createdCount: run.createdCount,
                updatedCount: run.updatedCount,
                publishedCount: run.publishedCount,
                discardedByRule: run.discardedByRule,
                leftPending: run.leftPending,
                skippedHumanEdited: run.skippedHumanEdited,
                droppedDisabledCategory: run.droppedDisabledCategory,
                droppedNearDupe: run.droppedNearDupe,
                droppedGeo: run.droppedGeo,
                sources: record.feeds
              }),
              feeds: record.feeds,
              listings: record.listings,
              namesKept: record.namesKept
            };
          })}
        />
      </section>
      <ScraperSourceHistory rows={importedSources} allowedHosts={[...ALLOWED_HOSTS]} />

      <section className="stack" data-testid="scraper-quality-scorecard">
        <h2>Quality scorecard</h2>
        <p className="muted">
          Live window rows needing type review: <strong>{weakInWindow}</strong>
          {" · "}
          Open pending: <strong>{pendingOpen}</strong>
          {" · "}
          Needs type:{" "}
          <Link href="/pending?filter=needs-type">
            <strong>{pendingNeedsType}</strong>
          </Link>
        </p>
        {latestOk ? (
          <p className="muted" data-testid="scraper-last-drops">
            Last OK run drops — geo {latestOk.droppedGeo}, near-dupes {latestOk.droppedNearDupe}, disabled type{" "}
            {latestOk.droppedDisabledCategory}.
          </p>
        ) : (
          <p className="muted">No successful scrape run yet to show geo / near-dupe drops.</p>
        )}
      </section>

      <section className="stack" data-testid="scraper-coverage">
        <h2>Coverage</h2>
        <p className="muted">
          Events already in the database by start day (Europe/London). Live scrapes and demo fixtures both count.
        </p>

        <h3>This week (Mon–Sun) — {coverage.thisWeek.total} events</h3>
        <p className="muted">{categorySummary(coverage.thisWeek)}</p>
        <DayTable days={coverage.thisWeek.days} showEmpty />

        <h3>
          This month — {coverage.thisMonth.label} — {coverage.thisMonth.total} events
        </h3>
        <p className="muted">{categorySummary(coverage.thisMonth)}</p>
        <DayTable days={coverage.thisMonth.days} showEmpty />

        <h3>Next 7 days — {coverage.nextWeek.total} events</h3>
        <DayTable days={coverage.nextWeek.days} showEmpty={false} />
      </section>
    </main>
  );
}
