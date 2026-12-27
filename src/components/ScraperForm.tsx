"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { SCRAPER_CATEGORIES, type ScraperCategory } from "@/lib/constants";
import { STARTER_PRIORITY_URL } from "@/lib/scraper/allowlist";
import type { MeetupSearchGroup } from "@/lib/scraper/discovery-pack";
import {
  droppedPriorityUrlMessage,
  runFinishedSummary,
  type RunFinishedSummary
} from "@/lib/scraper/priority-copy";
import { requestJson, type JsonResult } from "@/lib/fetch-json";
import {
  buildEventbriteSearchQuery,
  EVENTBRITE_SEARCH_DAYS,
  parseEventbriteSearchConfig,
  type EventbriteSearchConfig
} from "@/lib/scraper/eventbrite-settings";
import { StatusBanner } from "./StatusBanner";
import { ScrapeResultCard } from "./ScrapeResultCard";
import type { SourceResult } from "@/lib/scraper/live-adapter";
import type { ListingNote } from "@/lib/scraper/run-record";

type Settings = {
  locationLabel: string;
  scrapeRadiusMiles: number;
  enabled: Record<ScraperCategory, boolean>;
  colours: Record<string, string>;
  priorityUrls: string[];
  eventbriteSearchConfig: EventbriteSearchConfig;
};

export function ScraperForm({
  settings,
  allowedHosts,
  builtInFeedCount,
  discoverySources,
  meetupSearchGroups,
  notice
}: {
  settings: Settings;
  allowedHosts: string[];
  builtInFeedCount: number;
  discoverySources: { label: string; feeds: string[] }[];
  meetupSearchGroups: MeetupSearchGroup[];
  notice?: string | null;
}) {
  const router = useRouter();
  const uniqueAllowedHosts = [...new Set(allowedHosts.map((host) => host.replace(/^www\./, "")))].sort();
  const savedUrls = settings.priorityUrls.join("\n");
  const [priorityText, setPriorityText] = useState(savedUrls);
  const [message, setMessage] = useState<string | null>(notice ?? null);
  const [kind, setKind] = useState<"info" | "error">("info");
  const [running, setRunning] = useState(false);
  const [runSummary, setRunSummary] = useState<RunFinishedSummary | null>(null);
  const [runFeeds, setRunFeeds] = useState<SourceResult[]>([]);
  const [runListings, setRunListings] = useState<ListingNote[]>([]);
  const [eventbriteConfig, setEventbriteConfig] = useState(settings.eventbriteSearchConfig);
  const [searchTerms, setSearchTerms] = useState(settings.eventbriteSearchConfig.terms.join(", "));
  const formedQuery = buildEventbriteSearchQuery(
    parseEventbriteSearchConfig({
      ...eventbriteConfig,
      terms: searchTerms.split(",").map((term) => term.trim()).filter(Boolean)
    }),
    new Date()
  );
  useEffect(() => {
    setPriorityText(savedUrls);
  }, [savedUrls]);

  function show(result: JsonResult, success: string) {
    setKind(result.ok ? "info" : "error");
    setMessage(result.ok ? success : result.error);
    if (result.ok) router.refresh();
  }

  function settingsBody(form: FormData) {
    return {
      locationLabel: form.get("locationLabel"),
      scrapeRadiusMiles: form.get("scrapeRadiusMiles"),
      enabled: Object.fromEntries(SCRAPER_CATEGORIES.map((c) => [c, form.get(`enabled-${c}`) === "on"])),
      colours: Object.fromEntries(SCRAPER_CATEGORIES.map((c) => [c, form.get(`colour-${c}`)])),
      priorityUrls: priorityText
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
      eventbriteSearchConfig: {
        ...eventbriteConfig,
        terms: searchTerms.split(",").map((term) => term.trim()).filter(Boolean)
      }
    };
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setRunSummary(null);
    const result = await requestJson<{ dropped?: { url: string; reason: string }[] }>("/api/settings", {
      method: "POST",
      body: settingsBody(new FormData(e.currentTarget))
    });
    const skipped = result.ok ? droppedPriorityUrlMessage(result.data.dropped ?? []) : null;
    show(
      result,
      skipped
        ? `Settings saved. ${skipped}`
        : "Settings saved. Extras above are gap-fillers — every Run also fetches the Birmingham discovery pack."
    );
  }

  async function runNow(form: HTMLFormElement) {
    if (running) return;
    setRunning(true);
    setKind("info");
    setRunSummary(null);
    setMessage("Saving extras, then running the Birmingham pack plus any lines above…");
    const saved = await requestJson<{ dropped?: { url: string; reason: string }[] }>("/api/settings", {
      method: "POST",
      body: settingsBody(new FormData(form))
    });
    if (!saved.ok) {
      setRunning(false);
      show(saved, "");
      return;
    }
    const result = await requestJson<{
      createdCount?: number;
      updatedCount?: number;
      publishedCount?: number;
      discardedByRule?: number;
      leftPending?: number;
      skippedHumanEdited?: number;
      droppedDisabledCategory?: number;
      droppedNearDupe?: number;
      droppedGeo?: number;
      sources?: SourceResult[];
      listings?: ListingNote[];
    }>("/api/scraper/run", {
      method: "POST"
    });
    setRunning(false);
    if (!result.ok) {
      show(result, "");
      return;
    }
    const summary = runFinishedSummary({
      ...result.data,
      dropped: saved.data.dropped ?? []
    });
    setRunFeeds(result.data.sources ?? []);
    setRunListings(result.data.listings ?? []);
    setRunSummary(summary);
    setKind("info");
    setMessage(summary.headline);
    router.refresh();
  }

  async function searchEventbriteNow(form: HTMLFormElement) {
    if (running) return;
    setRunning(true);
    setKind("info");
    setRunSummary(null);
    setMessage("Saving settings, then searching Eventbrite pages…");
    const saved = await requestJson<{ dropped?: { url: string; reason: string }[] }>("/api/settings", {
      method: "POST",
      body: settingsBody(new FormData(form))
    });
    if (!saved.ok) {
      setRunning(false);
      show(saved, "");
      return;
    }
    const result = await requestJson<{
      createdCount?: number;
      updatedCount?: number;
      leftPending?: number;
      sources?: { url: string; label?: string; ok: boolean; eventCount: number; error?: string }[];
    }>("/api/scraper/eventbrite-search", { method: "POST" });
    setRunning(false);
    if (!result.ok) {
      show(result, "");
      return;
    }
    const pages = result.data.sources?.filter((source) => source.label?.includes("page ")).length ?? 0;
    const searchErrors = result.data.sources?.filter((source) => !source.ok).map((source) => source.error).filter(Boolean) ?? [];
    setKind(searchErrors.length ? "error" : "info");
    setMessage(
      searchErrors.length
        ? `Eventbrite search finished with an issue: ${searchErrors[0]}`
        : `Eventbrite search finished: ${result.data.createdCount ?? 0} new, ${result.data.updatedCount ?? 0} refreshed; ${result.data.leftPending ?? 0} pending. Searched ${pages} page${pages === 1 ? "" : "s"}.`
    );
    router.refresh();
  }

  async function filterOut(form: HTMLFormElement) {
    if (running) return;
    const confirmed = window.confirm(
      "Discard pending events that are an unticked type or outside the miles on this form? Meetup events stay. They leave Pending and will not come back on the next scrape."
    );
    if (!confirmed) return;
    setRunning(true);
    setKind("info");
    setRunSummary(null);
    setMessage("Saving settings, then checking pending events…");
    const saved = await requestJson<{ dropped?: { url: string; reason: string }[] }>("/api/settings", {
      method: "POST",
      body: settingsBody(new FormData(form))
    });
    if (!saved.ok) {
      setRunning(false);
      show(saved, "");
      return;
    }
    const result = await requestJson<{ discarded?: number; stillPending?: number; pagesOpened?: number }>(
      "/api/scraper/filter-pending",
      { method: "POST" }
    );
    setRunning(false);
    if (!result.ok) {
      show(result, "");
      return;
    }
    const discarded = result.data.discarded ?? 0;
    const still = result.data.stillPending ?? 0;
    const opened = result.data.pagesOpened ?? 0;
    setKind("info");
    setMessage(
      `Discarded ${discarded} pending event${discarded === 1 ? "" : "s"}. ${still} still pending.${opened ? ` Opened ${opened} event page${opened === 1 ? "" : "s"} to read a city.` : ""}`
    );
    router.refresh();
  }

  return (
    <div className="stack">
      <StatusBanner message={message} kind={kind} />
      {runSummary ? (
        <section className="card scrape-result-card" data-testid="scrape-result-card" aria-live="polite">
          <ScrapeResultCard
            title="Last scrape"
            summary={runSummary}
            feeds={runFeeds}
            listings={runListings}
            namesKept
          />
        </section>
      ) : null}
      <form className="card stack" onSubmit={save}>
        <label>
          Location label
          <input name="locationLabel" defaultValue={settings.locationLabel} />
        </label>
        <label>
          Miles from Birmingham city centre
          <input
            name="scrapeRadiusMiles"
            type="number"
            min={1}
            max={40}
            step={1}
            defaultValue={settings.scrapeRadiusMiles}
          />
          <span className="muted">
            The city named on the event page is measured from the city centre. 10 miles is the starting point.
            A town further out, such as Wolverhampton, is left out until this number is raised.
          </span>
        </label>
        <fieldset className="stack">
          <legend>Event types</legend>
          {SCRAPER_CATEGORIES.map((c) => (
            <label key={c} className="row">
              <input type="checkbox" name={`enabled-${c}`} defaultChecked={settings.enabled[c]} />
              {c}
              <input type="color" name={`colour-${c}`} defaultValue={settings.colours[c]} aria-label={`${c} colour`} />
            </label>
          ))}
        </fieldset>
        <div className="stack">
          <label htmlFor="priorityUrls">Extra site feeds (optional)</label>
          <textarea
            className="scraper-priority-urls"
            id="priorityUrls"
            name="priorityUrls"
            rows={6}
            value={priorityText}
            onChange={(e) => setPriorityText(e.target.value)}
            placeholder={`Leave empty for the Birmingham pack only.\nAdd a missing allowlisted feed here, for example:\n${STARTER_PRIORITY_URL}`}
          />
          <p className="muted">These are optional additions. Every standard run checks the built-in Birmingham feeds too.</p>
          <details className="filter-disclosure scraper-discovery-guide">
            <summary className="filter-disclosure-summary">
              <span>What each standard run looks for</span>
              <span className="filter-disclosure-state">{builtInFeedCount} built-in feeds</span>
              <span className="filter-disclosure-toggle" aria-hidden="true" />
            </summary>
            <p>
              A standard run starts with {builtInFeedCount} built-in feed URLs and any saved extras. The distance
              setting can skip feeds for farther places. Feeds can return no events or fail; Recent runs shows which
              feeds were fetched and what they returned.
            </p>
            <details className="scraper-guide-section">
              <summary>Built-in source list</summary>
              {discoverySources.map((group) => (
                <section key={group.label} className="scraper-guide-group">
                  <h3>{group.label}</h3>
                  <ul>
                    {group.feeds.map((feed) => <li key={feed}>{feed}</li>)}
                  </ul>
                </section>
              ))}
            </details>
            <details className="scraper-guide-section">
              <summary>Meetup searches ({meetupSearchGroups.reduce((count, group) => count + group.terms.length, 0)})</summary>
              <p>Each term is searched separately for Birmingham events.</p>
              {meetupSearchGroups.map((group) => (
                <section key={group.label} className="scraper-guide-group">
                  <h3>{group.label}</h3>
                  <p>{group.terms.join(", ")}</p>
                </section>
              ))}
            </details>
            <details className="scraper-guide-section">
              <summary>Eventbrite search</summary>
              <p>
                When enabled, Eventbrite search runs on the selected weekdays. Manual runs include it when “Include
                Brave search in manual Run now” is checked. Gather checks discovered event pages and sends their
                results to Pending.
              </p>
            </details>
            <details className="scraper-guide-section">
              <summary>Rules for extra site feeds</summary>
              <p>
                Extra feeds supplement the built-in pack. Use one public HTTPS feed from a supported site per line.
                URLs already in the built-in pack are removed when settings are saved.
              </p>
              <ul className="scraper-guide-hosts">
                {uniqueAllowedHosts.map((host) => <li key={host}>{host}</li>)}
              </ul>
            </details>
          </details>
        </div>
        <fieldset className="stack" data-testid="eventbrite-search-settings">
          <legend>Brave Eventbrite search</legend>
          <label className="row">
            <input
              type="checkbox"
              checked={eventbriteConfig.enabled}
              onChange={(event) => setEventbriteConfig({ ...eventbriteConfig, enabled: event.target.checked })}
            />
            Enable Eventbrite search
          </label>
          <div className="row" role="group" aria-label="Eventbrite search run days">
            {EVENTBRITE_SEARCH_DAYS.map((day) => (
              <label key={day.value} className="row">
                <input
                  type="checkbox"
                  checked={eventbriteConfig.runDays.includes(day.value)}
                  onChange={(event) => setEventbriteConfig({
                    ...eventbriteConfig,
                    runDays: event.target.checked
                      ? [...new Set([...eventbriteConfig.runDays, day.value])].sort()
                      : eventbriteConfig.runDays.filter((value) => value !== day.value)
                  })}
                />
                {day.label}
              </label>
            ))}
          </div>
          <label>
            Pages per run (1–10, up to 20 results per page)
            <input
              type="number"
              min={1}
              max={10}
              step={1}
              value={eventbriteConfig.pages}
              onChange={(event) => setEventbriteConfig({ ...eventbriteConfig, pages: Number(event.target.value) })}
            />
          </label>
          <label>
            Search location
            <input
              value={eventbriteConfig.location}
              maxLength={80}
              onChange={(event) => setEventbriteConfig({ ...eventbriteConfig, location: event.target.value })}
            />
          </label>
          <label>
            Search terms (comma separated; searched as alternatives)
            <input value={searchTerms} onChange={(event) => setSearchTerms(event.target.value)} />
          </label>
          <label className="row">
            <input
              type="checkbox"
              checked={eventbriteConfig.includeManual}
              onChange={(event) => setEventbriteConfig({ ...eventbriteConfig, includeManual: event.target.checked })}
            />
            Include Brave search in manual Run now
          </label>
          <p className="muted">
            The month and year target the London calendar month seven days after the run. Scheduled runs use the
            selected weekdays. Search results are event-page candidates and still go through Gather’s existing page
            checks and Pending review.
          </p>
          <label>
            Formed Brave query preview
            <textarea rows={2} readOnly value={formedQuery} data-testid="eventbrite-query-preview" />
          </label>
          <button
            className="secondary"
            type="button"
            data-testid="eventbrite-search-now"
            onClick={(event) => {
              const form = event.currentTarget.form;
              if (form) void searchEventbriteNow(form);
            }}
            disabled={running || !eventbriteConfig.enabled}
          >
            {running ? "Searching…" : "Search Eventbrite now"}
          </button>
          <p className="muted">
            Runs only this search immediately, regardless of the selected weekdays or the full scraper’s manual-run
            option. The search must be enabled above.
          </p>
          {!eventbriteConfig.enabled ? (
            <p className="muted">Enable Eventbrite search above to run a manual search.</p>
          ) : null}
        </fieldset>
        <div className="row">
          <button type="submit" disabled={running}>
            Save settings
          </button>
          <button
            className="secondary"
            type="button"
            onClick={(e) => {
              const form = e.currentTarget.form;
              if (form) void runNow(form);
            }}
            disabled={running}
          >
            {running ? "Running…" : "Run now"}
          </button>
          <button
            className="secondary"
            type="button"
            onClick={(e) => {
              const form = e.currentTarget.form;
              if (form) void filterOut(form);
            }}
            disabled={running}
          >
            Filter Out from current settings
          </button>
        </div>
        <p className="muted">
          After a run, review <a href="/pending">pending events</a>. A failed feed does not stop the others.
        </p>
      </form>
    </div>
  );
}
