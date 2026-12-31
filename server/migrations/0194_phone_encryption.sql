ALTER TABLE push_subscriptions ADD COLUMN phone_key TEXT;
ALTER TABLE live_activity_tokens ADD COLUMN phone_key TEXT;
ALTER TABLE live_activity_tokens ADD COLUMN phone_hash TEXT;
CREATE INDEX live_phone_hash ON live_activity_tokens(phone_hash);
