-- The village (server/src/village.ts): each family signs what it says (shares, answers, comments,
-- called-off dates) with its own key, so a group's hub can pass messages on but can't forge or change
-- them. Add-only.

-- Public keys of the families we hear from: learned when we linked, or asked of a family's own server
-- once. url '' is ours, with its private key encrypted with the family key.
CREATE TABLE village_keys (
  url TEXT PRIMARY KEY,
  public_key TEXT NOT NULL,  -- raw Ed25519, base64url
  private_key TEXT,          -- ours only
  created_at TEXT NOT NULL
);

-- What another family sent, signed, as it arrived: the hub passes it on unchanged to a family that
-- joins later. NULL for our own (signed fresh when sent) and rows from before signatures.
ALTER TABLE village_events ADD COLUMN signed TEXT;
ALTER TABLE village_rsvps ADD COLUMN signed TEXT;
ALTER TABLE village_comments ADD COLUMN signed TEXT;
ALTER TABLE village_cancelled ADD COLUMN signed TEXT;

-- What a signed message can't undo when replayed: an event or comment its family took back, and the
-- time of the latest called-off (or brought-back) change to each date.
CREATE TABLE village_seen (
  key TEXT PRIMARY KEY,
  at TEXT NOT NULL
);
