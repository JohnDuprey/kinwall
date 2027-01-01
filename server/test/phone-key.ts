// RFC 8291 section 5 receiver, for delivery tests only.
export const announcement = {
  v: 1 as const, k: 'AAAAAAAAAAA', auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
};

// The same section's receiver private key, to read what the server sealed.
export async function openSealed(c: string): Promise<Record<string, any>> {
  const { createDecipheriv, createECDH, hkdfSync } = await import('node:crypto');
  const record = Buffer.from(c, 'base64url'), salt = record.subarray(0, 16), sender = record.subarray(21, 86);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(Buffer.from('q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94', 'base64url'));
  const ikm = Buffer.from(hkdfSync('sha256', ecdh.computeSecret(sender), Buffer.from(announcement.auth, 'base64url'),
    Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), sender]), 32));
  const derive = (label: string, n: number) => Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from(`Content-Encoding: ${label}\0`), n));
  const cipher = createDecipheriv('aes-128-gcm', derive('aes128gcm', 16), derive('nonce', 12));
  cipher.setAuthTag(record.subarray(-16));
  const plain = Buffer.concat([cipher.update(record.subarray(86, -16)), cipher.final()]);
  return JSON.parse(plain.subarray(0, -1).toString()); // without the record delimiter
}
