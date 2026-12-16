-- An app's live refresh token, by grant. Used ones stay until they expire (90 days, to catch a
-- reused one), one more each hour an app refreshes, and "is this sign-in still live?" (push device
-- lists on every reminder pass, media tokens) read every one of them through idx_oauth_refresh_grant.
-- Only unused tokens are in this index, so the check reads one row. Nothing else changes.
CREATE INDEX IF NOT EXISTS idx_oauth_refresh_live ON oauth_refresh_tokens(grant_id, expires_at) WHERE used_at IS NULL;
