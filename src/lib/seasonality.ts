/**
 * Seasonality for the Sales Forecast, built from the store's 2025 daily sales
 * (Mochachos only: no deliveries or platters).
 *
 * Every index below is a multiplier against the 2025 average trading day
 * (R21,698), with the weekday effect already taken out. The forecast uses the
 * RATIO between the target date and the dates in its training window, so only
 * the shape matters, not the absolute level.
 *
 * Edit the numbers here to tune the forecast. One year of data cannot separate
 * seasonality from growth, so treat the non-December months as a gentle guide.
 */

/** Month index vs the 2025 average day (Jan..Dec). December and early January are handled by bins below. */
const MONTH_INDEX: Record<number, number> = {
  1: 0.80,  // Jan (days 8+; the first days of the month are bins below)
  2: 0.80,
  3: 0.88,
  4: 0.96,
  5: 0.97,
  6: 0.99,
  7: 1.10,
  8: 1.08,
  9: 0.88,
  10: 1.00,
  11: 1.06,
  12: 1.34, // only a fallback; December uses DEC_BINS
}

/**
 * December 2025 by day of month, vs the 2025 average day.
 * flat = true: the festive days trade at about the same level whatever the weekday
 * (19-24 Dec 2025 ran R34k-R50k on every weekday), so the normal weekday shape is ignored
 * and the index is against the average day, not the same weekday.
 */
const DEC_BINS: { from: number; to: number; index: number; flat?: boolean }[] = [
  { from: 1,  to: 9,  index: 1.09 },
  { from: 10, to: 16, index: 1.34 },  // mid-month payday and school-holiday build-up (weekday effect removed)
  { from: 17, to: 18, index: 1.15 },
  { from: 19, to: 24, index: 1.96, flat: true },  // the festive surge
  { from: 25, to: 25, index: 0 },                 // closed
  { from: 26, to: 31, index: 1.70, flat: true },
]

/** First days of January: people back from holidays, then a quiet month. */
const JAN_BINS: { from: number; to: number; index: number }[] = [
  { from: 1, to: 2, index: 1.45 },
  { from: 3, to: 7, index: 1.00 },
]

/** Dates the store is closed, as MM-DD. Add more here (e.g. '01-01'). */
export const CLOSED_DATES = new Set<string>(['12-25'])

/** 2025 monthly totals (Mochachos sales only) for the "same month last year" comparison. */
export const LAST_YEAR_MONTH_TOTAL: Record<number, number> = {
  1: 579290, 2: 488475, 3: 592827, 4: 623033, 5: 649819, 6: 644899,
  7: 739682, 8: 726087, 9: 574752, 10: 675443, 11: 687282, 12: 916644,
}

/** True for festive days that trade flat across weekdays. */
export function isFlatDate(dateStr: string): boolean {
  if (dateStr.substring(5, 7) !== '12') return false
  const day = parseInt(dateStr.substring(8, 10), 10)
  return !!DEC_BINS.find(b => day >= b.from && day <= b.to)?.flat
}

/** Normal weekday shape from 2025, indexed by JS getDay() (Sun..Sat); averages 1.0. */
export const WEEKDAY_INDEX = [1.064, 0.742, 0.749, 0.767, 0.89, 1.481, 1.309]

/** How much of the normal weekday shape survives on festive days (backtest on Dec 2025: 0.2-0.35 was best). */
export const FESTIVE_WEEKDAY_WEIGHT = 0.3

export function isClosedDate(dateStr: string): boolean {
  return CLOSED_DATES.has(dateStr.substring(5, 10))
}

/** Seasonal index for a YYYY-MM-DD date. Closed days return 0. */
export function seasonIndex(dateStr: string): number {
  if (isClosedDate(dateStr)) return 0
  const month = parseInt(dateStr.substring(5, 7), 10)
  const day   = parseInt(dateStr.substring(8, 10), 10)
  if (month === 12) {
    const bin = DEC_BINS.find(b => day >= b.from && day <= b.to)
    if (bin) return bin.index
  }
  if (month === 1) {
    const bin = JAN_BINS.find(b => day >= b.from && day <= b.to)
    if (bin) return bin.index
  }
  return MONTH_INDEX[month] ?? 1
}
