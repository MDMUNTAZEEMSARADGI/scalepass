-- Existing sales keep both columns NULL. The existing primary key arbitrates
-- all writes, so a held seat and a sold seat cannot exist side by side.
ALTER TABLE booked_seats
  ADD COLUMN IF NOT EXISTS hold_token uuid,
  ADD COLUMN IF NOT EXISTS hold_until timestamptz
    CHECK ((hold_token IS NULL) = (hold_until IS NULL)
           AND (hold_token IS NULL OR booking_id IS NULL));

CREATE INDEX IF NOT EXISTS booked_seats_hold_token_idx
  ON booked_seats (hold_token) WHERE hold_token IS NOT NULL;
