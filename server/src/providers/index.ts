import type { Provider } from './types.ts';
import { provider as icsProvider } from './ics.ts';
import { provider as googleProvider } from './google.ts';
import { provider as microsoftProvider } from './microsoft.ts';
import { provider as caldavProvider } from './caldav.ts';

export type ProviderKind = 'ics' | 'google' | 'microsoft' | 'caldav' | 'village';

const providers: Record<ProviderKind, Provider> = {
  ics: icsProvider,
  google: googleProvider,
  microsoft: microsoftProvider,
  caldav: caldavProvider,
  // A village group's calendar (village.ts): filled by the other families' servers, never synced, and
  // read-only, so changing its events is refused like any read-only provider's.
  village: { listEvents: async () => [] },
};

export function getProvider(kind: ProviderKind): Provider {
  return providers[kind];
}

export { icsProvider, googleProvider, microsoftProvider, caldavProvider };
