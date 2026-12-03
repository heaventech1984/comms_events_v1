"use client";

import { useEffect, useRef, useState } from "react";
import type { FeedSite } from "@/lib/scraper/run-record";

export function FeedSites({ sites }: { sites: FeedSite[] }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [active, setActive] = useState<FeedSite | null>(null);
  const busiest = sites.reduce((max, site) => Math.max(max, site.failed + site.empty), 0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (active && !dialog.open) dialog.showModal();
    else if (!active && dialog.open) dialog.close();
  }, [active]);

  return (
    <section className="card stack" data-testid="feed-sites">
      <h2>Feeds that need a look</h2>
      <p className="muted">
        Sites in this period whose pages failed, or loaded with no events. A site that brought events is left off.
      </p>
      {sites.length === 0 ? (
        <p>Every feed in this period brought events.</p>
      ) : (
        <ul className="feed-site-list">
          {sites.map((site) => {
            const width = busiest ? Math.max(8, Math.round(((site.failed + site.empty) / busiest) * 100)) : 8;
            return (
              <li key={site.host}>
                <button type="button" className="feed-site-button" onClick={() => setActive(site)}>
                  <span className="feed-site-name">{site.host}</span>
                  <span className="feed-site-track" aria-hidden="true">
                    <span className="feed-site-bar" style={{ width: `${width}%` }} />
                  </span>
                  <span className="feed-site-counts">
                    {site.failed} failed · {site.empty} empty
                  </span>
                </button>
                <p className="muted">{site.issue}</p>
                <p>{site.nextStep}</p>
              </li>
            );
          })}
        </ul>
      )}
      <dialog
        ref={dialogRef}
        className="insights-detail-dialog"
        aria-labelledby="feed-site-title"
        onClose={() => setActive(null)}
      >
        {active ? (
          <>
            <header className="insights-detail-header">
              <div>
                <h2 id="feed-site-title">{active.host}</h2>
                <p className="muted">{active.nextStep}</p>
              </div>
              <button type="button" className="secondary" onClick={() => setActive(null)}>
                Close
              </button>
            </header>
            <div className="table-wrap insights-detail-table-wrap">
              <table className="data insights-detail-table">
                <thead>
                  <tr>
                    <th>Page</th>
                    <th>What happened</th>
                  </tr>
                </thead>
                <tbody>
                  {active.pages.map((page) => (
                    <tr key={page.url}>
                      <td>
                        <a href={page.url} target="_blank" rel="noreferrer">
                          {page.url}
                        </a>
                      </td>
                      <td>{page.error}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
      </dialog>
    </section>
  );
}
