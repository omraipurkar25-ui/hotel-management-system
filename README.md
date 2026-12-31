# Staywise

Staywise is a lightweight hotel management workspace for **The Harbor House**, a 12-room boutique hotel. It includes a live operations dashboard, reservation management, room status, guest profiles, and reporting. It starts with no guest or reservation records.

## Run locally

Requires Node.js 18 or later; there are no third-party runtime dependencies.

```sh
npm start
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173). To use another port, set `PORT` before starting the server.

## Deploy a free preview

Use [Render’s deploy flow](https://render.com/deploy?repo=https%3A%2F%2Fgithub.com%2Fomraipurkar25-ui%2Fhotel-management-system) and authorize access to this repository. The included Blueprint configures the free Node web service and Render’s HTTPS proxy. Free services sleep when idle and use an ephemeral filesystem, so manager accounts are lost when the service spins down, restarts, or redeploys. This deployment is for preview only.

## Deploy the public frontend on Netlify

The public Netlify site is connected to the `omraipurkar25-ui-hotel-management-system` GitHub branch and deploys automatically on pushes. It uses the included `netlify.toml` to run `npm run build`, publish `dist/`, and proxy `/api/*` requests to Render so sign-up and login work on the Netlify domain. The Render Blueprint allows the configured Netlify origin; if you change the Netlify site name, update `PUBLIC_ORIGINS` in `render.yaml` to match. Hotel records stay in each manager’s browser, and Render’s free account store is ephemeral, so this setup is for preview use only.

## Use the app

- **Overview:** Review occupancy, revenue, arrivals, departures, room status, and today’s reservations.
- **Reservations:** Create bookings, search and filter reservations, check guests in or out, and export bookings as CSV.
- **Rooms:** Filter all rooms by their live status; occupied rooms link to their current guest and check-out action.
- **Guests:** Browse guest contact details and stay history, or export guest records.
- **Reports:** Review tracked revenue, occupancy, stay length, completed bookings, and channel mix.

Create a manager account on first use, then log in with that account on later visits. Passwords are stored as salted scrypt hashes in the local `.data/accounts.json` file, and the server issues an HttpOnly, SameSite session cookie. Sessions are held in memory and end when the server restarts or after eight hours. Sign out from the account control in the sidebar.

Reservation and room changes are saved in this browser’s local storage, separately for each account. Use the same browser profile and account to keep working with your data. Existing `staywise-hotel-data-v1` data is cleared on upgrade; to remove newly created records, clear the `staywise-hotel-data-v2` account-specific local-storage key.

## Test

```sh
npm test
```

The tests use Node’s built-in test runner and cover account creation/sign-in/sign-out, password hashing and session cookies, empty hotel data, reservation validation and pricing, check-in/check-out, server file access, and security headers.

The server listens only on `127.0.0.1`, restricts static files to the app assets, applies browser security headers, verifies same-origin authentication requests, and rate-limits account attempts. This is a local demo, not production authentication: it does not provide HTTPS, email verification, or password recovery, and hotel records remain in browser storage. Do not use it for real guest personal information or shared production use.
