import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { app } from "./app.ts";
import { rows, seatsPerRow, type Show } from "../../../packages/types/event.ts";

async function startApi(t: TestContext) {
  const server = app.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return "http://127.0.0.1:" + address.port + "/api";
}

test("GET /api/events provides unique shows with valid seat maps and prices", async (t) => {
  const api = await startApi(t);
  const response = await fetch(api + "/events");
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

test("POST /api/bookings/validate checks the request independently of the browser", async (t) => {
  const api = await startApi(t);
  const validate = (body: unknown) =>
    fetch(api + "/bookings/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  await t.test("accepts four seats and ignores client prices", async () => {
    const seats = ["D1", "D2", "D3", "D4"];
    const response = await validate({
      eventId: "sundown", seats, priceInRupees: 1, totalInRupees: 4,
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      eventId: "sundown", seats, priceInRupees: 1200, totalInRupees: 4800,
    });
  });

  await t.test("checks prices and availability for the requested event", async () => {
    const response = await validate({ eventId: "coast", seats: ["A2"] });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).totalInRupees, 1500);
    const sold = await validate({ eventId: "sundown", seats: ["D1", "A2"] });
    assert.equal(sold.status, 409);
    assert.match((await sold.json()).message, /A2/);
  });

  const cases: [string, unknown, number][] = [
    ["five seats", { eventId: "sundown", seats: ["D1", "D2", "D3", "D4", "D5"] }, 400],
    ["no seats", { eventId: "sundown", seats: [] }, 400],
    ["duplicate seats", { eventId: "sundown", seats: ["D1", "D1"] }, 400],
    ["invalid row", { eventId: "sundown", seats: ["G1"] }, 400],
    ["invalid number", { eventId: "sundown", seats: ["A11"] }, 400],
    ["non-string seat", { eventId: "sundown", seats: [["D1"]] }, 400],
    ["non-array seats", { eventId: "sundown", seats: "D1" }, 400],
    ["missing event", { seats: ["D1"] }, 400],
    ["blank event", { eventId: " ", seats: ["D1"] }, 400],
    ["oversized request", { eventId: "sundown", seats: ["A".repeat(9000)] }, 413],
    ["unknown event", { eventId: "unknown", seats: ["D1"] }, 404],
    ["missing body", undefined, 400],
  ];
  for (const [name, body, status] of cases) {
    await t.test("rejects " + name, async () => {
      const response = await validate(body);
      assert.equal(response.status, status);
      assert.ok((await response.json()).message);
    });
  }

  await t.test("returns JSON for malformed requests", async () => {
    const response = await fetch(api + "/bookings/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{",
    });
    assert.equal(response.status, 400);
    assert.ok((await response.json()).message);
  });
});
