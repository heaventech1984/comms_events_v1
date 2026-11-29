"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { StatusBanner } from "./StatusBanner";
import { useConfirm } from "./ConfirmDialog";
import { requestJson } from "@/lib/fetch-json";
import { eventEditFromCalendarHref } from "@/lib/calendar";
import { EventFeedbackBox } from "./EventFeedbackBox";

export function EventActions({
  eventId,
  seriesId,
  eventStatus,
  eventTitle,
  eventWhen,
  returnTo,
  booked,
  full,
  starred,
  canCancel,
  canEdit,
  myAttendance,
  myBookingId,
  canSayWent,
  canSayMissed,
  past,
  showFeedback
}: {
  eventId: string;
  seriesId?: string | null;
  eventStatus?: string;
  eventTitle: string;
  eventWhen: string;
  returnTo: string;
  booked: boolean;
  full: boolean;
  starred: boolean;
  canCancel: boolean;
  canEdit: boolean;
  myAttendance?: string | null;
  myBookingId?: string | null;
  canSayWent?: boolean;
  canSayMissed?: boolean;
  past?: boolean;
  showFeedback?: boolean;
}) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [kind, setKind] = useState<"info" | "error">("info");
  const [star, setStar] = useState(starred);
  const [busy, setBusy] = useState(false);
  const [feedbackPending, setFeedbackPending] = useState(Boolean(showFeedback));
  const [focusFeedback, setFocusFeedback] = useState(false);
  const feedbackRef = useRef<HTMLDivElement>(null);
  const [dialog, confirm] = useConfirm();

  useEffect(() => {
    if (!focusFeedback || !feedbackRef.current) return;
    feedbackRef.current.scrollIntoView({ block: "center" });
    feedbackRef.current.querySelector<HTMLButtonElement>(".feedback-mood")?.focus();
    setFocusFeedback(false);
  }, [focusFeedback]);

  function show(text: string, nextKind: "info" | "error") {
    setKind(nextKind);
    setMessage(text);
  }

  async function attend() {
    setBusy(true);
    const result = await requestJson("/api/bookings", { method: "POST", body: { eventId } });
    setBusy(false);
    if (!result.ok) return show(result.error, "error");
    show("You’re down as planning to go.", "info");
    router.refresh();
  }

  async function cancel(userId?: string) {
    const forOther = Boolean(userId);
    const ok = await confirm({
      title: forOther ? "Remove this booking?" : "Cancel your place?",
      body: forOther
        ? "Their place will be freed for someone else."
        : "Your place will be freed for someone else.",
      confirmLabel: forOther ? "Remove" : "Cancel my place",
      cancelLabel: forOther ? "Keep" : "Keep my place",
      destructive: true
    });
    if (!ok) return;
    setBusy(true);
    const result = await requestJson("/api/bookings", {
      method: "DELETE",
      body: userId ? { eventId, userId } : { eventId }
    });
    setBusy(false);
    if (!result.ok) return show(result.error, "error");
    show(forOther ? "Removed." : "Booking cancelled.", "info");
    router.refresh();
  }

  async function sayWent() {
    setBusy(true);
    const result = await requestJson("/api/attendance", {
      method: "POST",
      body: myBookingId ? { bookingId: myBookingId, attendance: "ATTENDED" } : { eventId, attendance: "ATTENDED" }
    });
    setBusy(false);
    if (!result.ok) return show(result.error, "error");
    show("Marked as attended.", "info");
    setFeedbackPending(true);
    setFocusFeedback(true);
    router.refresh();
  }

  async function markOwn(attendance: "ATTENDED" | "ABSENT") {
    if (!myBookingId) return;
    setBusy(true);
    const result = await requestJson("/api/attendance", {
      method: "POST",
      body: { bookingId: myBookingId, attendance }
    });
    setBusy(false);
    if (!result.ok) return show(result.error, "error");
    show(attendance === "ATTENDED" ? "Marked as attended." : "Marked as didn’t attend.", "info");
    router.refresh();
  }

  async function toggleStar() {
    const result = await requestJson<{ starred?: boolean }>("/api/stars", { method: "POST", body: { eventId } });
    if (!result.ok) return show(result.error, "error");
    setStar(!!result.data.starred);
  }

  const attendanceLabel =
    myAttendance === "ATTENDED" ? "Attended" : myAttendance === "ABSENT" ? "Didn’t" : myAttendance === "UNCONFIRMED" ? "Unconfirmed" : null;

  return (
    <div className="stack">
      <StatusBanner message={message} kind={kind} />
      {past && attendanceLabel ? (
        <p className={`attendance-chip attendance-${(myAttendance ?? "").toLowerCase()}`} data-testid="attendance-chip">
          {attendanceLabel}
        </p>
      ) : null}
      <div className="row">
        {booked && !past ? (
          <span className="chip" aria-current="true">
            You’re going
          </span>
        ) : full && !booked && !past ? (
          <span className="chip">This event is full</span>
        ) : past ? null : (
          <button type="button" onClick={() => attend()} disabled={busy}>
            Attend
          </button>
        )}
        {canCancel ? (
          <button className="secondary" type="button" onClick={() => cancel()} disabled={busy}>
            Cancel booking
          </button>
        ) : null}
        {canSayWent ? (
          <button type="button" onClick={() => sayWent()} disabled={busy}>
            I went
          </button>
        ) : null}
        {canSayMissed ? (
          <button className="secondary" type="button" onClick={() => markOwn("ABSENT")} disabled={busy}>
            I didn’t
          </button>
        ) : null}
        <button className="ghost" type="button" onClick={toggleStar} aria-pressed={star}>
          {star ? "Starred" : "Star"}
        </button>
        {canEdit && seriesId && eventStatus !== "PENDING" ? (
          <>
            <Link className="button ghost" href={eventEditFromCalendarHref(eventId, returnTo, "this")}>
              Edit One Off
            </Link>
            <Link className="button ghost" href={eventEditFromCalendarHref(eventId, returnTo, "future")}>
              Edit Series
            </Link>
          </>
        ) : canEdit ? (
          <Link className="button ghost" href={eventEditFromCalendarHref(eventId, returnTo)}>
            Edit
          </Link>
        ) : null}
      </div>
      {dialog}
      {feedbackPending ? <div ref={feedbackRef} className="event-feedback-followup" data-testid="event-feedback-followup">
        <EventFeedbackBox eventId={eventId} eventTitle={eventTitle} eventWhen={eventWhen} />
      </div> : null}
    </div>
  );
}

export function RemoveAttendeeButton({
  eventId,
  userId,
  name
}: {
  eventId: string;
  userId: string;
  name: string;
}) {
  const router = useRouter();
  const [dialog, confirm] = useConfirm();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function remove() {
    const ok = await confirm({
      title: `Remove ${name}?`,
      body: "Their Attend place will be freed.",
      confirmLabel: "Remove",
      destructive: true
    });
    if (!ok) return;
    setBusy(true);
    const result = await requestJson("/api/bookings", { method: "DELETE", body: { eventId, userId } });
    setBusy(false);
    if (!result.ok) {
      setMessage(result.error);
      return;
    }
    router.refresh();
  }

  return (
    <>
      <button className="ghost" type="button" onClick={remove} disabled={busy} data-testid="remove-attendee">
        Remove
      </button>
      <StatusBanner message={message} kind="error" />
      {dialog}
    </>
  );
}
