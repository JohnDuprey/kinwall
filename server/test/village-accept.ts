// Test helper: every family given accepts the trip invitations waiting for it (village-trips.ts).
type Fam = { send: (method: string, path: string, body?: unknown) => Promise<{ status: number; body: any }> };
export async function acceptInvites(...families: Fam[]): Promise<void> {
  for (const f of families) {
    const list = (await f.send('GET', '/api/village/trip-invites')).body;
    for (const inv of Array.isArray(list) ? list : []) await f.send('POST', `/api/village/trip-invites/${inv.id}/accept`);
  }
}
