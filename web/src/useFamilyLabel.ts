// A family's name as shown: with its web address when another family a parent sees has the same name
// (villageNames.ts). The families come from the village, loaded once and refreshed by the Village page.
import { useEffect, useState } from 'react'
import { api } from './api.ts'
import { familyLabel, sameNames, villageFamilies } from './villageNames.ts'

let sameCache: Promise<Set<string>> | null = null
export const rememberSameNames = (same: Set<string>) => { sameCache = Promise.resolve(same) }

export function useFamilyLabel(): (f: { url: string; name: string }) => string {
  const [same, setSame] = useState<Set<string>>(new Set())
  useEffect(() => {
    let live = true
    ;(sameCache ??= api.getVillage().then(v => sameNames(villageFamilies(v))).catch(() => new Set<string>())).then(s => { if (live) setSame(s) })
    return () => { live = false }
  }, [])
  return f => familyLabel(f, same)
}
