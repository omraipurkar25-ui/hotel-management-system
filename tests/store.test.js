import test from "node:test";
import assert from "node:assert/strict";
import { calculateMetrics, createInitialState, createReservation, dateOffset, markRoomReady, transitionReservation } from "../src/store.js";

test("initial data includes rooms but no guest or reservation records", () => {
  const state = createInitialState();
  assert.equal(state.rooms.length, 12);
  assert.equal(state.guests.length, 0);
  assert.equal(state.reservations.length, 0);
  assert.equal(calculateMetrics(state).occupied, 0);
  assert.equal(calculateMetrics(state).revenue, 0);
});

test("check-in and check-out keep reservation and room status in sync", () => {
  const state = createInitialState();
  const { reservation } = createReservation(state, {
    guestName: "Test guest",
    email: "guest@example.invalid",
    phone: "0000000000",
    roomId: "202",
    partySize: 1,
    checkIn: dateOffset(),
    checkOut: dateOffset(2),
  });
  transitionReservation(state, reservation.id, "check-in");
  assert.equal(state.reservations.find((r) => r.id === reservation.id).status, "checked-in");
  assert.equal(state.rooms.find((r) => r.id === "202").status, "occupied");

  transitionReservation(state, reservation.id, "check-out");
  assert.equal(state.reservations.find((r) => r.id === reservation.id).status, "checked-out");
  assert.equal(state.rooms.find((r) => r.id === "202").status, "cleaning");
});

test("check-in rejects a reservation when its room is not available", () => {
  const state = createInitialState();
  const { reservation } = createReservation(state, {
    guestName: "Test guest",
    email: "guest@example.invalid",
    phone: "0000000000",
    roomId: "202",
    partySize: 1,
    checkIn: dateOffset(),
    checkOut: dateOffset(2),
  });
  state.rooms.find((room) => room.id === "202").status = "occupied";
  assert.throws(() => transitionReservation(state, reservation.id, "check-in"), /not available/);
});

test("future reservations cannot be checked in early", () => {
  const state = createInitialState();
  const { reservation } = createReservation(state, {
    guestName: "Test guest",
    email: "guest@example.invalid",
    phone: "0000000000",
    roomId: "102",
    partySize: 1,
    checkIn: dateOffset(8),
    checkOut: dateOffset(10),
  });
  assert.throws(() => transitionReservation(state, reservation.id, "check-in"), /not scheduled to check in yet/);
});

test("room turnover moves cleaning rooms back to available", () => {
  const state = createInitialState();
  markRoomReady(state, "103");
  assert.equal(state.rooms.find((room) => room.id === "103").status, "available");
  assert.throws(() => markRoomReady(state, "101"), /need attention/);
});

test("new reservation creates a guest and calculates nightly room rate", () => {
  const state = createInitialState();
  const { reservation } = createReservation(state, {
    guestName: "Test guest",
    email: "GUEST@example.invalid",
    phone: "0000000000",
    roomId: "402",
    partySize: 2,
    checkIn: dateOffset(8),
    checkOut: dateOffset(11),
  });
  assert.equal(reservation.total, 897);
  assert.equal(reservation.status, "confirmed");
  assert.equal(state.guests[0].email, "guest@example.invalid");
  assert.equal(state.reservations.length, 1);
});

test("reservation validation rejects overlapping stays and excessive occupancy", () => {
  const state = createInitialState();
  const reservation = {
    guestName: "Test guest", email: "guest@example.invalid", phone: "0000000000", roomId: "102", partySize: 1,
    checkIn: dateOffset(2), checkOut: dateOffset(3),
  };
  createReservation(state, reservation);
  assert.throws(() => createReservation(state, { ...reservation, checkIn: dateOffset(2), checkOut: dateOffset(4) }), /already has a reservation/);
  assert.throws(() => createReservation(state, {
    guestName: "Test guest", email: "guest@example.invalid", phone: "0000000000", roomId: "402", partySize: 3,
    checkIn: dateOffset(8), checkOut: dateOffset(9),
  }), /accommodates up to/);
});

test("reservation dates must form a positive stay", () => {
  const state = createInitialState();
  assert.throws(() => createReservation(state, {
    guestName: "Test guest", email: "guest@example.invalid", phone: "0000000000", roomId: "402", partySize: 2,
    checkIn: dateOffset(2), checkOut: dateOffset(2),
  }), /after check-in/);
});
