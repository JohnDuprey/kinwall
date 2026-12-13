-- Optional device-reported platform; older clients leave existing reports unchanged.
ALTER TABLE routine_devices ADD COLUMN platform TEXT CHECK (platform IN ('ios', 'android', 'macos'));
