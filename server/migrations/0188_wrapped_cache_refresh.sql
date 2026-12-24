-- Kinwall Wrapped now dates events by the household's day (not UTC's) and leaves out events still
-- ahead. wrapped_cache keeps a past year for good, so empty it once: every year is worked out again
-- on its next read. Only the cache; nothing else.
DELETE FROM wrapped_cache;
