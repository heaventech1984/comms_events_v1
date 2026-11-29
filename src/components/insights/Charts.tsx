"use client";

import { useEffect, useRef, useState } from "react";
import { pctLabel } from "@/lib/insights/aggregate";
import type { HeatCell, NamedCount, WeekPoint } from "@/lib/insights/types";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const HOURS = ["00–03", "04–07", "08–11", "12–15", "16–19", "20–23"];

/** Short readable week label from ISO date YYYY-MM-DD (e.g. 12 Mar). */
function weekBarLabel(weekStart: string): string {
  const d = new Date(`${weekStart}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return weekStart.slice(5);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

export function ChartCard({
  title,
  summary,
  children,
  table
}: {
  title: string;
  summary: string;
  children: React.ReactNode;
  table: React.ReactNode;
}) {
  const [asTable, setAsTable] = useState(false);
  return (
    <section className="card chart-card">
      <div className="chart-head">
        <h2>{title}</h2>
        <button type="button" className="ghost" onClick={() => setAsTable((v) => !v)}>
          {asTable ? "Show chart" : "Show as table"}
        </button>
      </div>
      <p className="muted">{summary}</p>
      {asTable ? table : children}
    </section>
  );
}

export function LineBars({
  weeks,
  previous
}: {
  weeks: WeekPoint[];
  previous: WeekPoint[];
}) {
  const max = Math.max(1, ...weeks.map((w) => w.attendClicks), ...previous.map((w) => w.attendClicks));
  const width = 560;
  const height = 200;
  const padL = 40;
  const padR = 16;
  const padT = 16;
  const padB = 36;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;
  const x = (i: number, n: number) => padL + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const y = (v: number) => padT + innerH - (v / max) * innerH;
  const line = (pts: WeekPoint[]) =>
    pts.map((w, i) => `${i === 0 ? "M" : "L"} ${x(i, pts.length)} ${y(w.attendClicks)}`).join(" ");
  const ticks = [0, Math.round(max / 2), max];
  return (
    <div className="chart-with-legend" data-testid="insights-line-legend">
      <svg className="chart-svg" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Attend clicks each week">
        <text x={4} y={padT + 4} className="chart-axis-label" fontSize="10" fill="currentColor">
          Attend clicks
        </text>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={width - padR} y1={y(t)} y2={y(t)} stroke="#e8e0e2" strokeWidth="1" />
            <text x={padL - 6} y={y(t) + 3} textAnchor="end" fontSize="10" fill="#6b5a5e">
              {t}
            </text>
          </g>
        ))}
        <path d={line(previous)} fill="none" stroke="#9a9094" strokeDasharray="4 4" strokeWidth="2" />
        <path d={line(weeks)} fill="none" stroke="#a8434d" strokeWidth="2.5" />
        {weeks.map((w, i) => (
          <g key={w.weekStart}>
            <circle cx={x(i, weeks.length)} cy={y(w.attendClicks)} r="3.5" fill="#a8434d" />
            <text x={x(i, weeks.length)} y={height - 10} textAnchor="middle" fontSize="10" fill="#6b5a5e">
              {weekBarLabel(w.weekStart)}
            </text>
          </g>
        ))}
      </svg>
      <ul className="chart-legend" aria-label="Line colours">
        <li>
          <span className="legend-swatch legend-solid" aria-hidden="true" /> This period
        </li>
        <li>
          <span className="legend-swatch legend-dashed" aria-hidden="true" /> Previous period
        </li>
      </ul>
    </div>
  );
}

export function Stacked({ weeks }: { weeks: WeekPoint[] }) {
  const max = Math.max(1, ...weeks.map((w) => w.attended + w.absent + w.unconfirmed));
  return (
    <div className="chart-with-legend" data-testid="insights-stack-legend">
      <p className="muted chart-scale-note">Bar height scale: 0 … {max} people</p>
      <div className="bar-row" role="img" aria-label="Attendance outcomes each week">
        {weeks.map((w) => {
          const total = w.attended + w.absent + w.unconfirmed;
          const h = (n: number) => `${(n / max) * 100}%`;
          return (
            <div key={w.weekStart} className="bar-col">
              <div className="bar-stack">
                <span className="seg attended" style={{ height: h(w.attended) }} />
                <span className="seg absent" style={{ height: h(w.absent) }} />
                <span className="seg unconfirmed" style={{ height: h(w.unconfirmed) }} />
              </div>
              <span className="bar-label">{weekBarLabel(w.weekStart)}</span>
              <span className="sr-only">{total} confirmed or waiting</span>
            </div>
          );
        })}
      </div>
      <ul className="chart-legend" aria-label="Attendance colours">
        <li>
          <span className="legend-swatch legend-attended" aria-hidden="true" /> Attended
        </li>
        <li>
          <span className="legend-swatch legend-absent" aria-hidden="true" /> Didn’t
        </li>
        <li>
          <span className="legend-swatch legend-unconfirmed" aria-hidden="true" /> Unconfirmed
        </li>
      </ul>
    </div>
  );
}

export function NamedBars({ rows, colours }: { rows: NamedCount[]; colours?: Record<string, string> }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div className="chart-with-legend">
      <p className="muted chart-scale-note">Counts — longest bar = {max}</p>
      <ul className="named-bars">
        {rows.map((r) => (
          <li key={r.key}>
            <span>
              {colours ? <span className="swatch" style={{ background: colours[r.key] ?? "#a8434d" }} /> : null}
              {r.suppressed ? `${r.label} (fewer than 3 people)` : r.label}
            </span>
            <span className="bar-track">
              <span className="bar-fill" style={{ width: `${(r.count / max) * 100}%` }} />
            </span>
            <span className="num">{r.suppressed ? "<3" : r.count}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Heatmap({ cells }: { cells: HeatCell[] }) {
  const max = Math.max(1, ...cells.map((c) => c.count));
  return (
    <div className="chart-with-legend" data-testid="insights-heat-legend">
      <div className="heat-grid" role="img" aria-label="Events by day and time">
        <span />
        {HOURS.map((h) => (
          <span key={h} className="heat-h">
            {h}
          </span>
        ))}
        {DAYS.map((day, weekday) => (
          <HeatRow key={day} day={day} weekday={weekday} cells={cells} max={max} />
        ))}
      </div>
      <p className="muted chart-scale-note" aria-label="Heatmap scale">
        Wash key: fewer → more (max {max})
      </p>
    </div>
  );
}

function HeatRow({
  day,
  weekday,
  cells,
  max
}: {
  day: string;
  weekday: number;
  cells: HeatCell[];
  max: number;
}) {
  return (
    <>
      <span className="heat-d">{day}</span>
      {HOURS.map((_, hourBucket) => {
        const count = cells.find((c) => c.weekday === weekday && c.hourBucket === hourBucket)?.count ?? 0;
        const t = count / max;
        return (
          <span
            key={hourBucket}
            className="heat-cell"
            title={`${day} ${HOURS[hourBucket]}: ${count}`}
            style={{ background: `rgba(168, 67, 77, ${0.08 + t * 0.8})` }}
          >
            <span className="sr-only">{count}</span>
          </span>
        );
      })}
    </>
  );
}

export function FunnelList({
  scraped,
  pending,
  published,
  discarded
}: {
  scraped: number;
  pending: number;
  published: number;
  discarded: number;
}) {
  const rows = [
    ["Scraped", scraped],
    ["Pending", pending],
    ["Published", published],
    ["Discarded", discarded]
  ] as const;
  const max = Math.max(1, scraped);
  return (
    <ul className="named-bars">
      {rows.map(([label, count]) => (
        <li key={label}>
          <span>{label}</span>
          <span className="bar-track">
            <span className="bar-fill" style={{ width: `${(count / max) * 100}%` }} />
          </span>
          <span className="num">{count}</span>
        </li>
      ))}
    </ul>
  );
}

export function KpiStrip({
  details,
  ...kpis
}: {
    eventsPublished: number;
    attendClicks: number;
    activeMembers: number;
    totalMembers: number;
    activeMemberPercent: number | null;
    attendanceRate: number | null;
    confirmationRate: number | null;
    noShowRate: number | null;
    fillRate: number | null;
    delegateShare: number | null;
    stars: number;
  } & { details: Record<string, { cells: { label: string; value: string }[]; members: { label: string; cell: string; value: string }[] }> }) {
  const [activeDetail, setActiveDetail] = useState<string | null>(null);
  const [activeCell, setActiveCell] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (activeDetail && dialog && !dialog.open) dialog.showModal();
    else if (!activeDetail && dialog?.open) dialog.close();
  }, [activeDetail]);

  const groups: {
    title: string;
    hint: string;
    items: [string, string][];
  }[] = [
    {
      title: "Reach",
      hint: "How wide Gather stretched in this period.",
      items: [
        ["Published events", String(kpis.eventsPublished)],
        ["Attend clicks", String(kpis.attendClicks)],
        ["Members logged in", `${kpis.activeMembers} / ${kpis.totalMembers}`],
        ["Members logged in %", pctLabel(kpis.activeMemberPercent)],
        ["Stars", String(kpis.stars)]
      ]
    },
    {
      title: "Showing up",
      hint: "After people booked — did they go?",
      items: [
        ["Attendance", pctLabel(kpis.attendanceRate)],
        ["Confirmed", pctLabel(kpis.confirmationRate)],
        ["No-shows", pctLabel(kpis.noShowRate)]
      ]
    },
    {
      title: "Room & sharing",
      hint: "How full capped events were, and booking for someone else.",
      items: [
        ["Average fill", pctLabel(kpis.fillRate)],
        ["Booked for others", pctLabel(kpis.delegateShare)]
      ]
    }
  ];

  return (
    <div className="kpi-board" aria-label="Insight totals">
      {groups.map((group) => (
        <section key={group.title} className="kpi-group card">
          <header className="kpi-group-head">
            <h2>{group.title}</h2>
            <p className="muted">{group.hint}</p>
          </header>
          <ul className="kpi-grid">
            {group.items.map(([label, value]) => (
              <li key={label} className="kpi-tile">
                <p className="kpi-label">{label}</p>
                <p className="kpi-value">{value}</p>
                {details[label] ? <button type="button" className="kpi-detail-button" onClick={() => { setActiveCell(null); setShowAll(false); setActiveDetail(label); }}>View details</button> : null}
                {label === "Average fill" ? (
                  <p className="muted kpi-tile-hint">
                    Bookings ÷ capacity, averaged over events with a cap.
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <dialog
        ref={dialogRef}
        className="insights-detail-dialog"
        aria-labelledby="insights-kpi-detail-title"
        onClose={() => { setActiveDetail(null); setActiveCell(null); setShowAll(false); }}
      >
        {activeDetail ? <>
          <header className="insights-detail-header">
            <div>
              <h2 id="insights-kpi-detail-title">{activeCell ? `${activeDetail} · ${activeCell}` : showAll ? `${activeDetail} · All cells` : activeDetail}</h2>
              <p className="muted">{activeCell
                ? `Member details for ${activeCell} in the selected period.`
                : showAll ? "All cell and member details for the selected period."
                  : "Cell totals for the selected period. Select a value to see members, or select the total for all details."}</p>
            </div>
            <div className="actions">
              {activeCell || showAll ? <button type="button" className="secondary" onClick={() => { setActiveCell(null); setShowAll(false); }}>Back to cells</button> : null}
              <button type="button" className="secondary" onClick={() => { setActiveDetail(null); setActiveCell(null); setShowAll(false); }}>Close</button>
            </div>
          </header>
          {(() => {
            const detail = details[activeDetail];
            const reachMetrics = ["Published events", "Attend clicks", "Members logged in", "Members logged in %", "Stars"];
            if (reachMetrics.includes(activeDetail)) {
              const measure = activeDetail === "Published events" || activeDetail === "Attend clicks"
                ? "Bookings"
                : activeDetail === "Stars" ? "Stars" : "Last login";
              const countLabel = activeDetail === "Published events" ? "Member bookings" : activeDetail === "Stars" ? "Stars" : activeDetail.includes("logged in") ? "Members" : "Count";
              const cellCount = detail.cells.reduce((sum, row) => sum + (Number(row.value) || 0), 0);
              const totalValue = activeDetail === "Members logged in %"
                ? `${kpis.activeMembers} / ${kpis.totalMembers} (${pctLabel(kpis.activeMemberPercent)})`
                : activeDetail === "Members logged in" ? String(kpis.activeMembers) : String(cellCount);
              if (showAll) {
                const members = [...detail.members].sort((a, b) => a.cell.localeCompare(b.cell) || a.label.localeCompare(b.label));
                return members.length ? <div className="table-wrap insights-detail-table-wrap">
                  <table className="data insights-detail-table">
                    <thead><tr><th>Cell</th><th>Member</th><th>{measure}</th></tr></thead>
                    <tbody>{members.map((row, index) => <tr key={`${row.cell}-${row.label}-${index}`}>
                      <td data-label="Cell">{row.cell}</td><td data-label="Member">{row.label}</td><td data-label={measure}>{row.value}</td>
                    </tr>)}</tbody>
                    <tfoot><tr><th scope="row" colSpan={2}>Total</th><td data-label={measure}>{totalValue}</td></tr></tfoot>
                  </table>
                </div> : <p className="muted">There are no member details for this KPI in the selected period.</p>;
              }
              if (activeCell) {
                const members = detail.members.filter((row) => row.cell === activeCell);
                return members.length ? <div className="table-wrap insights-detail-table-wrap">
                  <table className="data insights-detail-table">
                    <thead><tr><th>Member</th><th>{measure}</th></tr></thead>
                    <tbody>{members.map((row, index) => <tr key={`${row.cell}-${row.label}-${index}`}>
                      <td data-label="Member">{row.label}</td><td data-label={measure}>{row.value}</td>
                    </tr>)}</tbody>
                  </table>
                </div> : <p className="muted">No member details are recorded for this cell in the selected period.</p>;
              }
              return detail.cells.length ? <div className="table-wrap insights-detail-table-wrap">
                <table className="data insights-detail-table">
                  <thead><tr><th>Cell</th><th>{countLabel}</th></tr></thead>
                  <tbody>{detail.cells.map((row) => <tr key={row.label}>
                    <td data-label="Cell">{row.label}</td>
                    <td data-label={countLabel}><button type="button" className="cell-heat-trigger" aria-label={`View ${row.value} ${activeDetail} details for ${row.label}`} onClick={() => setActiveCell(row.label)}>{row.value}</button></td>
                  </tr>)}</tbody>
                  <tfoot><tr>
                    <th scope="row">Total</th>
                    <td data-label={countLabel}><button type="button" className="cell-heat-trigger" aria-label={`View all ${activeDetail} details`} onClick={() => setShowAll(true)}>{totalValue}</button></td>
                  </tr></tfoot>
                </table>
              </div> : <p className="muted">There are no cell details for this KPI in the selected period.</p>;
            }
            const rows = [
              ...detail.cells.map((row) => ({ cell: row.label, member: "All members", measure: "Cell total", value: row.value })),
              ...detail.members.map((row) => ({ cell: row.cell, member: row.label, measure: "Member detail", value: row.value }))
            ].sort((a, b) => a.cell.localeCompare(b.cell) || (a.member === "All members" ? -1 : b.member === "All members" ? 1 : a.member.localeCompare(b.member)));
            return rows.length ? <div className="table-wrap insights-detail-table-wrap">
              <table className="data insights-detail-table">
                <thead><tr><th>Cell</th><th>Member</th><th>Measure</th><th>Value</th></tr></thead>
                <tbody>{rows.map((row, index) => <tr key={`${row.cell}-${row.member}-${index}`}>
                  <td data-label="Cell">{row.cell}</td><td data-label="Member">{row.member}</td><td data-label="Measure">{row.measure}</td><td data-label="Value">{row.value}</td>
                </tr>)}</tbody>
              </table>
            </div> : <p className="muted">There are no details for this KPI in the selected period.</p>;
          })()}
        </> : null}
      </dialog>
    </div>
  );
}

export type CellAttendanceDetail = {
  id: string;
  title: string;
  startsAt: string;
  people: { name: string }[];
};

export function CellHeatTable({
  table,
  details
}: {
  table: { columns: { key: string; label: string }[]; rows: { key: string; label: string; counts: number[]; total: number; suppressed: boolean }[]; max: number };
  details: Record<string, CellAttendanceDetail[]>;
}) {
  const [selected, setSelected] = useState<{ cell: string; period: string; events: CellAttendanceDetail[] } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (selected && dialog && !dialog.open) dialog.showModal();
    else if (!selected && dialog?.open) dialog.close();
  }, [selected]);

  if (!table.rows.length) return <p className="muted">No cells to show.</p>;
  return <>
    <div className="table-wrap">
      <table className="cell-attendance">
        <thead><tr><th>Cell</th>{table.columns.map((column) => <th key={column.key}>{column.label}</th>)}</tr></thead>
        <tbody>{table.rows.map((row) => <tr key={row.key}>
          <th scope="row">{row.suppressed ? `${row.label} (fewer than 3 people)` : row.label}</th>
          {row.suppressed
            ? <td className="muted" colSpan={table.columns.length}>fewer than 3</td>
            : row.counts.map((count, index) => {
              const column = table.columns[index];
              const strength = table.max > 0 ? count / table.max : 0;
              const events = details[`${row.key}|${column.key}`] ?? [];
              return <td key={column.key} className="cell-heat" style={{ background: `rgba(168, 67, 77, ${0.08 + strength * 0.8})`, color: strength >= 0.55 ? "#fff" : undefined }}>
                <button
                  type="button"
                  className="cell-heat-trigger"
                  aria-label={`View ${count} attended events for ${row.label}, ${column.label}`}
                  title="Click to view events and attendees"
                  onClick={() => setSelected({ cell: row.label, period: column.label, events })}
                >{count}</button>
              </td>;
            })}
        </tr>)}</tbody>
      </table>
    </div>
    <p className="muted">Pale means fewer. Berry means more. The fullest square is {table.max}. Click a count to see its events and attendees.</p>
    <dialog ref={dialogRef} className="insights-detail-dialog" aria-labelledby="cell-attendance-dialog-title" onClose={() => setSelected(null)}>
      {selected ? <>
        <header className="insights-detail-header">
          <div><h2 id="cell-attendance-dialog-title">{selected.cell} · {selected.period}</h2><p className="muted">Events attended by this cell in this time band.</p></div>
          <button type="button" className="secondary" onClick={() => setSelected(null)}>Close</button>
        </header>
        {selected.events.length ? <div className="table-wrap insights-detail-table-wrap">
          <table className="data insights-detail-table">
            <thead><tr><th>Event</th><th>Date and time</th><th>Members who attended</th></tr></thead>
            <tbody>{selected.events.map((event) => <tr key={event.id}>
              <td data-label="Event">{event.title}</td>
              <td data-label="Date and time">{new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/London" }).format(new Date(event.startsAt))}</td>
              <td data-label="Members who attended">{event.people.map((person) => person.name).sort((a, b) => a.localeCompare(b)).join(", ")}</td>
            </tr>)}</tbody>
          </table>
        </div> : <p className="muted">No attendees are recorded for this cell and time band.</p>}
      </> : null}
    </dialog>
  </>;
}
