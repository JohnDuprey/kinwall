import { offlineAssetManifest } from './scripts/offline-assets.mjs'
import legacy from '@vitejs/plugin-legacy'
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'

// plugin-legacy guards the modern build with `import 'data:text/javascript,...'` modules, which our
// CSP (script-src 'self') blocks - and a blocked guard is a blank page in every browser. Serve the
// same code from a same-origin file instead; the ?query keeps each import a distinct module
// (Safari <= 15 only throws for the first import of a given module). Then fail the build if an
// inline script's hash is missing from either CSP, so a plugin upgrade can't silently blank the app.
// Build only: the dev server injects its own inline scripts (React Refresh) and sends no CSP.
const DATA_GUARD = /import'data:text\/javascript,[^']*'/g
function selfHostedLegacyGuard(): Plugin {
  return {
    name: 'kinwall-legacy-guard',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      this.emitFile({ type: 'asset', fileName: 'assets/legacy-guard.js', source: 'if(!import.meta.resolve)throw Error("import.meta.resolve not supported")' })
      for (const f of Object.values(bundle)) if (f.type === 'chunk') f.code = f.code.replace(DATA_GUARD, `import'./legacy-guard.js?${f.name}'`)
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        html = html.replace(DATA_GUARD, "import'./assets/legacy-guard.js?detect'")
        // The Docker web stage has no server/ folder; CI and local builds still check both.
        const csps = ['public/_headers', '../server/src/app.ts'].map(f => new URL(f, import.meta.url)).filter(existsSync).map(u => readFileSync(u, 'utf8'))
        // Any case, any attributes, any content (even a '<'): every inline script must be hashed.
        const hashes = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\b[^>]*>/gi)].filter(([, code]) => code).map(([, code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`)
        if (!csps.every(c => hashes.every(h => c.includes(h)))) throw new Error(`script-src in web/public/_headers and server/src/app.ts must allow the inline scripts: 'self' ${hashes.join(' ')}`)
        return html
      },
    },
  }
}

// The legacy bundle is generated before the modern HTML. Remember its files so old Safari
// gets its own complete offline list, rather than the modern bundle's screen files.
function offlineScreens(): Plugin {
  const legacyAssets = new Set<string>()
  return {
    name: 'kinwall-offline-screens',
    generateBundle(_, bundle) {
      for (const file of offlineAssetManifest(bundle).legacy) legacyAssets.add(file)
    },
    transformIndexHtml: {
      order: 'post',
      handler(_, ctx) {
        if (!ctx.bundle) return []
        const manifest = offlineAssetManifest(ctx.bundle)
        manifest.modern = [...new Set([...manifest.modern, 'assets/legacy-guard.js?detect', 'assets/legacy-guard.js?index'])].sort()
        manifest.legacy = [...new Set([...manifest.legacy, ...legacyAssets])].sort()
        return [{ tag: 'meta', attrs: { name: 'kinwall-offline-assets', content: JSON.stringify(manifest) }, injectTo: 'head' }]
      },
    },
  }
}

export default defineConfig({
  base: './', // app may be served under a sub-path (e.g. Home Assistant ingress)
  plugins: [
    react(),
    // Browsers without the modern build's baseline (Safari/iOS < 16.4, e.g. an old iPad mini on a
    // wall) get a transpiled SystemJS build plus core-js polyfills. Modern browsers are unaffected.
    // Its inline loader scripts need the cspHashes in public/_headers and server/src/app.ts.
    legacy({ targets: ['defaults', 'iOS >= 12', 'Safari >= 12'], additionalLegacyPolyfills: ['core-js/proposals/global-this'] }),
    selfHostedLegacyGuard(),
    offlineScreens(),
    // The demo build is a throwaway copy of the app: keep it out of search results.
    { name: 'demo-noindex', transformIndexHtml: (html) => (process.env.VITE_MOCK ? html.replace('<head>', '<head>\n    <meta name="robots" content="noindex" />') : html) },
  ],
  // One stylesheet serves both builds: let the CSS minifier add fallbacks old Safari needs
  // (inset -> top/right/bottom/left, -webkit- prefixes, ...). Modern browsers ignore the extras.
  // Never inline a font as a data: URL: the CSP's font-src is 'self' only.
  build: { assetsInlineLimit: (file) => (file.endsWith('.woff2') ? false : undefined), cssTarget: ['safari12', 'chrome111', 'firefox114', 'edge111'] },
  server: {
    host: true,
    fs: { allow: ['.', '../server/src/stay-link-address.ts', '../server/src/app-page-link.ts', '../server/src/village-invite-link.ts', '../server/src/nudges.ts', '../server/src/chore-goal.ts', '../server/src/routine-websites.ts'] }, // web/src/nudges.ts re-exports it
    proxy: {
      '/api': 'http://localhost:8080',
      '/docs': 'http://localhost:8080',
      '/openapi.json': 'http://localhost:8080',
    },
  },
})
