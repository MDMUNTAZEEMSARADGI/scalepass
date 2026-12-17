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

## Backend validation

Click **Review** to send the event ID and seat IDs to `POST /api/bookings/validate`. Express checks the selection and calculates the total from the event price. Try the same request directly in PowerShell while the development servers are running.

```powershell
$url = 'http://127.0.0.1:4000/api/bookings/validate'
$body = @{ eventId = 'sundown'; seats = @('D1', 'D2') } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri $url -ContentType 'application/json' -Body $body
```

Expect a total of ₹2,400. Try D1 through D5 together to get HTTP 400. Try A2 for Sundown Sessions to get HTTP 409 because that seat is sold. An unknown event returns HTTP 404.

The demo has no database or checkout. Review does not hold seats. A future booking endpoint must recheck availability and reserve seats in one transaction.
