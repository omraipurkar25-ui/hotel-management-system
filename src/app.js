import { calculateMetrics, createInitialState, createReservation, dateOffset, markRoomReady, transitionReservation } from "./store.js";

const STORAGE_KEY = "staywise-hotel-data-v2";
const LEGACY_STORAGE_KEY = "staywise-hotel-data-v1";
const LEGACY_PROFILE_KEY = "staywise-manager-profile-v1";
const PAGE_NAMES = { dashboard: "Overview", reservations: "Reservations", rooms: "Rooms", guests: "Guests", reports: "Reports" };
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const fullDate = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric" });
const icon = (name) => {
  const paths = {
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    bed: '<path d="M3 19v-8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v8M3 15h18M7 9V6a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v3"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    dollar: '<path d="M12 2v20M17 6.5c-.8-1-2.3-1.5-4.5-1.5-2.5 0-4 1.1-4 3s1.5 3 4.5 3 4.5 1 4.5 3-1.6 3.5-4.5 3.5-4.5-.8-5.5-2"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 10h18"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
  };
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name] || paths.arrow}</svg>`;
};

function loadState() {
  try {
    localStorage.removeItem(LEGACY_STORAGE_KEY);
    localStorage.removeItem(LEGACY_PROFILE_KEY);
    const key = profile?.email ? `${STORAGE_KEY}:${encodeURIComponent(profile.email)}` : STORAGE_KEY;
    let saved = localStorage.getItem(key);
    if (!saved && profile?.email) {
      saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        localStorage.setItem(key, saved);
        localStorage.removeItem(STORAGE_KEY);
      }
    }
    if (!saved) return createInitialState();
    const parsed = JSON.parse(saved);
    if (!Array.isArray(parsed.rooms) || !Array.isArray(parsed.guests) || !Array.isArray(parsed.reservations)) {
      throw new Error("Saved hotel data has an invalid shape.");
    }
    return parsed;
  } catch (error) {
    console.error("Could not load saved hotel data:", error);
    return createInitialState();
  }
}

let state = createInitialState();
let profile = null;
let activePage = "dashboard";
let reservationFilter = "all";
let roomFilter = "all";
let searchTerm = "";

const content = document.querySelector("#page-content");
const modalBackdrop = document.querySelector("#modal-backdrop");
const form = document.querySelector("#reservation-form");
const profileModalBackdrop = document.querySelector("#profile-modal-backdrop");
const authForm = document.querySelector("#auth-form");

function saveState() {
  const key = profile?.email ? `${STORAGE_KEY}:${encodeURIComponent(profile.email)}` : STORAGE_KEY;
  localStorage.setItem(key, JSON.stringify(state));
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

function guestFor(reservation) {
  return state.guests.find((guest) => guest.id === reservation.guestId) || { name: "Guest", email: "", phone: "" };
}
function roomFor(reservation) {
  return state.rooms.find((room) => room.id === reservation.roomId) || { id: "—", name: "Unknown room", type: "" };
}
function initials(name) {
  return name.split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase();
}
function badge(status) {
  const labels = { "checked-in": "Checked in", "checked-out": "Checked out", confirmed: "Confirmed" };
  return `<span class="status-badge status-${escapeHTML(status)}"><i></i>${escapeHTML(labels[status] || status)}</span>`;
}
function pageHeader(eyebrow, title, subtitle, action = "") {
  return `<div class="page-heading"><div><span class="eyebrow">${eyebrow}</span><h1>${title}</h1><p>${subtitle}</p></div>${action}</div>`;
}
function buttonNewReservation(label = "New reservation") {
  return `<button class="button button-primary" data-action="new-reservation"><span class="button-plus">+</span>${label}</button>`;
}
function matched(value) {
  return String(value ?? "").toLowerCase().includes(searchTerm.toLowerCase());
}
function reservationRows(reservations) {
  const filtered = reservations.filter((reservation) => (
    (reservationFilter === "all" || reservation.status === reservationFilter)
    && [reservation.id, guestFor(reservation).name, guestFor(reservation).email, roomFor(reservation).name].some(matched)
  ));
  if (!filtered.length) {
    const message = reservations.length
      ? "No matching reservations found."
      : "No reservations yet. Create a reservation to get started.";
    return `<tr><td colspan="7" class="empty-cell">${message}</td></tr>`;
  }
  return filtered.map((reservation) => {
    const guest = guestFor(reservation);
    const room = roomFor(reservation);
    const action = reservation.status === "confirmed" && reservation.checkIn <= dateOffset()
      ? `<button class="table-action" data-action="check-in" data-id="${escapeHTML(reservation.id)}">Check in</button>`
      : reservation.status === "confirmed"
        ? '<span class="muted-cell">Upcoming</span>'
      : reservation.status === "checked-in"
        ? `<button class="table-action" data-action="check-out" data-id="${escapeHTML(reservation.id)}">Check out</button>`
        : '<span class="muted-cell">—</span>';
    return `<tr>
      <td><span class="reservation-id">${escapeHTML(reservation.id)}</span></td>
      <td><span class="guest-cell"><span class="guest-avatar avatar-${Math.abs(guest.name.charCodeAt(0) || 0) % 5}">${escapeHTML(initials(guest.name))}</span><span><strong>${escapeHTML(guest.name)}</strong><small>${escapeHTML(guest.email)}</small></span></span></td>
      <td><span class="room-name">${escapeHTML(room.name)}</span><small class="cell-sub">${escapeHTML(room.type)}</small></td>
      <td>${escapeHTML(shortDate.format(new Date(`${reservation.checkIn}T12:00:00`)))} <span class="date-divider">→</span> ${escapeHTML(shortDate.format(new Date(`${reservation.checkOut}T12:00:00`)))}</td>
      <td>${escapeHTML(reservation.channel)}</td><td>${badge(reservation.status)}</td><td>${action}</td>
    </tr>`;
  }).join("");
}
function reservationTable(reservations, compact = false) {
  return `<div class="table-wrap"><table class="${compact ? "compact-table" : ""}">
    <thead><tr><th>BOOKING ID</th><th>GUEST</th><th>ROOM</th><th>STAY</th><th>CHANNEL</th><th>STATUS</th><th></th></tr></thead>
    <tbody>${reservationRows(reservations)}</tbody>
  </table></div>`;
}
function reservationFilters() {
  return `<div class="filter-tabs" role="group" aria-label="Filter reservations">
    ${[["all", "All"], ["confirmed", "Confirmed"], ["checked-in", "Checked in"], ["checked-out", "Checked out"]].map(([value, label]) =>
      `<button class="filter-tab ${reservationFilter === value ? "selected" : ""}" data-filter-reservations="${value}">${label}<span>${value === "all" ? state.reservations.length : state.reservations.filter((item) => item.status === value).length}</span></button>`).join("")}
  </div>`;
}
function metricCard(label, value, change, note, symbol, color, trend = "up") {
  const direction = trend === "up" ? "↗" : trend === "down" ? "↘" : "";
  return `<article class="metric-card"><div class="metric-top"><span>${label}</span><span class="metric-icon metric-${color}">${icon(symbol)}</span></div><div class="metric-value">${value}</div><div class="metric-foot"><span class="metric-change ${trend}">${direction ? `${direction} ` : ""}${change}</span><span>${note}</span></div></article>`;
}
function roomCard(room) {
  const statusLabels = { available: "Available", occupied: "Occupied", cleaning: "Needs cleaning", maintenance: "Maintenance" };
  const activeReservation = state.reservations.find((reservation) => reservation.roomId === room.id && reservation.status === "checked-in");
  const guest = activeReservation ? guestFor(activeReservation) : null;
  const roomAction = room.status === "cleaning" ? "Mark clean" : "Mark available";
  return `<article class="room-card room-${escapeHTML(room.accent)}">
    <div class="room-card-top"><span class="room-number">ROOM ${escapeHTML(room.id)}</span><span class="room-status room-status-${escapeHTML(room.status)}"><i></i>${statusLabels[room.status]}</span></div>
    <div class="room-illustration"><div class="room-art-window"></div><div class="room-art-lamp"></div><div class="room-art-bed"><span></span></div><div class="room-art-table"></div></div>
    <div class="room-card-bottom"><div><h3>${escapeHTML(room.name)}</h3><p>${escapeHTML(room.type)} <span>·</span> Floor ${room.floor}</p></div><div class="room-price">${money.format(room.rate)}<small>/ night</small></div></div>
    ${guest ? `<div class="room-guest"><span class="guest-avatar avatar-1">${escapeHTML(initials(guest.name))}</span><span><strong>${escapeHTML(guest.name)}</strong><small>Until ${escapeHTML(shortDate.format(new Date(`${activeReservation.checkOut}T12:00:00`)))}</small></span><button class="room-action" data-action="check-out" data-id="${escapeHTML(activeReservation.id)}" aria-label="Check out ${escapeHTML(guest.name)}">···</button></div>` : ""}
    ${room.status === "cleaning" || room.status === "maintenance" ? `<div class="room-ready-row"><span>${room.status === "cleaning" ? "Housekeeping" : "Maintenance"}</span><button class="table-action" data-action="mark-room-ready" data-room-id="${escapeHTML(room.id)}">${roomAction}</button></div>` : ""}
  </article>`;
}

function dashboardPage() {
  const metrics = calculateMetrics(state);
  const todaysReservations = state.reservations
    .filter((reservation) => reservation.status !== "checked-out" && reservation.status !== "cancelled")
    .sort((a, b) => a.checkIn.localeCompare(b.checkIn))
    .slice(0, 5);
  const arrivals = metrics.arrivals;
  const departed = state.reservations.filter((item) => item.checkOut === dateOffset() && item.status === "checked-out").length;
  const departuresToday = metrics.departures + departed;
  const roomsOccupied = state.rooms.filter((room) => room.status === "occupied");
  const occupancyWidth = Math.min(metrics.occupancy, 100);
  const currentDay = new Date().getDate();
  const currentMonth = new Date().getMonth();
  const currentYear = new Date().getFullYear();
  const dailyRevenue = Array.from({ length: currentDay }, () => 0);
  state.reservations
    .filter((reservation) => reservation.status === "checked-in" || reservation.status === "checked-out")
    .forEach((reservation) => {
      const checkInDate = new Date(`${reservation.checkIn}T12:00:00`);
      if (checkInDate.getFullYear() === currentYear && checkInDate.getMonth() === currentMonth) {
        dailyRevenue[checkInDate.getDate() - 1] += reservation.total;
      }
    });
  const maximumDailyRevenue = Math.max(...dailyRevenue, 1);
  const hasRevenue = dailyRevenue.some((amount) => amount > 0);
  const revenueBars = dailyRevenue.map((amount) => amount ? Math.max(6, Math.round((amount / maximumDailyRevenue) * 90)) : 0);
  const chartDays = [1, Math.floor(currentDay * 0.25), Math.floor(currentDay * 0.5), Math.floor(currentDay * 0.75), currentDay];
  const monthLabel = new Intl.DateTimeFormat("en-US", { month: "short" }).format(new Date());
  return `${pageHeader(fullDate.format(new Date()).toUpperCase(), `Good morning, ${escapeHTML(profile.name)} <span class='heading-wave'>✳</span>`, "Here’s what’s happening at your property today.", buttonNewReservation())}
    <div class="metric-grid">
      ${metricCard("Occupancy rate", `${metrics.occupancy}%`, "Live", "rooms occupied", "bed", "blue", "neutral")}
      ${metricCard("Tracked revenue", money.format(metrics.revenue), hasRevenue ? "Recorded" : "No data yet", hasRevenue ? "current and completed stays" : "bookings will appear here", "dollar", "green", "neutral")}
      ${metricCard("Arrivals today", String(arrivals).padStart(2, "0"), arrivals ? `${arrivals} expected` : "No arrivals", "check-in guests", "calendar", "orange", "neutral")}
      ${metricCard("Departures today", String(departuresToday).padStart(2, "0"), departed ? `${departed} completed` : metrics.departures ? `${metrics.departures} due today` : "No check-outs", "check-out guests", "user", "purple", "neutral")}
    </div>
    <div class="dashboard-grid">
      <section class="panel occupancy-panel">
        <div class="panel-heading"><div><h2>Room overview</h2><p>A quick look at your property</p></div><a class="text-link" href="#rooms" data-page="rooms">View all rooms ${icon("arrow")}</a></div>
        <div class="occupancy-summary"><div><strong>${metrics.occupied}<span>/${metrics.roomCount}</span></strong><small>rooms occupied</small></div><span class="occupancy-pill">${metrics.occupancy}% occupancy</span></div>
        <div class="occupancy-track"><span style="width:${occupancyWidth}%"></span></div>
        <div class="occupancy-legend"><span><i class="legend-dot dot-occupied"></i>Occupied <strong>${metrics.occupied}</strong></span><span><i class="legend-dot dot-available"></i>Available <strong>${state.rooms.filter((r) => r.status === "available").length}</strong></span><span><i class="legend-dot dot-cleaning"></i>Cleaning <strong>${state.rooms.filter((r) => r.status === "cleaning").length}</strong></span></div>
        <div class="room-preview-grid">${roomsOccupied.length ? roomsOccupied.map(roomCard).join("") : '<div class="room-preview-empty">No guests checked in right now.</div>'}</div>
      </section>
      <section class="panel revenue-panel">
        <div class="panel-heading"><div><h2>Revenue</h2><p>Daily performance this month</p></div><button class="select-button" data-page="reports">This month <span>⌄</span></button></div>
        <div class="revenue-total"><strong>${money.format(metrics.revenue)}</strong><span class="metric-change neutral">${hasRevenue ? "Recorded revenue" : "No revenue data"}</span></div>
        <div class="chart-area"><div class="chart-y-labels"><span>$3k</span><span>$2k</span><span>$1k</span><span>$0</span></div><div class="bar-chart" aria-label="Daily revenue chart">${hasRevenue ? revenueBars.map((height, index) => `<span class="chart-bar ${index === currentDay - 1 ? "highlight" : ""}" style="height:${height}%"><i>${money.format(dailyRevenue[index])}</i></span>`).join("") : '<div class="chart-empty">No revenue data yet</div>'}</div></div>
        <div class="chart-x-labels">${chartDays.map((day, index) => `<span>${day === currentDay ? "Today" : `${day} ${monthLabel}`}</span>`).join("")}</div>
        <div class="revenue-note"><span class="revenue-note-icon">↗</span><span><strong>${hasRevenue ? "Revenue is being tracked" : "Ready for your first booking"}</strong><small>${hasRevenue ? "This view updates as guests check in and out." : "Create a reservation to see your revenue performance."}</small></span></div>
      </section>
    </div>
    <section class="panel arrivals-panel"><div class="panel-heading"><div><h2>Today at a glance</h2><p>Upcoming guest activity and reservations</p></div><a class="text-link" href="#reservations" data-page="reservations">All reservations ${icon("arrow")}</a></div>${reservationTable(todaysReservations, true)}</section>`;
}

function reservationsPage() {
  return `${pageHeader("GUEST JOURNEY", "Reservations", "Manage bookings, arrivals, and departures.", buttonNewReservation())}
    <div class="reservation-summary-strip">
      <div><span class="summary-icon summary-blue">${icon("calendar")}</span><span><small>TOTAL BOOKINGS</small><strong>${state.reservations.length}</strong></span></div>
      <div><span class="summary-icon summary-green">${icon("check")}</span><span><small>CONFIRMED</small><strong>${state.reservations.filter((r) => r.status === "confirmed").length}</strong></span></div>
      <div><span class="summary-icon summary-orange">${icon("user")}</span><span><small>IN-HOUSE GUESTS</small><strong>${state.reservations.filter((r) => r.status === "checked-in").length}</strong></span></div>
    </div>
    <section class="panel listing-panel"><div class="panel-heading"><div><h2>All reservations</h2><p>Every booking, all in one place.</p></div><button class="button button-secondary" data-action="export-reservations">↓ <span>Export</span></button></div>${reservationFilters()}${reservationTable(state.reservations)}</section>`;
}

function roomsPage() {
  const visible = state.rooms.filter((room) => (roomFilter === "all" || room.status === roomFilter)
    && [room.id, room.name, room.type, room.status].some(matched));
  const filters = [["all", "All rooms"], ["available", "Available"], ["occupied", "Occupied"], ["cleaning", "Cleaning"], ["maintenance", "Maintenance"]];
  return `${pageHeader("YOUR PROPERTY", "Rooms & suites", "A real-time view of every room at The Harbor House.", `<span class="room-count-label">${state.rooms.length} thoughtfully designed rooms</span>`)}
    <div class="room-toolbar"><div class="filter-tabs room-filter-tabs">${filters.map(([value, label]) => `<button class="filter-tab ${roomFilter === value ? "selected" : ""}" data-filter-rooms="${value}">${label}${value === "all" ? `<span>${state.rooms.length}</span>` : ""}</button>`).join("")}</div><div class="room-legend"><span><i class="legend-dot dot-occupied"></i>Occupied</span><span><i class="legend-dot dot-available"></i>Available</span><span><i class="legend-dot dot-cleaning"></i>Needs attention</span></div></div>
    <div class="room-grid">${visible.map(roomCard).join("") || '<div class="empty-state">No rooms match this view.</div>'}</div>`;
}

function guestsPage() {
  const visible = state.guests.filter((guest) => [guest.name, guest.email, guest.phone].some(matched));
  return `${pageHeader("PEOPLE FIRST", "Guests", "Get to know the people who make your hotel special.", `<span class="guest-total">${state.guests.length} guests</span>`)}
    <section class="panel listing-panel"><div class="panel-heading"><div><h2>Your guests</h2><p>Guest profiles and stay history.</p></div><button class="button button-secondary" data-action="export-guests">↓ <span>Export</span></button></div>
    <div class="table-wrap"><table><thead><tr><th>GUEST</th><th>CONTACT</th><th>STAYS</th><th>GUEST SINCE</th><th>LAST ACTIVITY</th></tr></thead><tbody>
      ${visible.map((guest) => {
        const latest = state.reservations.filter((r) => r.guestId === guest.id).sort((a, b) => b.checkIn.localeCompare(a.checkIn))[0];
        return `<tr><td><span class="guest-cell"><span class="guest-avatar avatar-${Math.abs(guest.name.charCodeAt(0) || 0) % 5}">${escapeHTML(initials(guest.name))}</span><span><strong>${escapeHTML(guest.name)}</strong><small>Returning guest${guest.visits > 1 ? " · Favorite" : ""}</small></span></span></td><td><span class="room-name">${escapeHTML(guest.email)}</span><small class="cell-sub">${escapeHTML(guest.phone)}</small></td><td><span class="stay-count">${guest.visits}<small> ${guest.visits === 1 ? "stay" : "stays"}</small></span></td><td>${escapeHTML(shortDate.format(new Date(`${guest.joined}T12:00:00`)))}</td><td>${latest ? `<span class="guest-activity">${badge(latest.status)}<small>${escapeHTML(latest.id)}</small></span>` : '<span class="muted-cell">New guest</span>'}</td></tr>`;
      }).join("") || `<tr><td colspan="5" class="empty-cell">${state.guests.length ? "No guests match your search." : "No guest records yet. Guests are added with reservations."}</td></tr>`}
    </tbody></table></div></section>`;
}

function reportsPage() {
  const metrics = calculateMetrics(state);
  const checkedOut = state.reservations.filter((r) => r.status === "checked-out");
  const completedRevenue = checkedOut.reduce((sum, r) => sum + r.total, 0);
  const avgStay = checkedOut.length ? (checkedOut.reduce((sum, r) => sum + (Date.parse(`${r.checkOut}T00:00:00Z`) - Date.parse(`${r.checkIn}T00:00:00Z`)) / 86_400_000, 0) / checkedOut.length).toFixed(1) : "0.0";
  const currentYear = new Date().getFullYear();
  const monthlyRevenue = Array.from({ length: 12 }, (_, month) => state.reservations
    .filter((reservation) => (
      (reservation.status === "checked-in" || reservation.status === "checked-out")
      && new Date(`${reservation.checkIn}T12:00:00`).getFullYear() === currentYear
      && new Date(`${reservation.checkIn}T12:00:00`).getMonth() === month
    ))
    .reduce((sum, reservation) => sum + reservation.total, 0));
  const maximumMonthlyRevenue = Math.max(...monthlyRevenue, 1);
  const hasRevenue = monthlyRevenue.some((amount) => amount > 0);
  const channelCounts = ["Direct", "Booking.com", "Expedia", "Airbnb"].map((channel) => ({
    channel, count: state.reservations.filter((r) => r.channel === channel).length,
  }));
  const maxChannel = Math.max(...channelCounts.map((item) => item.count), 1);
  return `${pageHeader("THE BIG PICTURE", "Reports", "Understand how your property is performing.", `<button class="button button-secondary" data-action="export-reservations">↓ <span>Export report</span></button>`)}
    <div class="metric-grid report-metrics">
      ${metricCard("Total room revenue", money.format(metrics.revenue), hasRevenue ? "Recorded" : "No data yet", "current and completed stays", "dollar", "green", "neutral")}
      ${metricCard("Occupancy rate", `${metrics.occupancy}%`, "Live", "rooms occupied", "bed", "blue", "neutral")}
      ${metricCard("Completed bookings", String(checkedOut.length), checkedOut.length ? "Recorded" : "No data yet", "checked-out stays", "check", "orange", "neutral")}
      ${metricCard("Average length of stay", `${avgStay} <small>nights</small>`, checkedOut.length ? "Recorded" : "No data yet", "completed stays", "calendar", "purple", "neutral")}
    </div>
    <div class="reports-grid"><section class="panel report-chart-panel"><div class="panel-heading"><div><h2>Revenue summary</h2><p>Room revenue from completed and current stays</p></div><span class="report-period">${currentYear}</span></div><div class="report-revenue">${money.format(metrics.revenue)}<span> in tracked bookings</span></div><div class="report-bars">${monthlyRevenue.map((revenue, month) => `<div><span style="height:${revenue ? Math.max(10, Math.round((revenue / maximumMonthlyRevenue) * 100)) : 0}%"></span><small>${new Intl.DateTimeFormat("en-US", { month: "short" }).format(new Date(currentYear, month, 1))}</small></div>`).join("")}</div>${hasRevenue ? "" : '<p class="chart-empty-label">No revenue data recorded yet.</p>'}<div class="report-chart-caption"><span>Total completed revenue</span><strong>${money.format(completedRevenue)}</strong></div></section>
    <section class="panel channel-panel"><div class="panel-heading"><div><h2>Booking channels</h2><p>Where your guests find you</p></div></div><div class="channel-list">${channelCounts.map(({ channel, count }, index) => `<div class="channel-row"><div class="channel-label"><span class="channel-dot channel-${index}"></span><span>${channel}</span><strong>${count}</strong></div><div class="channel-track"><span class="channel-bar channel-bar-${index}" style="width:${Math.round((count / maxChannel) * 100)}%"></span></div></div>`).join("")}</div><div class="channel-footnote">${state.reservations.length ? `${state.reservations.length} total reservations tracked` : "Channel data will appear after the first reservation."}</div></section></div>
    <section class="panel report-table-panel"><div class="panel-heading"><div><h2>Booking performance</h2><p>Reservation status across your property</p></div></div>${reservationTable(state.reservations)}</section>`;
}

const pageRenderers = { dashboard: dashboardPage, reservations: reservationsPage, rooms: roomsPage, guests: guestsPage, reports: reportsPage };
function render() {
  content.innerHTML = pageRenderers[activePage]();
  document.querySelector("#breadcrumb-page").textContent = PAGE_NAMES[activePage];
  document.querySelector("#profile-name").textContent = profile.name;
  document.querySelector("#profile-avatar-label").textContent = initials(profile.name);
  document.querySelector("#profile-button").setAttribute("aria-label", `Open account for ${profile.name}`);
  document.querySelectorAll(".nav-link").forEach((link) => link.classList.toggle("active", link.dataset.page === activePage));
  const pending = state.reservations.filter((r) => r.status === "confirmed").length;
  const count = document.querySelector("#reservation-count");
  count.textContent = pending || "";
  count.hidden = !pending;
  document.querySelector("#today-label").textContent = fullDate.format(new Date());
}

function navigate(page) {
  if (!profile || !pageRenderers[page]) return;
  activePage = page;
  searchTerm = "";
  document.querySelector("#global-search").value = "";
  if (location.hash !== `#${page}`) history.replaceState(null, "", `#${page}`);
  render();
}

function openReservationModal() {
  const select = document.querySelector("#room-select");
  const rooms = state.rooms.filter((room) => room.status === "available");
  if (!rooms.length) return showToast("No rooms are available to reserve right now.", "warning");
  select.innerHTML = rooms.map((room) => `<option value="${escapeHTML(room.id)}">Room ${escapeHTML(room.id)} · ${escapeHTML(room.name)} · ${money.format(room.rate)}/night</option>`).join("");
  form.reset();
  form.elements.checkIn.value = dateOffset();
  form.elements.checkOut.value = dateOffset(1);
  form.elements.partySize.value = "2";
  document.querySelector("#form-error").textContent = "";
  modalBackdrop.hidden = false;
  form.elements.guestName.focus();
}
function closeReservationModal() {
  modalBackdrop.hidden = true;
}
function openProfileModal() {
  document.querySelector("#account-name").textContent = profile.name;
  document.querySelector("#account-email").textContent = profile.email;
  document.querySelector("#signout-error").textContent = "";
  profileModalBackdrop.hidden = false;
  document.querySelector("#signout-button").focus();
}
function closeProfileModal() {
  profileModalBackdrop.hidden = true;
}
let authMode = "signup";
function setAuthMode(mode) {
  authMode = mode === "login" ? "login" : "signup";
  const isSignup = authMode === "signup";
  const nameField = document.querySelector("#auth-name-field");
  const confirmField = document.querySelector("#auth-confirm-field");
  const nameInput = authForm.elements.namedItem("name");
  const passwordInput = authForm.elements.namedItem("password");
  const confirmInput = authForm.elements.namedItem("confirmPassword");
  authForm.reset();
  nameField.hidden = !isSignup;
  confirmField.hidden = !isSignup;
  nameInput.required = isSignup;
  confirmInput.required = isSignup;
  passwordInput.autocomplete = isSignup ? "new-password" : "current-password";
  confirmInput.autocomplete = "new-password";
  document.querySelector("#auth-title").textContent = isSignup ? "Create your manager account" : "Welcome back";
  document.querySelector("#auth-description").textContent = isSignup
    ? "Sign up to access your hotel workspace."
    : "Log in to continue to your hotel workspace.";
  document.querySelector("#auth-password-help").hidden = !isSignup;
  document.querySelector("#auth-submit").textContent = isSignup ? "Create account" : "Log in";
  document.querySelector("#signup-tab").setAttribute("aria-selected", String(isSignup));
  document.querySelector("#login-tab").setAttribute("aria-selected", String(!isSignup));
  document.querySelector("#auth-note").textContent = isSignup
    ? "Accounts are stored on this computer. Use a unique password."
    : "Your session is protected with an HttpOnly browser cookie.";
  document.querySelector("#auth-error").textContent = "";
}

function showAuthentication(mode) {
  profile = null;
  state = createInitialState();
  document.querySelector("#app-shell").hidden = true;
  document.querySelector("#auth-screen").hidden = false;
  setAuthMode(mode);
  authForm.elements.namedItem("email").focus();
}

function acceptSession(user) {
  if (!user || typeof user.name !== "string" || typeof user.email !== "string") {
    throw new Error("The server returned an invalid account.");
  }
  profile = { name: user.name, email: user.email };
  state = loadState();
  document.querySelector("#auth-screen").hidden = true;
  document.querySelector("#app-shell").hidden = false;
  render();
}

async function initializeAuthentication() {
  try {
    const response = await fetch("/api/auth/session");
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Unable to check your session.");
    if (result.user) {
      acceptSession(result.user);
    } else {
      document.querySelector("#auth-screen").hidden = false;
      setAuthMode(result.hasAccounts ? "login" : "signup");
    }
  } catch (error) {
    console.error("Could not check the account session:", error);
    document.querySelector("#auth-screen").hidden = false;
    setAuthMode("signup");
    document.querySelector("#auth-error").textContent = "Could not connect to the hotel server. Refresh to try again.";
  }
}

let toastTimer;
function showToast(message, type = "success") {
  const region = document.querySelector("#toast-region");
  region.innerHTML = `<div class="toast toast-${type}"><span class="toast-symbol">${type === "success" ? "✓" : "!"}</span><span>${escapeHTML(message)}</span><button type="button" aria-label="Dismiss notification">×</button></div>`;
  region.querySelector("button").addEventListener("click", () => { region.innerHTML = ""; });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { region.innerHTML = ""; }, 3600);
}

function downloadCSV(filename, rows) {
  const csv = rows.map((row) => row.map((value) => `"${String(value ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
  showToast("Your CSV export is ready.");
}
function exportReservations() {
  const rows = [["Booking ID", "Guest", "Email", "Room", "Check-in", "Check-out", "Guests", "Total", "Status", "Channel"]];
  state.reservations.forEach((reservation) => {
    const guest = guestFor(reservation);
    rows.push([reservation.id, guest.name, guest.email, roomFor(reservation).id, reservation.checkIn, reservation.checkOut, reservation.partySize, reservation.total, reservation.status, reservation.channel]);
  });
  downloadCSV("staywise-reservations.csv", rows);
}

document.addEventListener("click", (event) => {
  const pageLink = event.target.closest("[data-page]");
  if (pageLink) {
    event.preventDefault();
    navigate(pageLink.dataset.page);
    return;
  }
  const actionButton = event.target.closest("[data-action]");
  if (actionButton) {
    const { action, id } = actionButton.dataset;
    if (action === "new-reservation") openReservationModal();
    if (action === "check-in" || action === "check-out") {
      try {
        transitionReservation(state, id, action);
        saveState();
        render();
        showToast(action === "check-in" ? "Guest checked in. Welcome!" : "Guest checked out. Room marked for cleaning.");
      } catch (error) {
        showToast(error.message, "warning");
      }
    }
    if (action === "mark-room-ready") {
      try {
        markRoomReady(state, actionButton.dataset.roomId);
        saveState();
        render();
        showToast(`Room ${actionButton.dataset.roomId} is available for guests.`);
      } catch (error) {
        showToast(error.message, "warning");
      }
    }
    if (action === "export-reservations") exportReservations();
    if (action === "export-guests") {
      downloadCSV("staywise-guests.csv", [
        ["Name", "Email", "Phone", "Stays", "Guest since"],
        ...state.guests.map((guest) => [guest.name, guest.email, guest.phone, guest.visits, guest.joined]),
      ]);
    }
    return;
  }
  const filter = event.target.closest("[data-filter-reservations], [data-filter-rooms]");
  if (filter) {
    if (filter.dataset.filterReservations) reservationFilter = filter.dataset.filterReservations;
    if (filter.dataset.filterRooms) roomFilter = filter.dataset.filterRooms;
    render();
  }
});

document.querySelector("#global-search").addEventListener("input", (event) => {
  searchTerm = event.target.value.trim();
  render();
  const search = document.querySelector("#global-search");
  search.focus();
  search.setSelectionRange(search.value.length, search.value.length);
});
document.querySelector("#reservation-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const values = new FormData(form);
  const input = {
    guestName: values.get("guestName"),
    email: values.get("email"),
    phone: values.get("phone"),
    roomId: values.get("roomId"),
    partySize: Number(values.get("partySize")),
    checkIn: values.get("checkIn"),
    checkOut: values.get("checkOut"),
  };
  try {
    const result = createReservation(state, input);
    state = result.state;
    saveState();
    closeReservationModal();
    navigate("reservations");
    showToast(`Reservation ${result.reservation.id} created for ${input.guestName.trim()}.`);
  } catch (error) {
    document.querySelector("#form-error").textContent = error.message;
  }
});
document.querySelector("#signup-tab").addEventListener("click", () => setAuthMode("signup"));
document.querySelector("#login-tab").addEventListener("click", () => setAuthMode("login"));
authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = authForm.elements.namedItem("name").value.trim();
  const email = authForm.elements.namedItem("email").value.trim();
  const password = authForm.elements.namedItem("password").value;
  const confirmPassword = authForm.elements.namedItem("confirmPassword").value;
  const error = document.querySelector("#auth-error");
  const submitButton = document.querySelector("#auth-submit");
  if (authMode === "signup" && password !== confirmPassword) {
    error.textContent = "Passwords do not match.";
    return;
  }
  submitButton.disabled = true;
  error.textContent = "";
  try {
    const response = await fetch(`/api/auth/${authMode}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(authMode === "signup" ? { name, email, password } : { email, password }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Unable to sign in.");
    acceptSession(result.user);
    showToast(authMode === "signup" ? "Your account is ready." : "You are signed in.");
  } catch (requestError) {
    error.textContent = requestError.message || "Unable to reach the hotel server.";
  } finally {
    submitButton.disabled = false;
  }
});
document.querySelector("#modal-close").addEventListener("click", closeReservationModal);
modalBackdrop.addEventListener("click", (event) => {
  if (event.target === modalBackdrop) closeReservationModal();
});
document.querySelector("#profile-button").addEventListener("click", openProfileModal);
document.querySelector("#profile-modal-close").addEventListener("click", closeProfileModal);
document.querySelector("#signout-button").addEventListener("click", async () => {
  const error = document.querySelector("#signout-error");
  try {
    const response = await fetch("/api/auth/logout", { method: "POST" });
    if (!response.ok) throw new Error("Unable to sign out. Try again.");
    profileModalBackdrop.hidden = true;
    showAuthentication("login");
  } catch (signoutError) {
    error.textContent = signoutError.message || "Unable to reach the hotel server.";
  }
});
profileModalBackdrop.addEventListener("click", (event) => {
  if (event.target === profileModalBackdrop) closeProfileModal();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !modalBackdrop.hidden) closeReservationModal();
  if (event.key === "Escape" && !profileModalBackdrop.hidden) closeProfileModal();
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    document.querySelector("#global-search").focus();
  }
});
document.querySelector("#notification-button").addEventListener("click", () => {
  const metrics = calculateMetrics(state);
  showToast(`${metrics.arrivals} arrivals and ${metrics.departures} departures scheduled for today.`);
});
window.addEventListener("hashchange", () => navigate(location.hash.slice(1) || "dashboard"));

const initialPage = location.hash.slice(1);
activePage = pageRenderers[initialPage] ? initialPage : "dashboard";
initializeAuthentication();
