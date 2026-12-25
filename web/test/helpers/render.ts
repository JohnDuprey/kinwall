import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'
import { JSDOM } from 'jsdom'

// Run real component hooks and portals; replace only app services and decorative controls.
export function loadComponent(path: string, mocks: Record<string, unknown>) {
  const require = createRequire(import.meta.url)
  const compiled = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2023 },
  }).outputText
  const exports: Record<string, any> = {}
  new Function('require', 'exports', compiled)((id: string) => mocks[id] ?? require(id), exports)
  return exports
}

export function installDOM() {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' })
  for (const key of ['window', 'document', 'HTMLElement', 'Node', 'MutationObserver', 'Event', 'InputEvent', 'getComputedStyle']) {
    Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true })
  }
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  return dom
}
