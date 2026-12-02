import type { ItemKind } from './listSections.ts'

/** Only a local transition to done is a task celebration. */
export const taskCompleted = (kind: ItemKind, wasDone: boolean, done: boolean) =>
  kind === 'todo' && !wasDone && done
