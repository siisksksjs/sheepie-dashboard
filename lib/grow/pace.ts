const LOW_BALANCE_DAYS = 5
const BUDGET_SHARE = 0.95
/** Running out after this hour is normal; before it, the evening peak is missed. */
const EARLY_BEFORE_HOUR = 18

/** Both are null when the last seven days were not read. */
export function balanceRunway(
  balance: number,
  lastSevenDays: number[]
): { averagePerDay: number | null; daysLeft: number | null } {
  if (lastSevenDays.length === 0) return { averagePerDay: null, daysLeft: null }
  const spent = lastSevenDays.reduce((sum, day) => sum + day, 0)
  const averagePerDay = Math.round(spent / lastSevenDays.length)
  return { averagePerDay, daysLeft: averagePerDay > 0 ? balance / averagePerDay : null }
}

export function balanceIsLow(daysLeft: number | null): boolean {
  return daysLeft !== null && daysLeft < LOW_BALANCE_DAYS
}

/** `hour` is the Jakarta hour. A budget of 0 means unlimited in Shopee. */
export function budgetUsedEarly(
  campaign: { status: string; dailyBudget: number; spendToday: number },
  hour: number
): boolean {
  return (
    campaign.status === "ongoing" &&
    campaign.dailyBudget > 0 &&
    campaign.spendToday >= campaign.dailyBudget * BUDGET_SHARE &&
    hour < EARLY_BEFORE_HOUR
  )
}
