// Compact UTF-8 keeps names with accents and emoji within the older join API's 500-character
// limit for ordinary addresses. Only the fragment carries the name and the one-time code.
export const MAX_NAME = 80;
const HIDDEN_CHARS = /[\p{Cc}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/u;
export const okName = (name: string) => name.length > 0 && name.length <= MAX_NAME && !HIDDEN_CHARS.test(name);

export function encodeVillageInviteName(name: string): string {
  return btoa(String.fromCharCode(...new TextEncoder().encode(name))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeVillageInviteName(value: string | null): string | null {
  if (!value || !/^[A-Za-z0-9_-]{1,320}$/.test(value)) return null;
  try {
    const bytes = Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), ch => ch.charCodeAt(0));
    const name = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    return okName(name) && name.trim() === name ? name : null;
  } catch { return null; }
}
