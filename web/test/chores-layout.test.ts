import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const chores = readFileSync(new URL('../src/Chores.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
const board = readFileSync(new URL('../src/Board.tsx', import.meta.url), 'utf8')

test('chores has a distinct title and secondary actions in a sheet', () => {
  assert.match(chores, /<h2 className="period-label">\{t\('Chores'\)\}<\/h2>/)
  assert.match(chores, /<Sheet title=\{t\('Chore actions'\)\}/)
  assert.match(chores, /parentDevice && fab && <AddButton fab /)
  assert.doesNotMatch(chores, /chores-library-btn/)
})

test('category filters belong to the leaderboard controls, not a separate field row', () => {
  assert.match(chores, /className="chores-toolbar"/)
  assert.match(chores, /label=\{t\('Filters'\)\}/)
  assert.doesNotMatch(chores, /className="field chore-category-filter"/)
  assert.match(css, /\.chores-scroll > \.date-strip \.date-chip\s*\{[^}]*max-width: none/)
  assert.match(css, /\.chores-scroll \.leaderboard-pill\s*\{[^}]*flex: 1 0 0/)
})

test('short cast screens show period standings in chore headers and keep the full leaderboard one tap away', () => {
  assert.match(chores, /'--chore-tracks'/)
  assert.match(css, /@media \(max-height: 640px\) and \(orientation: landscape\)\s*\{\s*:root\[data-cast\] \.chore-columns\s*\{[^}]*grid-template-columns: repeat\(auto-fit,/)
  assert.match(chores, /const standing = standings\.get\(col\.id\)/)
  assert.match(chores, /showRankings && <Sheet title=\{t\('Leaderboard'\)\}/)
  assert.match(css, /:root\[data-cast\] \.chores-scroll \.leaderboard-pills\s*\{ display: none; \}/)
})

test('grown-up approvals use a shared sheet and a ranked Board chip', () => {
  assert.match(chores, /parentDevice && <ApprovalSheet/)
  assert.doesNotMatch(css, /\.chores-scroll > \.approve-card\s*\{[^}]*order: 2/)
  assert.match(board, /key: 'approvals', tier: 1, for: meMemberId/)
  assert.match(board, /parentDevice && <ApprovalSheet/)
})

test('the approval sheet says no in one tap, keeps notes one step away and stays off kid and wall devices', () => {
  const approvals = readFileSync(new URL('../src/Approvals.tsx', import.meta.url), 'utf8')
  assert.match(approvals, /onClick=\{\(\) => reject\(p\)\}/)
  assert.match(approvals, /onClick=\{\(\) => declineReward\(r\)\}/)
  assert.match(approvals, /t\('Not yet, with a note…'\)/)
  assert.match(approvals, /if \(!parentDevice\) return/) // no approval reads off a grown-up's device
  assert.match(board, /parentDevice && approvals\.count > 0/)
})
