import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { app } from "./app.ts";
import { rows, seatsPerRow, type Show } from "../../../packages/types/event.ts";

test("GET /api/events provides unique shows with valid seat maps and prices", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const response = await fetch(
    "http://127.0.0.1:" + address.port + "/api/events",
  );
  assert.equal(response.status, 200);
  const events = (await response.json()) as Show[];
  assert.ok(events.length > 0);
  assert.equal(new Set(events.map((show) => show.id)).size, events.length);
  const seats = rows.flatMap((row) =>
    Array.from({ length: seatsPerRow }, (_, i) => row + (i + 1)),
  );
  for (const show of events) {
    assert.ok(show.priceInRupees > 0);
    assert.ok(show.unavailable.every((seat) => seats.includes(seat)));
  }
});
