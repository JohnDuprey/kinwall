import { createVersionedRead } from './versioned-read.ts';

// Chore/calendar/school/member/category sources and away changes are transactional, including
// imports and cascades. Recipe, meal, list and upkeep edits do not rebuild chore inputs.
export const CHORE_READ_VERSION_SQL = "SELECT r.version || ':' || a.version || ':' || e.version AS version FROM routine_read_source r JOIN away_source a ON a.id = 1 JOIN read_sources e ON e.id = 'events' WHERE r.id = 1";
export const cachedChoreRead = createVersionedRead(CHORE_READ_VERSION_SQL);
