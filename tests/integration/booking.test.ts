import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "@/lib/password";

const url = process.env.TEST_DATABASE_URL;
const prisma = url ? new PrismaClient({ datasourceUrl: url }) : null;

describe.skipIf(!prisma)("booking integrity", () => {
  const db = prisma!;
  let eventId = "";
  let userA = "";
  let userB = "";
  let leaderId = "";

  beforeAll(async () => {
    const hash = await hashPassword("TestPass12");
    const cell = await db.cell.upsert({
      where: { name: "Test cell" },
      update: {},
      create: { name: "Test cell" }
    });
    const other = await db.cell.upsert({
      where: { name: "Other cell" },
      update: {},
      create: { name: "Other cell" }
    });
    const a = await db.user.create({
      data: { name: "A", cellNumber: "07100000001", passwordHash: hash, role: "member", cellId: cell.id }
    });
    const b = await db.user.create({
      data: { name: "B", cellNumber: "07100000002", passwordHash: hash, role: "member", cellId: cell.id }
    });
    const outsider = await db.user.create({
      data: { name: "C", cellNumber: "07100000003", passwordHash: hash, role: "member", cellId: other.id }
    });
    const leader = await db.user.create({
      data: { name: "L", cellNumber: "07100000004", passwordHash: hash, role: "cell leader", cellId: cell.id }
    });
    const event = await db.event.create({
      data: {
        title: "One place left",
        organisationName: "Test",
        category: "Meetup",
        startsAt: new Date(Date.now() + 86400000),
        endsAt: new Date(Date.now() + 90000000),
        status: "PUBLISHED",
        capacity: 1
      }
    });
    eventId = event.id;
    userA = a.id;
    userB = b.id;
    leaderId = leader.id;
    void outsider;
  });

  afterAll(async () => {
    await db.booking.deleteMany({ where: { eventId } });
    await db.event.deleteMany({ where: { id: eventId } });
    await db.user.deleteMany({ where: { cellNumber: { startsWith: "0710000000" } } });
    await db.$disconnect();
  });

  it("lets only one of two simultaneous bookings take the last place", async () => {
    const { attendEvent } = await import("@/lib/booking");
    const a = await db.user.findUniqueOrThrow({ where: { id: userA } });
    const b = await db.user.findUniqueOrThrow({ where: { id: userB } });
    const actorA = { id: userA, name: "A", cellNumber: "07100000001", role: "member" as const, cellId: a.cellId };
    const actorB = { id: userB, name: "B", cellNumber: "07100000002", role: "member" as const, cellId: b.cellId };

    const results = await Promise.allSettled([
      attendEvent({ eventId, userId: userA, actor: actorA }),
      attendEvent({ eventId, userId: userB, actor: actorB })
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const blocked = results.filter((r) => r.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(blocked).toHaveLength(1);
    expect(await db.booking.count({ where: { eventId } })).toBe(1);
  });

  it("stops a member booking someone else", async () => {
    const { attendEvent, BookingError } = await import("@/lib/booking");
    const a = await db.user.findUniqueOrThrow({ where: { id: userA } });
    const actor = { id: userA, name: "A", cellNumber: a.cellNumber, role: "member" as const, cellId: a.cellId };
    await expect(attendEvent({ eventId, userId: userB, actor })).rejects.toBeInstanceOf(BookingError);
  });

  it("records attendance after the finish even when the event was weeks ago", async () => {
    const { recordOwnWent, attendEvent, BookingError } = await import("@/lib/booking");
    const a = await db.user.findUniqueOrThrow({ where: { id: userA } });
    const actor = { id: userA, name: "A", cellNumber: a.cellNumber, role: "member" as const, cellId: a.cellId };
    const oldStart = new Date(Date.now() - 10 * 86400000 - 2 * 60 * 60 * 1000);
    const oldEnd = new Date(Date.now() - 10 * 86400000 - 60 * 60 * 1000);
    const finished = await db.event.create({
      data: {
        title: "Finished weeks ago",
        organisationName: "Test",
        category: "Meetup",
        startsAt: oldStart,
        endsAt: oldEnd,
        status: "PUBLISHED"
      }
    });
    const booking = await recordOwnWent({ eventId: finished.id, actor });
    expect(booking.attendance).toBe("ATTENDED");
    expect(booking.userId).toBe(userA);
    await expect(attendEvent({ eventId: finished.id, userId: userA, actor })).rejects.toBeInstanceOf(BookingError);
    const alreadyBooked = await db.event.create({
      data: {
        title: "Booked, finished weeks ago",
        organisationName: "Test",
        category: "Meetup",
        startsAt: oldStart,
        endsAt: oldEnd,
        status: "PUBLISHED"
      }
    });
    const goingBooking = await db.booking.create({
      data: { eventId: alreadyBooked.id, userId: userA, bookedById: userA, attendance: "UNCONFIRMED" }
    });
    const confirmed = await recordOwnWent({ eventId: alreadyBooked.id, actor });
    expect(confirmed.id).toBe(goingBooking.id);
    expect(confirmed.attendance).toBe("ATTENDED");
    const stillOpen = await db.event.create({
      data: {
        title: "Still open",
        organisationName: "Test",
        category: "Meetup",
        startsAt: new Date(Date.now() + 60 * 60 * 1000),
        endsAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
        status: "PUBLISHED"
      }
    });
    await expect(recordOwnWent({ eventId: stillOpen.id, actor })).rejects.toBeInstanceOf(BookingError);
    await db.booking.deleteMany({ where: { eventId: { in: [finished.id, alreadyBooked.id, stillOpen.id] } } });
    await db.event.deleteMany({ where: { id: { in: [finished.id, alreadyBooked.id, stillOpen.id] } } });
  });

  it("lets an admin book someone onto a finished event as Attend", async () => {
    const { attendEvent, BookingError } = await import("@/lib/booking");
    const hash = await hashPassword("TestPass12");
    const admin = await db.user.create({
      data: { name: "Admin late", cellNumber: "07100000005", passwordHash: hash, role: "admin" }
    });
    const oldEnd = new Date(Date.now() - 3 * 86400000);
    const finished = await db.event.create({
      data: {
        title: "Finished and full",
        organisationName: "Test",
        category: "Meetup",
        startsAt: new Date(oldEnd.getTime() - 60 * 60 * 1000),
        endsAt: oldEnd,
        status: "PUBLISHED",
        capacity: 0
      }
    });
    const actor = {
      id: admin.id,
      name: admin.name,
      cellNumber: admin.cellNumber,
      role: "admin" as const,
      cellId: null
    };
    const leader = await db.user.findUniqueOrThrow({ where: { id: leaderId } });
    const leaderActor = {
      id: leader.id,
      name: leader.name,
      cellNumber: leader.cellNumber,
      role: "cell leader" as const,
      cellId: leader.cellId
    };
    await expect(attendEvent({ eventId: finished.id, userId: userB, actor: leaderActor })).rejects.toBeInstanceOf(BookingError);
    const booking = await attendEvent({ eventId: finished.id, userId: userB, actor });
    expect(booking.attendance).toBe("UNCONFIRMED");
    expect(booking.userId).toBe(userB);
    expect(booking.bookedById).toBe(admin.id);
    await db.booking.deleteMany({ where: { eventId: finished.id } });
    await db.event.deleteMany({ where: { id: finished.id } });
    await db.user.deleteMany({ where: { id: admin.id } });
  });

  it("stops a cell leader booking another cell", async () => {
    const { attendEvent, BookingError } = await import("@/lib/booking");
    const leader = await db.user.findUniqueOrThrow({ where: { id: leaderId } });
    const outsider = await db.user.findFirstOrThrow({ where: { cellNumber: "07100000003" } });
    const actor = {
      id: leader.id,
      name: leader.name,
      cellNumber: leader.cellNumber,
      role: "cell leader" as const,
      cellId: leader.cellId
    };
    await expect(attendEvent({ eventId, userId: outsider.id, actor })).rejects.toBeInstanceOf(BookingError);
  });
});
