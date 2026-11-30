import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { EventForm } from "@/components/EventForm";
import { getSettings } from "@/lib/settings";
import { pendingBackHref } from "@/lib/pending-filters";
import { toDatetimeLocalValue } from "@/lib/time";
import { calendarBackHref } from "@/lib/calendar";

export default async function EditEventPage({
  params,
  searchParams
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string; scope?: string }>;
}) {
  await requireUser(["admin", "cell leader"]);
  const { id } = await params;
  const { from, scope } = await searchParams;
  const backHref = pendingBackHref(from);
  const event = await prisma.event.findUnique({ where: { id } });
  if (!event) notFound();
  const editScope = event.seriesId && event.status !== "PENDING" && scope === "future" ? "future" : "this";
  const seriesOccurrenceCount =
    editScope === "future"
      ? await prisma.event.count({ where: { seriesId: event.seriesId, startsAt: { gte: event.startsAt } } })
      : undefined;
  const orgs = await prisma.organisation.findMany({ orderBy: { name: "asc" } });
  const settings = await getSettings();
  return (
    <main>
      <h1>{event.status === "PENDING" ? "Review event" : "Edit event"}</h1>
      {event.status === "PENDING" ? (
        <p className="lede">
          <Link href={backHref}>Back to pending</Link>
        </p>
      ) : null}
      <EventForm
        organisations={orgs}
        colours={settings.colours}
        backHref={event.status === "PENDING" ? backHref : calendarBackHref(from)}
        event={{
          id: event.id,
          title: event.title,
          organisationName: event.organisationName,
          organisationId: event.organisationId,
          category: event.category,
          tags: event.tags,
          startsAt: toDatetimeLocalValue(event.startsAt),
          endsAt: toDatetimeLocalValue(event.endsAt),
          online: event.online,
          placeName: event.placeName ?? "",
          lat: event.lat,
          lng: event.lng,
          externalUrl: event.externalUrl ?? "",
          notes: event.notes ?? "",
          capacity: event.capacity,
          status: event.status,
          recurrence: event.recurrence,
          seriesId: event.seriesId,
          sourceKey: event.sourceKey
        }}
        editScope={editScope}
        seriesOccurrenceCount={seriesOccurrenceCount}
      />
    </main>
  );
}
