"use client";

import { useEffect, useRef, useState } from "react";
import type { RunDetailKind, RunFinishedSummary } from "@/lib/scraper/priority-copy";
import type { SourceResult } from "@/lib/scraper/live-adapter";
import { hostOf, nextStepFor, type ListingNote, type ListingOutcome } from "@/lib/scraper/run-record";
import { formatDateTime } from "@/lib/time";

const OUTCOME_FOR: Record<Exclude<RunDetailKind, "failed" | "empty" | null>, ListingOutcome> = {
  geo: "outside-miles",
  near: "near-duplicate",
  type: "type-off",
  edited: "edited"
};

const REASON: Record<ListingOutcome, string> = {
  new: "New",
  "outside-miles": "Outside the miles",
  "near-duplicate": "Near-duplicate",
  "type-off": "Event type is turned off",
  edited: "Already edited by a person"
};

type PopupRow = { key: string; title: string; detail: string; step?: string; href?: string | null };
type Popup = { title: string; note?: string; rows: PopupRow[] };

function whenLabel(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : formatDateTime(date);
}

export function ScrapeResultCard({
  title,
  summary,
  feeds,
  listings,
  namesKept
}: {
  title?: string;
  summary: RunFinishedSummary;
  feeds: SourceResult[];
  listings: ListingNote[];
  namesKept: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [popup, setPopup] = useState<Popup | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (popup && !dialog.open) dialog.showModal();
    else if (!popup && dialog.open) dialog.close();
  }, [popup]);

  function openListings(outcome: ListingOutcome, heading: string) {
    const rows = listings
      .filter((row) => row.outcome === outcome)
      .map((row) => ({
        key: `${row.outcome}-${row.title}-${row.startsAt}`,
        title: row.title,
        detail: whenLabel(row.startsAt),
        step: REASON[row.outcome],
        href: row.url
      }));
    setPopup({
      title: heading,
      note: namesKept ? undefined : "This run was saved before listing names were kept.",
      rows
    });
  }

  function openFeeds(mode: "failed" | "empty" | "site", host?: string) {
    const chosen = feeds.filter((feed) => {
      if (mode === "site") return hostOf(feed.url) === host;
      if (mode === "failed") return !feed.ok;
      return feed.ok && feed.eventCount === 0;
    });
    setPopup({
      title: mode === "site" ? host ?? "Site" : mode === "failed" ? "Feeds that failed" : "Feeds with no events",
      rows: chosen.map((feed) => ({
        key: feed.url,
        title: feed.url,
        detail: feed.ok ? `${feed.eventCount} events` : feed.error ?? "This page failed.",
        step: feed.ok && feed.eventCount > 0 ? undefined : nextStepFor(feed.error ?? (feed.ok ? "No calendar events in this response." : "This page failed.")),
        href: feed.url
      }))
    });
  }

  function onDetail(kind: RunDetailKind, text: string) {
    if (kind === "failed") openFeeds("failed");
    else if (kind === "empty") openFeeds("empty");
    else if (kind) openListings(OUTCOME_FOR[kind], text);
  }

  return (
    <div>
      {title ? <h2>{title}</h2> : null}
      <ul className="scrape-result-stats">
        <li>
          {summary.created > 0 ? (
            <button type="button" className="scrape-quiet" onClick={() => openListings("new", "New listings")}>
              <strong>{summary.created}</strong> new
            </button>
          ) : (
            <>
              <strong>{summary.created}</strong> new
            </>
          )}
        </li>
        <li>
          <strong>{summary.updated}</strong> refreshed
        </li>
        <li>
          <strong>{summary.pending}</strong> in Pending
        </li>
        <li>
          <strong>{summary.feedsOk}</strong> feeds with events
        </li>
        {summary.feedsFailed ? (
          <li>
            <button type="button" className="scrape-quiet" onClick={() => openFeeds("failed")}>
              <strong>{summary.feedsFailed}</strong> feeds failed
            </button>
          </li>
        ) : null}
      </ul>
      {summary.topSites.length ? (
        <p className="scrape-result-sites">
          <span className="muted">Top sites</span>
          {summary.topSites.map((site) => (
            <button
              key={site.host}
              type="button"
              className="scrape-result-chip"
              onClick={() => openFeeds("site", site.host)}
            >
              {site.host} · {site.count}
            </button>
          ))}
        </p>
      ) : null}
      {summary.details.length ? (
        <ul className="scrape-result-details muted">
          {summary.details.map((line) => (
            <li key={line.text}>
              {line.kind ? (
                <button type="button" className="scrape-quiet" onClick={() => onDetail(line.kind, line.text)}>
                  {line.text}
                </button>
              ) : (
                line.text
              )}
            </li>
          ))}
        </ul>
      ) : null}
      <dialog
        ref={dialogRef}
        className="insights-detail-dialog"
        aria-labelledby="scrape-detail-title"
        onClose={() => setPopup(null)}
      >
        {popup ? (
          <>
            <header className="insights-detail-header">
              <div>
                <h2 id="scrape-detail-title">{popup.title}</h2>
                {popup.note ? <p className="muted">{popup.note}</p> : null}
              </div>
              <button type="button" className="secondary" onClick={() => setPopup(null)}>
                Close
              </button>
            </header>
            {popup.rows.length ? (
              <div className="table-wrap insights-detail-table-wrap">
                <table className="data insights-detail-table">
                  <thead>
                    <tr>
                      <th>Listing</th>
                      <th>Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {popup.rows.map((row) => (
                      <tr key={row.key}>
                        <td>
                          {row.href ? (
                            <a href={row.href} target="_blank" rel="noreferrer">
                              {row.title}
                            </a>
                          ) : (
                            row.title
                          )}
                        </td>
                        <td>
                          {row.detail}
                          {row.step ? <span className="muted"> · {row.step}</span> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted">{popup.note ? "The names are not in this run." : "Nothing in this group."}</p>
            )}
          </>
        ) : null}
      </dialog>
    </div>
  );
}

export function RecentRuns({
  runs
}: {
  runs: {
    id: string;
    when: string;
    trigger: string;
    status: string;
    created: number;
    updated: number;
    skipped: number;
    summary: RunFinishedSummary;
    feeds: SourceResult[];
    listings: ListingNote[];
    namesKept: boolean;
  }[];
}) {
  if (!runs.length) return <p className="muted">No runs yet.</p>;
  return (
    <div className="stack">
      {runs.map((run) => (
        <details key={run.id} className="card scrape-run">
          <summary>
            {run.when} · {run.trigger} · {run.status} · {run.created} new · {run.updated} refreshed · {run.skipped} skipped
          </summary>
          <ScrapeResultCard summary={run.summary} feeds={run.feeds} listings={run.listings} namesKept={run.namesKept} />
        </details>
      ))}
    </div>
  );
}
