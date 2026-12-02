/** Match the snapshot's Feb 29 convention, using the household's date. */
export function birthdayToday(birthday: string | null, today: string): boolean {
  if (!birthday) return false
  const year = Number(today.slice(0, 4))
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
  const md = birthday.slice(-5)
  return today.slice(5) === (md === '02-29' && !leap ? '02-28' : md)
}

export const welcomeMemberId = (owner: string | null, openedDay: string | null): string | null => owner ?? openedDay
