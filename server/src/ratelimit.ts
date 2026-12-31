// Workers-compatible. Fixed-window attempt counter in the rate_limits table (migrations 0016, 0213).
// Each row keeps when its own window ends; expired rows are pruned, so the table holds only live ones.
import type { KinwallDb } from './db.ts';
import type { Env } from './env.ts';

/**
 * The caller's address, for per-address limits. The host decides how to find it (`Env.CLIENT_IP`);
 * a header is only as honest as whoever set it, so nothing here reads X-Forwarded-For on its own.
 * Without a host resolver (Cloudflare Workers / the hosted Durable Object) it is `cf-connecting-ip`,
 * which Cloudflare always sets and overwrites. Null when unknown; callers share one bucket then.
 */
export function clientIp(c: { req: { raw: Request }; env: Pick<Env, 'CLIENT_IP'> }): string | null {
  const resolve = c.env?.CLIENT_IP;
  return resolve ? resolve(c.req.raw) : c.req.raw.headers.get('cf-connecting-ip');
}

/**
 * Node's resolver. `remote` is the socket's peer. Ignores every header unless `trustProxy` (one
 * reverse proxy that appends the peer it saw to X-Forwarded-For): then the right-most entry, the one
 * our proxy added; anything to its left is whatever the client sent. HA ingress requests come from
 * the Supervisor, whose headers describe the HA proxy chain, so they count as one address.
 */
export function nodeClientIp(remote: string | undefined, xff: string | null, trustProxy: boolean, ingress: boolean): string | null {
  if (ingress) return 'ingress';
  if (trustProxy) {
    const last = xff?.split(',').pop()?.trim();
    if (last) return last;
  }
  return remote?.replace(/^::ffff:/, '') || null;
}

/** Counts one attempt against `key`; false once more than `max` land within `windowMs`. */
export async function checkRate(db: KinwallDb, key: string, max: number, windowMs: number): Promise<boolean> {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const windowCutoff = new Date(now - windowMs).toISOString();
  const expiresAt = new Date(now + windowMs).toISOString();
  await db.prepare('DELETE FROM rate_limits WHERE expires_at < ?').bind(nowIso).run();
  // SET expressions all read the pre-update row, so every CASE sees the old window_start.
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, count, window_start, expires_at) VALUES (?, 1, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN window_start < ? THEN 1 ELSE count + 1 END,
         expires_at = CASE WHEN window_start < ? THEN excluded.expires_at ELSE expires_at END,
         window_start = CASE WHEN window_start < ? THEN excluded.window_start ELSE window_start END
       RETURNING count`,
    )
    .bind(key, nowIso, expiresAt, windowCutoff, windowCutoff, windowCutoff)
    .first<{ count: number }>();
  return (row?.count ?? 1) <= max;
}

/** How many attempts `key` has in its current window, without counting one: to check several limits
 * before doing any of the things they guard. */
export async function rateUsed(db: KinwallDb, key: string, windowMs: number): Promise<number> {
  const row = await db.prepare('SELECT count FROM rate_limits WHERE key = ? AND window_start >= ?').bind(key, new Date(Date.now() - windowMs).toISOString()).first<{ count: number }>();
  return row?.count ?? 0;
}

/** Clears a key's window, e.g. when the thing being guessed is replaced. */
export async function resetRate(db: KinwallDb, key: string): Promise<void> {
  await db.prepare('DELETE FROM rate_limits WHERE key = ?').bind(key).run();
}
