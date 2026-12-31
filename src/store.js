const DAY = 24 * 60 * 60 * 1000;

export function dateOffset(days = 0) {
  const date = new Date(Date.now() + days * DAY);
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return localDate.toISOString().slice(0, 10);
}

export function createInitialState() {
  const rooms = [
    { id: "101", name: "Harbor King", type: "King suite", floor: 1, rate: 289, capacity: 2, status: "available", accent: "blue" },
    { id: "102", name: "Garden Queen", type: "Queen room", floor: 1, rate: 219, capacity: 2, status: "available", accent: "sage" },
    { id: "103", name: "Coastal Twin", type: "Twin room", floor: 1, rate: 199, capacity: 2, status: "cleaning", accent: "sand" },
    { id: "201", name: "Lighthouse Suite", type: "Suite", floor: 2, rate: 389, capacity: 4, status: "available", accent: "rose" },
    { id: "202", name: "Harbor View", type: "King room", floor: 2, rate: 259, capacity: 2, status: "available", accent: "blue" },
    { id: "203", name: "The Nook", type: "Queen room", floor: 2, rate: 229, capacity: 2, status: "available", accent: "sage" },
    { id: "301", name: "Captain's Quarters", type: "Suite", floor: 3, rate: 429, capacity: 4, status: "available", accent: "sand" },
    { id: "302", name: "Sea Glass", type: "King room", floor: 3, rate: 269, capacity: 2, status: "available", accent: "rose" },
    { id: "303", name: "Pine & Salt", type: "Queen room", floor: 3, rate: 239, capacity: 2, status: "available", accent: "sage" },
    { id: "401", name: "The Lookout", type: "Penthouse", floor: 4, rate: 549, capacity: 4, status: "maintenance", accent: "blue" },
    { id: "402", name: "Cliffside King", type: "King room", floor: 4, rate: 299, capacity: 2, status: "available", accent: "sand" },
    { id: "403", name: "Sunrise Suite", type: "Suite", floor: 4, rate: 369, capacity: 3, status: "available", accent: "rose" },
  ];
  return { rooms, guests: [], reservations: [] };
}

export function calculateMetrics(state) {
  const occupied = state.rooms.filter((room) => room.status === "occupied").length;
  const arrivals = state.reservations.filter((reservation) => reservation.checkIn === dateOffset() && reservation.status === "confirmed").length;
  const departures = state.reservations.filter((reservation) => reservation.checkOut === dateOffset() && reservation.status === "checked-in").length;
  const revenue = state.reservations
    .filter((reservation) => reservation.status === "checked-in" || reservation.status === "checked-out")
    .reduce((sum, reservation) => sum + reservation.total, 0);
  return {
    occupied,
    roomCount: state.rooms.length,
    occupancy: state.rooms.length ? Math.round((occupied / state.rooms.length) * 100) : 0,
    arrivals,
    departures,
    revenue,
    guestCount: state.guests.length,
    reservations: state.reservations.length,
  };
}

export function transitionReservation(state, reservationId, action) {
  const reservation = state.reservations.find((item) => item.id === reservationId);
  if (!reservation) throw new Error("Reservation not found.");
  const room = state.rooms.find((item) => item.id === reservation.roomId);
  if (!room) throw new Error("Room not found.");

  if (action === "check-in") {
    if (reservation.status !== "confirmed") throw new Error("Only confirmed reservations can be checked in.");
    if (reservation.checkIn > dateOffset()) throw new Error("This reservation is not scheduled to check in yet.");
    if (room.status !== "available") throw new Error("This room is not available for check-in.");
    reservation.status = "checked-in";
    room.status = "occupied";
    return state;
  }
  if (action === "check-out") {
    if (reservation.status !== "checked-in") throw new Error("Only checked-in reservations can be checked out.");
    reservation.status = "checked-out";
    room.status = "cleaning";
    return state;
  }
  throw new Error("Unsupported reservation action.");
}

export function markRoomReady(state, roomId) {
  const room = state.rooms.find((item) => item.id === roomId);
  if (!room) throw new Error("Room not found.");
  if (room.status !== "cleaning" && room.status !== "maintenance") {
    throw new Error("Only rooms that need attention can be marked ready.");
  }
  room.status = "available";
  return state;
}

export function createReservation(state, input) {
  const room = state.rooms.find((item) => item.id === input.roomId);
  if (!room || room.status !== "available") throw new Error("Choose a room that is currently available.");
  if (!input.guestName?.trim() || !input.email?.trim() || !input.phone?.trim()) {
    throw new Error("Guest name, email, and phone number are required.");
  }
  if (!input.checkIn || !input.checkOut || input.checkOut <= input.checkIn) {
    throw new Error("Check-out must be after check-in.");
  }
  if (!Number.isInteger(input.partySize) || input.partySize < 1 || input.partySize > room.capacity) {
    throw new Error(`This room accommodates up to ${room.capacity} guests.`);
  }

  const overlap = state.reservations.some((reservation) => (
    reservation.roomId === room.id
    && reservation.status !== "checked-out"
    && reservation.status !== "cancelled"
    && input.checkIn < reservation.checkOut
    && input.checkOut > reservation.checkIn
  ));
  if (overlap) throw new Error("This room already has a reservation for those dates.");

  const guestEmail = input.email.trim().toLowerCase();
  let guest = state.guests.find((item) => item.email.toLowerCase() === guestEmail);
  if (!guest) {
    guest = {
      id: `g-${Date.now()}`,
      name: input.guestName.trim(),
      email: guestEmail,
      phone: input.phone.trim(),
      visits: 0,
      joined: dateOffset(),
    };
    state.guests.unshift(guest);
  }

  const nights = (Date.parse(`${input.checkOut}T00:00:00Z`) - Date.parse(`${input.checkIn}T00:00:00Z`)) / DAY;
  const reservation = {
    id: `SW-${String(Date.now()).slice(-6)}`,
    guestId: guest.id,
    roomId: room.id,
    checkIn: input.checkIn,
    checkOut: input.checkOut,
    partySize: input.partySize,
    total: room.rate * nights,
    status: "confirmed",
    channel: "Direct",
  };
  state.reservations.unshift(reservation);
  return { state, reservation };
}
