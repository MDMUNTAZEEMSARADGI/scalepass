# ScalePass · Lesson 1

Explore the difference between a cached API response and a customer's draft booking.

## Run locally

Use Node.js 24 and npm. From this folder, run `npm ci` on a fresh checkout, then `npm run dev`.
Open [ScalePass](http://127.0.0.1:5173) or inspect [the JSON response](http://127.0.0.1:4000/api/events).
On Windows you can use `npm.cmd` in PowerShell. Stop both servers with Ctrl+C.

Run `npm test` for API, cache and reducer tests. Run `npm run build` to type-check the workspace and build the frontend.

## Follow one click

1. Open [app.ts](apps/api/src/app.ts). Express returns three sample events from memory.
2. In [eventsApi.ts](apps/web/src/eventsApi.ts), RTK Query generates the `useGetEventsQuery` hook. [App.tsx](apps/web/src/App.tsx) calls it to load the list.
3. Select **Sundown Sessions**, then A4 and A5. Each click dispatches `toggleSeat` in [booking.ts](apps/web/src/booking.ts). The total comes from the selected seat count multiplied by the cached price.
4. Switch shows. The draft resets. The show list is already cached, so no extra request is needed.

## Four-seat limit

Select D1 through D4 for **Sundown Sessions**. D5 now has a dashed outline and cannot be selected. Deselect D2 and you can pick D5. Solid grey seats are sold.

In [booking.ts](apps/web/src/booking.ts), `toggleSeat` handles removal first so you can still swap seats at the limit. The [reducer test](apps/web/src/booking.test.ts) dispatches a fifth selection directly to verify the limit even when the UI is bypassed.

This demo has no database or checkout. Selecting a seat only changes the current browser's Redux state. A real reservation will need the server to check availability and enforce limits.
