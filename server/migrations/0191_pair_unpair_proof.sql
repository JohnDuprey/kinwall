-- Only newly paired browsers receive a proof. Legacy and manually created keys stay untouched.
ALTER TABLE api_keys ADD COLUMN unpair_token_hash TEXT;
