CREATE TABLE IF NOT EXISTS events (
  id text PRIMARY KEY,
  name text NOT NULL,
  venue text NOT NULL,
  starts_at timestamptz NOT NULL,
  price_in_rupees integer NOT NULL CHECK (price_in_rupees > 0)
);

CREATE TABLE IF NOT EXISTS bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id text NOT NULL REFERENCES events(id),
  price_in_rupees integer NOT NULL CHECK (price_in_rupees > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, id)
);

CREATE TABLE IF NOT EXISTS booked_seats (
  event_id text NOT NULL REFERENCES events(id),
  seat_id text NOT NULL CHECK (seat_id ~ '^[A-F]([1-9]|10)$'),
  -- The demo's pre-sold seats have no customer booking.
  booking_id uuid,
  PRIMARY KEY (event_id, seat_id),
  FOREIGN KEY (event_id, booking_id) REFERENCES bookings(event_id, id)
);

INSERT INTO events (id, name, venue, starts_at, price_in_rupees) VALUES
  ('sundown', 'Sundown Sessions', 'Phoenix Marketcity', '2027-01-16 18:00:00+05:30', 1200),
  ('orbit', 'After Hours', 'The Humming Tree', '2027-01-23 20:00:00+05:30', 950),
  ('coast', 'Coastal Echoes', 'Bangalore Palace', '2027-02-07 17:30:00+05:30', 1500)
ON CONFLICT (id) DO NOTHING;

INSERT INTO booked_seats (event_id, seat_id)
SELECT id, unnest(seats) FROM (VALUES
  ('sundown', ARRAY['A2','A3','A7','A8','B4','B5','C1','C2','C6','C7','D8','E3','E4','F9','F10']),
  ('orbit', ARRAY['A1','A2','A3','B2','B3','B4','B6','B8','C3','C4','D6','D7','E10']),
  ('coast', ARRAY['A5','A6','B1','B7','C3','D4','D5','D7','F2','F3'])
) AS initial_sales(id, seats)
ON CONFLICT (event_id, seat_id) DO NOTHING;
