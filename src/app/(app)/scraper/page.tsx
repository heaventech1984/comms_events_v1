import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getSettings, persistCleanPriorityUrls } from "@/lib/settings";
import { ALLOWED_HOSTS } from "@/lib/scraper/allowlist";
import { buildCoverageReport, type CoverageDay, type CoverageWindow } from "@/lib/scraper/coverage-report";
import { droppedPriorityUrlMessage } from "@/lib/scraper/priority-copy";
import { notesNeedTypeReview } from "@/lib/scraper/type-review";
import { ScraperForm } from "@/components/ScraperForm";
import { addDays, formatDateTime, londonDate, londonParts } from "@/lib/time";
import { SCRAPER_CATEGORIES, type ScraperCategory } from "@/lib/constants";
import type { SourceResult } from "@/lib/scraper/live-adapter";
import type { ScrapedEvent } from "@/lib/scraper/types";
import { ScraperSourceHistory } from "@/components/ScraperSourceHistory";

function safeSources(raw: string): SourceResult[] {
  try {
    const parsed = JSON.parse(raw || "[]") as SourceResult[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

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
  const orgs = await prisma.organisation.findMany({ orderBy: { name: "asc" } });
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
        organisations={orgs}
        allowedHosts={[...ALLOWED_HOSTS].sort()}
        notice={droppedNotice}
      />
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

      <section>
        <h2>Recent runs</h2>
        {runs.length === 0 ? <p className="muted">No runs yet.</p> : null}
        <div className="table-wrap">
          <table className="data stack-sm">
            <thead>
              <tr>
                <th>When</th>
                <th>Trigger</th>
                <th>Status</th>
                <th>Created</th>
                <th>Updated</th>
                <th>Skipped</th>
                <th>Feeds</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => {
                const sources = safeSources(run.sourceResults);
                const failed = sources.filter((s) => !s.ok).length;
                return (
                  <tr key={run.id}>
                    <td className="date" data-label="When">
                      {formatDateTime(run.startedAt)}
                    </td>
                    <td data-label="Trigger">{run.trigger.toLowerCase()}</td>
                    <td data-label="Status">{run.status}</td>
                    <td className="num" data-label="Created">
                      {run.createdCount}
                    </td>
                    <td className="num" data-label="Updated">
                      {run.updatedCount}
                    </td>
                    <td className="num" data-label="Skipped">
                      {run.skippedHumanEdited}
                    </td>
                    <td data-label="Feeds">
                      {sources.length === 0 ? (
                        "Demo harvest only"
                      ) : (
                        <ul className="stack-sm scrape-feed-list">
                          {failed ? (
                            <li className="muted">
                              {sources.length - failed} ok, {failed} failed
                            </li>
                          ) : null}
                          {sources.map((source) => (
                            <li key={`${run.id}-${source.url}`}>
                              <span className="muted">
                                {source.ok ? `${source.eventCount} ${source.label ? "links" : "events"}` : source.error ?? "failed"}
                              </span>
                              {" · "}
                              <a href={source.url} target="_blank" rel="noreferrer">
                                {(() => {
                                  try {
                                    return source.label ?? new URL(source.url).hostname.replace(/^www\./, "");
                                  } catch {
                                    return source.url;
                                  }
                                })()}
                              </a>
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
