# Staywise

Staywise is a lightweight hotel management workspace for **The Harbor House**, a 12-room boutique hotel. It includes a live operations dashboard, reservation management, room status, guest profiles, and reporting. It starts with no guest or reservation records.

## Run locally

Requires Node.js 18 or later; there are no third-party runtime dependencies.

```sh
npm start
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173). To use another port, set `PORT` before starting the server.

## Use the app

- **Overview:** Review occupancy, revenue, arrivals, departures, room status, and today’s reservations.
- **Reservations:** Create bookings, search and filter reservations, check guests in or out, and export bookings as CSV.
- **Rooms:** Filter all rooms by their live status; occupied rooms link to their current guest and check-out action.
- **Guests:** Browse guest contact details and stay history, or export guest records.
- **Reports:** Review tracked revenue, occupancy, stay length, completed bookings, and channel mix.

Reservation and room changes are saved in this browser’s local storage. Use the same browser profile to keep working with your data. Existing `staywise-hotel-data-v1` data is cleared on upgrade; to remove newly created records, clear the `staywise-hotel-data-v2` local-storage key. This browser-only demo has no authentication or server-side access controls; do not use it to store real guest personal information.

## Test

```sh
npm test
```

The tests use Node’s built-in test runner and cover the empty starting state, reservation validation, pricing, check-in/check-out state changes, and the server’s file-access and security-header behavior.

The local server only exposes the app’s HTML, CSS, and JavaScript assets. It sends a Content Security Policy and browser security headers. Reservation data is stored only in the browser; this demo has no login or server-side authorization and is not suitable for real guest data or shared production use.
