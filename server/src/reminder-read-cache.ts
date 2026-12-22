import { createVersionedRead } from './versioned-read.ts';

const VERSION_SQL = "SELECT e.version || ':' || r.version AS version FROM read_sources e JOIN read_sources r ON r.id = 'reminders' WHERE e.id = 'events'";
export const cachedReminderInputs = createVersionedRead(VERSION_SQL, 4);
export const cachedActivityInputs = createVersionedRead(VERSION_SQL, 4);
