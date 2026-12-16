import type { KinwallDb, KinwallStatement } from '../src/db.ts';
import type { openDb } from '../src/d1-sqlite.ts';

/** Counts executed statements/returned rows; plan tests separately establish indexed seeks. */
export function traceReads(raw: ReturnType<typeof openDb>) {
  const reads: { sql: string; rows: number }[] = [];
  type Wrapped = KinwallStatement & { inner: ReturnType<typeof raw.prepare>; sql: string };
  const wrap = (sql: string, inner: ReturnType<typeof raw.prepare>): Wrapped => ({
    inner, sql, bind: (...values) => wrap(sql, inner.bind(...values)),
    all: <T>() => { const result = inner.all<T>(); reads.push({ sql, rows: result.results.length }); return result; },
    first: <T>() => { const result = inner.first<T>(); reads.push({ sql, rows: result ? 1 : 0 }); return result; },
    run: () => inner.run(),
  });
  const db = { prepare: (sql: string) => wrap(sql, raw.prepare(sql)), batch: (statements: Wrapped[]) => {
    const results = raw.batch(statements.map(s => s.inner));
    results.forEach((result, i) => reads.push({ sql: statements[i].sql, rows: result.results.length }));
    return results;
  } } as unknown as KinwallDb;
  return { db, reads };
}
