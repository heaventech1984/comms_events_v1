import { LIMITS, isHttpUrl } from "../security";
import { londonDate } from "../time";
import { clip, cleanText, joinNotes, looksOnline } from "./text";
import type { ScrapedEvent } from "./types";

const MONTHS: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12
};

/**
 * Parse Membership Solutions (MSL) SU event lists — Guild of Students style cards.
 * Only used on already-allowlisted hosts when JSON-LD/ICS are empty.
 */
export function eventsFromMslHtml(
  html: string,
  sourceUrl: string,
  options: { fallbackOrganisation?: boolean } = {}
): ScrapedEvent[] {
  let host = "";
  let origin = "";
  try {
    const u = new URL(sourceUrl);
    host = u.hostname;
    origin = u.origin;
  } catch {
    return [];
  }

  const blocks = html.match(/<div class="event_item[\s\S]*?<\/dl>\s*<\/div>/gi) ?? [];
  const events: ScrapedEvent[] = [];
  const now = new Date();
  const yearHint = now.getFullYear();

  for (const block of blocks) {
    const name = cleanText(attrOrText(block, /class="msl_event_name"[^>]*>([\s\S]*?)<\/a>/i) ?? "");
    if (!name) continue;
    const href = block.match(/href="(\/ents\/event\/\d+\/)"/i)?.[1] ?? block.match(/href="(\/events\/[^"]+)"/i)?.[1];
    const externalUrl = href ? `${origin}${href}` : sourceUrl;
    if (!isHttpUrl(externalUrl)) continue;
    const timeRaw = cleanText(attrOrText(block, /class="msl_event_time"[^>]*>([\s\S]*?)<\/dd>/i) ?? "");
    const place = cleanText(attrOrText(block, /class="msl_event_location"[^>]*>([\s\S]*?)<\/dd>/i) ?? "") || null;
    const description = cleanText(attrOrText(block, /class="msl_event_description"[^>]*>([\s\S]*?)<\/dd>/i) ?? "");
    const range = parseMslTimeRange(timeRaw, yearHint, now);
    if (!range) continue;
    const uid = clip(href ?? `${name}:${range.startsAt.toISOString()}`, 180);
    events.push({
      sourceKey: `live:${host}:${uid}`,
      title: clip(name, LIMITS.titleLength),
      organisationName: options.fallbackOrganisation === false ? "" : clip(host.replace(/^www\./, ""), LIMITS.titleLength),
      category: "Social",
      startsAt: range.startsAt,
      endsAt: range.endsAt,
      online: looksOnline(name, place, description),
      placeName: place ? clip(place, LIMITS.placeLength) : null,
      lat: null,
      lng: null,
      externalUrl,
      notes: joinNotes(description ? clip(description, LIMITS.textLength) : null),
      fetchedFrom: sourceUrl,
      needsTypeReview: false
    });
  }
  return events;
}

function attrOrText(block: string, re: RegExp): string | null {
  const m = block.match(re);
  return m?.[1] ?? null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** A date this far before "now", with no year written, is next year. November stays this year in December. */
const YEAR_ROLL_MS = 45 * DAY_MS;

/** e.g. "11th November 6pm - 9pm", "27th November noon - 4th December 9am", or "12 November 2026 18:00". */
export function parseMslTimeRange(
  raw: string,
  defaultYear: number,
  now: Date = new Date()
): { startsAt: Date; endsAt: Date } | null {
  const text = raw.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
  if (!text) return null;
  const parts = text.split(/\s+(?:-|–|—|to)\s+/i);
  const start = parseStamp(parts[0] ?? "", defaultYear, now);
  if (!start) return null;
  let end: Date;
  if (parts[1]) {
    const endStamp = parseStamp(parts[1], start.year, now, start);
    if (!endStamp) return null;
    end = endStamp.at;
  } else {
    end = new Date(start.at.getTime() + 3 * 60 * 60 * 1000);
  }
  if (end.getTime() < start.at.getTime()) end = new Date(end.getTime() + DAY_MS);
  if (end.getTime() <= start.at.getTime()) end = new Date(start.at.getTime() + 60 * 60 * 1000);
  return { startsAt: start.at, endsAt: end };
}

function parseStamp(
  fragment: string,
  defaultYear: number,
  now: Date,
  inherit?: { year: number; month: number; day: number }
): { at: Date; year: number; month: number; day: number } | null {
  const text = fragment.trim();
  const dated = text.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)(?:\s+(\d{4}))?(?:\s+(.+))?$/i);
  if (dated) {
    const month = MONTHS[dated[2].toLowerCase()];
    const day = Number(dated[1]);
    if (!month || !day) return null;
    const clock = parseClock(dated[4] ?? "");
    if (!clock) return null;
    const year = yearFor(month, day, dated[3] ? Number(dated[3]) : null, defaultYear, now);
    const at = wallClock(year, month, day, clock.hour, clock.minute, clock.ampm);
    return at ? { at, year, month, day } : null;
  }
  if (!inherit) return null;
  const clock = parseClock(text);
  if (!clock) return null;
  const at = wallClock(inherit.year, inherit.month, inherit.day, clock.hour, clock.minute, clock.ampm);
  return at ? { at, year: inherit.year, month: inherit.month, day: inherit.day } : null;
}

function parseClock(raw: string): { hour: number; minute: number; ampm: string | null } | null {
  const text = raw.trim().toLowerCase();
  if (!text) return null;
  if (text === "noon") return { hour: 12, minute: 0, ampm: null };
  if (text === "midnight") return { hour: 0, minute: 0, ampm: null };
  const match = text.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!match) return null;
  return { hour: Number(match[1]), minute: Number(match[2] ?? "0"), ampm: match[3] ?? null };
}

function yearFor(month: number, day: number, explicit: number | null, defaultYear: number, now: Date): number {
  if (explicit) return explicit;
  const at = londonDate(defaultYear, month, day, 12, 0);
  return at.getTime() < now.getTime() - YEAR_ROLL_MS ? defaultYear + 1 : defaultYear;
}

function wallClock(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  ampm: string | null
): Date | null {
  let h = hour;
  if (ampm) {
    const ap = ampm.toLowerCase();
    if (ap === "pm" && h < 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
  }
  return londonDate(year, month, day, h, minute);
}
