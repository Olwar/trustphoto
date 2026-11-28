-- A request for a verified photo: made on the website, answered in the app.
-- It has no owner and no account: its unguessable ID is the only key.
CREATE TABLE photo_requests (
  id text PRIMARY KEY CHECK (id ~ '^[0-9A-Za-z]{16}$'),
  note text,
  created_at timestamptz NOT NULL,
  closes_at timestamptz NOT NULL
);
CREATE INDEX photo_requests_closes_at ON photo_requests (closes_at);

-- The app names the request when it gets the nonce. The nonce is part of the
-- binding hash, so the device check covers the request too.
ALTER TABLE capture_nonces ADD COLUMN request_id text REFERENCES photo_requests(id) ON DELETE SET NULL;

-- Set for a verified photo that was put on a request. A deleted photo keeps
-- it, so the request page can say that a photo was removed.
ALTER TABLE photos ADD COLUMN request_id text REFERENCES photo_requests(id) ON DELETE SET NULL;
CREATE INDEX photos_request ON photos (request_id, received_at) WHERE request_id IS NOT NULL;
