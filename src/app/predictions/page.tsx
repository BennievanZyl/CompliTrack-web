'use client'
import { useState, useEffect, useCallback } from 'react'
import { supabase } from '@/lib/supabase'
import { useRouter } from 'next/navigation'
import { useStoreContext } from '@/lib/store-context'
import { seasonIndex, isClosedDate, isFlatDate, WEEKDAY_INDEX, FESTIVE_WEEKDAY_WEIGHT, LAST_YEAR_MONTH_TOTAL } from '@/lib/seasonality'

const PRIMARY = '#1a5c38'
const DARK    = '#0a1f12'

const DOW     = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']
const DOW_FULL = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']

/* ── types ───────────────────────────────────────────────────── */
type CashupRow = {
  cash_up_date: string
  cash_up_total: number
  customer_count: number
  average_spend: number
}

type SnapshotRow = {
  snapshot_date: string
  snapshot_time: string
  sales_at_time: number
  customer_count_at_time: number | null
  predicted_final: number | null
}

// 4 zones: 'early' (1–10) | 'mid' (11–19) | 'preend' (20–24) | 'payday' (25–31)
type DomCat = 'early' | 'mid' | 'preend' | 'payday'

type DayPrediction = {
  dow: number
  label: string
  mid: number
  min: number
  max: number
  customers: number
  avgTicket: number
  confidence: number
  samples: number
  domCat: DomCat
  domEffect: number      // % adjustment from DOM zone (pos = boost, neg = drag)
  domSamples: number
  spilloverBoost: number // extra % from payday-weekend spillover
  seasonEffect?: number  // % adjustment for time of year (festive season etc.) vs the training window
  closed?: boolean       // store closed that day (e.g. 25 Dec)
}

type AccuracyPoint = {
  date: string
  label: string
  predicted: number
  actual: number
  errorPct: number
  predictedCustomers: number
  actualCustomers: number
  isPhase2: boolean      // true = Phase 2 snapshot prediction was used
}

/* ── DOM helpers ─────────────────────────────────────────────── */
function getDomCat(dateStr: string): DomCat {
  const day = parseInt(dateStr.split('-')[2], 10)
  if (day <= 10) return 'early'
  if (day <= 19) return 'mid'
  if (day <= 24) return 'preend'
  return 'payday'
}

const DOM_LABEL: Record<DomCat, string> = {
  early:   'Early month (1–10)',
  mid:     'Mid-month (11–19)',
  preend:  'Pre-payday (20–24)',
  payday:  'Payday zone (25–31)',
}

/**
 * Payday weekend spillover.
 * In SA many workers are paid on the 25th or the last working day of the month.
 * When those dates fall on a weekend, the adjacent Friday and/or Monday see
 * dramatically higher traffic. This function returns an *additional* multiplier
 * (e.g. 0.20 = +20%) to layer on top of the DOM zone adjustment for a given date.
 */
function getPaydaySpillover(dateStr: string): number {
  const d        = new Date(dateStr + 'T12:00:00')
  const day      = d.getDate()
  const month    = d.getMonth()
  const year     = d.getFullYear()

  const lastDay        = new Date(year, month + 1, 0).getDate()
  const twentyFifthDow = new Date(year, month, 25).getDay()       // 0=Sun … 6=Sat
  const lastDayDow     = new Date(year, month, lastDay).getDay()

  let boost = 0

  /* ── 25th on Saturday → Fri 24th (+20%) and Mon 27th (+12%) surge ── */
  if (twentyFifthDow === 6) {
    if (day === 24) boost += 0.20
    if (day === 27) boost += 0.12
  }
  /* ── 25th on Sunday → Mon 26th biggest surge (+20%), Fri 24th (+8%) ── */
  if (twentyFifthDow === 0) {
    if (day === 24) boost += 0.08
    if (day === 26) boost += 0.20
  }
  /* ── 25th on Monday → Fri 23rd gets some uplift (+8%) ── */
  if (twentyFifthDow === 1) {
    if (day === 23) boost += 0.08
  }

  /* ── Last day of month on Saturday → Fri (lastDay-1) huge (+25%), Thu (+8%) ── */
  if (lastDayDow === 6) {
    if (day === lastDay - 1) boost += 0.25
    if (day === lastDay - 2) boost += 0.08
  }
  /* ── Last day of month on Sunday → Fri (lastDay-2) big boost (+20%), Thu (+5%) ── */
  if (lastDayDow === 0) {
    if (day === lastDay - 2) boost += 0.20
    if (day === lastDay - 3) boost += 0.05
  }
  /* ── Last day on Monday → Fri before (lastDay-3) gets uplift (+10%) ── */
  if (lastDayDow === 1) {
    if (day === lastDay - 3) boost += 0.10
  }

  /* ── General: last-week Friday always trades above average ── */
  if (day >= 25 && d.getDay() === 5) boost += 0.08

  return boost
}

function wMeanFlat(sameDow: CashupRow[]): number {
  const w  = sameDow.map((_, i) => Math.pow(0.85, i))
  const tw = w.reduce((a, b) => a + b, 0)
  return sameDow.reduce((s, r, i) => s + r.cash_up_total * w[i], 0) / tw
}

/* ── weighted prediction ─────────────────────────────────────── */
function predictDow(
  rows: CashupRow[],
  dow: number,
  targetDateStr: string,
  limitWeeks = 12
): DayPrediction | null {
  const sameDow = rows
    .filter(r => new Date(r.cash_up_date + 'T12:00:00').getDay() === dow)
    .sort((a, b) => b.cash_up_date.localeCompare(a.cash_up_date))
    .slice(0, limitWeeks)

  if (sameDow.length === 0) return null

  /* closed days (e.g. 25 Dec) */
  if (isClosedDate(targetDateStr)) {
    return {
      dow, label: DOW_FULL[dow], mid: 0, min: 0, max: 0, customers: 0, avgTicket: 0,
      confidence: 95, samples: sameDow.length, domCat: getDomCat(targetDateStr),
      domEffect: 0, domSamples: 0, spilloverBoost: 0, seasonEffect: 0, closed: true,
    }
  }

  /* festive days that trade flat across weekdays: level-based, not weekday-based */
  if (isFlatDate(targetDateStr)) {
    const win = rows.filter(r => r.cash_up_date < targetDateStr).sort((x, y) => y.cash_up_date.localeCompare(x.cash_up_date)).slice(0, 84)
    if (win.length >= 14) {
      const lvl  = win.reduce((s, r) => s + r.cash_up_total, 0) / win.length
      const sIdx = win.reduce((s, r) => { const x = seasonIndex(r.cash_up_date); return s + (x > 0 ? x : 1) }, 0) / win.length
      const shape = 1 + FESTIVE_WEEKDAY_WEIGHT * (WEEKDAY_INDEX[dow] - 1)   // a little of the normal Fri/Sat lift and Sun/Mon dip
      const mid  = Math.round(lvl * (seasonIndex(targetDateStr) / sIdx) * shape / 10) * 10
      const cust = win.reduce((s, r) => s + r.customer_count, 0) / win.length
      return {
        dow, label: DOW_FULL[dow], mid,
        min: Math.round(mid * 0.82 / 10) * 10, max: Math.round(mid * 1.18 / 10) * 10,
        customers: Math.round(cust * mid / lvl), avgTicket: cust > 0 ? Math.round(lvl / cust) : 0,
        confidence: 55, samples: win.length, domCat: getDomCat(targetDateStr),
        domEffect: 0, domSamples: 0, spilloverBoost: 0,
        seasonEffect: Math.round((mid / Math.max(1, wMeanFlat(sameDow)) - 1) * 100),
      }
    }
  }

  /* base weighted mean */
  const weights = sameDow.map((_, i) => Math.pow(0.85, i))
  const tw  = weights.reduce((a, b) => a + b, 0)
  const wMean = sameDow.reduce((s, r, i) => s + r.cash_up_total * weights[i], 0) / tw
  const wVar  = sameDow.reduce((s, r, i) => s + weights[i] * Math.pow(r.cash_up_total - wMean, 2), 0) / tw
  const wStd  = Math.sqrt(wVar)
  const wCust = sameDow.reduce((s, r, i) => s + r.customer_count * weights[i], 0) / tw

  /* DOM zone adjustment (4-zone, tighter blend for payday zone) */
  const targetCat = getDomCat(targetDateStr)
  const sameCat   = sameDow.filter(r => getDomCat(r.cash_up_date) === targetCat)

  let domEffect = 0
  if (sameCat.length >= 1 && sameDow.length >= 3) {
    const avgAll = sameDow.reduce((s, r) => s + r.cash_up_total, 0) / sameDow.length
    const avgCat = sameCat.reduce((s, r) => s + r.cash_up_total, 0) / sameCat.length
    const rawMult = avgCat / avgAll
    // Payday zone: blend faster (fewer samples per zone is expected)
    // preend/payday zones use /4; early/mid use /8
    const blendDenom   = (targetCat === 'payday' || targetCat === 'preend') ? 4 : 8
    const blendWeight  = Math.min(1, sameCat.length / blendDenom)
    const effMult      = 1 + blendWeight * (rawMult - 1)
    domEffect = Math.round((effMult - 1) * 100)
  }

  /* Payday weekend spillover */
  const spilloverBoost   = getPaydaySpillover(targetDateStr)
  const spilloverEffect  = Math.round(spilloverBoost * 100)

  /* Time-of-year adjustment: target date's seasonal index vs the weighted index of the
     dates the average was built from (so a December day is lifted when it is trained on Sep-Nov) */
  const winIdx = sameDow.reduce((s, r, i) => {
    const si = seasonIndex(r.cash_up_date)
    return s + (si > 0 ? si : 1) * weights[i]
  }, 0) / tw
  const seasonMult   = Math.min(2.2, Math.max(0.6, seasonIndex(targetDateStr) / winIdx))
  const seasonEffect = Math.round((seasonMult - 1) * 100)

  const totalMult = (1 + domEffect / 100) * (1 + spilloverBoost) * seasonMult
  const round10   = (n: number) => Math.round(n / 10) * 10

  return {
    dow,
    label:         DOW_FULL[dow],
    mid:           round10(wMean * totalMult),
    min:           round10(Math.max(0, (wMean - wStd) * totalMult)),
    max:           round10((wMean + wStd) * totalMult),
    customers:     Math.round(wCust),
    avgTicket:     wCust > 0 ? Math.round((wMean * totalMult) / wCust) : 0,
    confidence:    Math.min(95, 30 + sameDow.length * 6),
    samples:       sameDow.length,
    domCat:        targetCat,
    domEffect,
    domSamples:    sameCat.length,
    spilloverBoost: spilloverEffect,
    seasonEffect,
  }
}

/* ── recent momentum: how the last 2 weeks compare with what the model expected ── */
function momentumFactor(rows: CashupRow[]): number {
  const sorted = [...rows].sort((a, b) => b.cash_up_date.localeCompare(a.cash_up_date)).slice(0, 14)
  let actual = 0, predicted = 0, n = 0
  for (const t of sorted) {
    const training = rows.filter(r => r.cash_up_date < t.cash_up_date)
    const pred = predictDow(training, new Date(t.cash_up_date + 'T12:00:00').getDay(), t.cash_up_date)
    if (!pred || pred.samples < 3 || pred.mid <= 0) continue
    actual += t.cash_up_total; predicted += pred.mid; n++
  }
  if (n < 7 || predicted <= 0) return 1
  const ratio = actual / predicted
  // Damped: carry half the gap, never more than +/-15%
  return Math.min(1.15, Math.max(0.85, 1 + 0.5 * (ratio - 1)))
}

function scalePred(p: DayPrediction | null, f: number): DayPrediction | null {
  if (!p || p.closed || f === 1) return p
  const r10 = (n: number) => Math.round(n / 10) * 10
  return { ...p, mid: r10(p.mid * f), min: r10(p.min * f), max: r10(p.max * f), avgTicket: Math.round(p.avgTicket * f) }
}

type MonthProjection = {
  monthLabel: string
  mtd: number
  daysTraded: number
  remaining: number
  daysLeft: number
  total: number
  lastYear: number | null
  momentum: number
}

function buildMonthProjection(rows: CashupRow[], todayStr: string, f: number): MonthProjection {
  const ym    = todayStr.substring(0, 7)
  const year  = parseInt(todayStr.substring(0, 4), 10)
  const month = parseInt(todayStr.substring(5, 7), 10)
  const last  = new Date(year, month, 0).getDate()
  const monthRows = rows.filter(r => r.cash_up_date.startsWith(ym))
  const done  = new Set(monthRows.map(r => r.cash_up_date))
  const mtd   = monthRows.reduce((s, r) => s + r.cash_up_total, 0)
  let remaining = 0, daysLeft = 0
  for (let d = 1; d <= last; d++) {
    const ds = `${ym}-${String(d).padStart(2, '0')}`
    if (done.has(ds) || ds < todayStr) continue
    const p = predictDow(rows, new Date(ds + 'T12:00:00').getDay(), ds)
    if (!p || p.closed) continue
    remaining += p.mid * f
    daysLeft++
  }
  return {
    monthLabel: new Date(year, month - 1, 1).toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' }),
    mtd, daysTraded: monthRows.length, remaining: Math.round(remaining / 100) * 100, daysLeft,
    total: Math.round((mtd + remaining) / 100) * 100,
    lastYear: LAST_YEAR_MONTH_TOTAL[month] ?? null,
    momentum: f,
  }
}

/* ── accuracy history (uses Phase 2 snapshot when available) ─── */
function buildAccuracy(
  rows: CashupRow[],
  snaps: SnapshotRow[],
  weeksBack = 10
): AccuracyPoint[] {
  const sorted  = [...rows].sort((a, b) => b.cash_up_date.localeCompare(a.cash_up_date))
  // Build a map: date → Phase 2 recalculated from raw snapshot data.
  // Never trust stored predicted_final — it may have been computed with old code.
  // timeExtrapolate gives the correct linear projection: sales_at_time ÷ fraction_elapsed.
  const snapMap = new Map(
    snaps
      .filter(s => s.sales_at_time > 0)
      .map(s => [s.snapshot_date, timeExtrapolate(s.sales_at_time, s.snapshot_time)])
  )

  const points: AccuracyPoint[] = []
  for (const target of sorted.slice(0, weeksBack)) {
    const dow      = new Date(target.cash_up_date + 'T12:00:00').getDay()
    const training = rows.filter(r => r.cash_up_date !== target.cash_up_date)

    // Prefer Phase 2 snapshot prediction; fall back to Phase 1 baseline
    const phase2Val  = snapMap.get(target.cash_up_date)
    let predicted: number
    let isPhase2: boolean

    if (phase2Val) {
      predicted = phase2Val
      isPhase2  = true
    } else {
      const pred = predictDow(training, dow, target.cash_up_date)
      if (!pred || pred.samples < 2) continue
      predicted = pred.mid
      isPhase2  = false
    }

    const errorPct = Math.round(Math.abs(target.cash_up_total - predicted) / predicted * 100)
    points.push({
      date:               target.cash_up_date,
      label:              `${DOW[dow]} ${target.cash_up_date.substring(5)}`,
      predicted,
      actual:             target.cash_up_total,
      errorPct,
      predictedCustomers: 0,
      actualCustomers:    target.customer_count,
      isPhase2,
    })
  }
  return points
}

/* ── Phase 2 helpers ─────────────────────────────────────────── */

/** Parse "HH:MM:SS" or "HH:MM" → total minutes since midnight */
function timeToMinutes(t: string): number {
  const [h, m] = t.split(':').map(Number)
  return h * 60 + (m || 0)
}

/**
 * Time-based linear extrapolation.
 * At snapshot time we know what fraction of the trading day has elapsed.
 * Project: predicted_final = sales_at_time ÷ fraction_elapsed
 * openHour / closeHour are configurable defaults for a typical store.
 */
function timeExtrapolate(salesAtTime: number, snapshotTime: string, openHour = 10, closeHour = 21): number {
  const snapMins  = timeToMinutes(snapshotTime)
  const openMins  = openHour  * 60
  const closeMins = closeHour * 60
  const elapsed   = Math.max(1, snapMins - openMins)
  const total     = closeMins - openMins
  // clamp fraction to 10%–98% — don't extrapolate before the day barely started
  // or if the snapshot is taken near/after close
  const fraction = Math.min(0.98, Math.max(0.10, elapsed / total))
  return Math.round((salesAtTime / fraction) / 10) * 10
}

/**
 * Phase 2 ratio builder.
 *
 * KEY FIX: only match historical snapshots taken within ±90 minutes of
 * today's snapshot time.  A snapshot at 18:30 (near close) has a very
 * different final/at-time multiplier than one at 15:00 — mixing them
 * produces garbage ratios.
 *
 * Returns:
 *   method: 'ratio' | 'linear' | 'none'
 *   avgRatio: the multiplier (null if linear/none)
 *   linearPct: fraction elapsed used for linear estimate (null if ratio/none)
 *   ratioSamples: how many time-matched pairs were found
 *   usingDomFilter: true when payday-zone same-DOW pairs were used
 */
function buildPhase2Ratio(
  cashups: CashupRow[],
  snaps: SnapshotRow[],
  todayStr: string,
  todayDow: number,
  todaySnapTime: string,   // the actual snapshot_time for today e.g. "15:58:00"
) {
  const todayCat     = getDomCat(todayStr)
  const cashupMap    = new Map(cashups.map(c => [c.cash_up_date, c.cash_up_total]))
  const todaySnapMin = timeToMinutes(todaySnapTime)
  const TIME_WINDOW  = 90   // ±90 minutes

  const pairs = snaps
    .filter(s => {
      if (s.snapshot_date === todayStr || s.sales_at_time <= 0) return false
      // Only use historical snapshots taken at a similar time of day
      const diff = Math.abs(timeToMinutes(s.snapshot_time) - todaySnapMin)
      return diff <= TIME_WINDOW
    })
    .map(s => {
      const final = cashupMap.get(s.snapshot_date)
      if (!final || final <= 0) return null
      const dow = new Date(s.snapshot_date + 'T12:00:00').getDay()
      const cat = getDomCat(s.snapshot_date)
      return { dow, cat, ratio: final / s.sales_at_time }
    })
    .filter(Boolean) as { dow: number; cat: DomCat; ratio: number }[]

  const primary  = pairs.filter(p => p.dow === todayDow && p.cat === todayCat)
  const fallback = pairs.filter(p => p.dow === todayDow)
  const anyDay   = pairs  // last resort: any DOW, time-matched

  // Need at least 2 time-matched same-DOW pairs to trust ratio
  const pool =
    primary.length  >= 2 ? primary  :
    fallback.length >= 2 ? fallback :
    null  // not enough — will fall back to linear

  if (pool) {
    const avgRatio = pool.reduce((s, p) => s + p.ratio, 0) / pool.length
    return {
      method:        'ratio' as const,
      avgRatio,
      linearPct:     null,
      ratioSamples:  pool.length,
      usingDomFilter: primary.length >= 2,
    }
  }

  // Not enough time-matched ratio samples → linear time extrapolation
  const snapMins    = timeToMinutes(todaySnapTime)
  const elapsed     = Math.max(1, snapMins - 10 * 60)
  const total       = (21 - 10) * 60
  const fraction    = Math.min(0.98, Math.max(0.10, elapsed / total))
  return {
    method:        'linear' as const,
    avgRatio:      null,
    linearPct:     Math.round(fraction * 100),
    ratioSamples:  anyDay.length,  // show how many exist (even if too few to use as ratio)
    usingDomFilter: false,
  }
}

/* ── date helpers ────────────────────────────────────────────── */
function nextDateForDow(targetDow: number): string {
  const today = new Date()
  const diff  = (targetDow - today.getDay() + 7) % 7
  const d     = new Date(today)
  d.setDate(d.getDate() + diff)
  return d.toISOString().split('T')[0]
}

/* ── currency ────────────────────────────────────────────────── */
function cur(n: number) {
  return 'R ' + Math.round(n).toLocaleString('en-ZA')
}

/* ── sub-components ──────────────────────────────────────────── */
function ConfPill({ pct }: { pct: number }) {
  const color = pct >= 70 ? '#166534' : pct >= 50 ? '#92400e' : '#6b7280'
  const bg    = pct >= 70 ? '#dcfce7' : pct >= 50 ? '#fef3c7' : '#f3f4f6'
  return (
    <span style={{ background: bg, color, borderRadius: 20, padding: '3px 10px', fontSize: 12, fontWeight: 700 }}>
      {pct}% confidence
    </span>
  )
}

function DomTag({ effect, samples, cat, spillover }: { effect: number; samples: number; cat: DomCat; spillover: number }) {
  const totalEffect = effect + spillover
  if (Math.abs(totalEffect) <= 2) return null

  const isPayday   = cat === 'payday'
  const isSpillover = spillover > 0
  const up         = totalEffect > 0

  let label = ''
  if (isPayday && isSpillover) {
    label = `↑ Payday weekend +${totalEffect}%`
  } else if (isPayday) {
    label = `↑ Payday zone +${totalEffect}%`
  } else if (cat === 'preend') {
    label = up ? `↑ Pre-payday +${totalEffect}%` : `↓ Pre-payday ${totalEffect}%`
  } else {
    label = up ? `↑ Month-end +${totalEffect}%` : `↓ ${cat === 'early' ? 'Early month' : 'Mid-month'} ${totalEffect}%`
  }

  if (samples < 1 && spillover === 0) return null

  return (
    <span style={{
      background:  up ? '#f0fdf4' : '#f9fafb',
      color:       up ? '#166534' : '#6b7280',
      border:      `1px solid ${up ? '#bbf7d0' : '#e5e7eb'}`,
      borderRadius: 20,
      padding:     '3px 10px',
      fontSize:    12,
      fontWeight:  700,
      marginLeft:  6,
    }}>
      {label}
    </span>
  )
}

function RangeBar({ min, mid, max, globalMax }: { min: number; mid: number; max: number; globalMax: number }) {
  const pMin = (min / globalMax) * 100
  const pMid = (mid / globalMax) * 100
  const pMax = (max / globalMax) * 100
  return (
    <div style={{ position: 'relative', height: 8, background: '#f0f4f0', borderRadius: 100, overflow: 'visible', marginTop: 8 }}>
      <div style={{ position: 'absolute', top: 0, left: `${pMin}%`, width: `${pMax - pMin}%`, height: '100%', background: 'rgba(26,92,56,0.18)', borderRadius: 100 }} />
      <div style={{ position: 'absolute', top: -3, left: `${pMid}%`, transform: 'translateX(-50%)', width: 14, height: 14, borderRadius: '50%', background: PRIMARY, border: '2px solid #fff', boxShadow: '0 1px 4px rgba(0,0,0,0.18)' }} />
    </div>
  )
}

/* ══════════════════════════════════════════════════════════════ */
export default function PredictionsPage() {
  const { storeId: STORE_ID, ready: ctxReady } = useStoreContext() as { storeId: string; ready: boolean }
  const router = useRouter()

  const [loading,        setLoading]        = useState(true)
  const [history,        setHistory]        = useState<CashupRow[]>([])
  const [weekPreds,      setWeekPreds]      = useState<(DayPrediction | null)[]>([])
  const [accuracy,       setAccuracy]       = useState<AccuracyPoint[]>([])
  const [todayPred,      setTodayPred]      = useState<DayPrediction | null>(null)
  const [bestDay,        setBestDay]        = useState<DayPrediction | null>(null)
  const [slowDay,        setSlowDay]        = useState<DayPrediction | null>(null)
  const [trend4w,        setTrend4w]        = useState<number | null>(null)
  const [monthProj,      setMonthProj]      = useState<MonthProjection | null>(null)
  const [accessDenied,   setAccessDenied]   = useState(false)

  /* Phase 2 */
  const [todaySnap,      setTodaySnap]      = useState<SnapshotRow | null>(null)
  const [phase2Pred,     setPhase2Pred]     = useState<number | null>(null)
  const [phase2Method,   setPhase2Method]   = useState<'ratio' | 'linear' | 'none'>('none')
  const [ratioSamples,   setRatioSamples]   = useState(0)
  const [linearPct,      setLinearPct]      = useState<number | null>(null)
  const [usingDomFilter, setUsingDomFilter] = useState(false)

  const todayStr = new Date().toISOString().split('T')[0]
  const todayDow = new Date().getDay()

  const loadData = useCallback(async () => {
    if (!STORE_ID) return
    setLoading(true)

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { router.push('/login'); return }

    const { data: device } = await supabase
      .from('store_devices').select('role').eq('store_id', STORE_ID).eq('user_id', user.id).maybeSingle()
    const userRole = device?.role || 'staff'
    const { data: permRow } = await supabase
      .from('store_role_permissions').select('permissions').eq('store_id', STORE_ID).eq('role', userRole).maybeSingle()
    const perms: Record<string, boolean> = permRow?.permissions || {}
    if (userRole !== 'manager' && userRole !== 'admin' && perms.performance === false) {
      setAccessDenied(true); setLoading(false); return
    }

    const since = new Date()
    since.setDate(since.getDate() - 180)
    const sinceStr = since.toISOString().split('T')[0]

    const [{ data: rows }, { data: snapRows }] = await Promise.all([
      supabase.from('cash_ups')
        .select('cash_up_date, cash_up_total, customer_count, average_spend')
        .eq('store_id', STORE_ID)
        .gte('cash_up_date', sinceStr)
        .order('cash_up_date', { ascending: false }),
      supabase.from('sales_snapshots')
        .select('snapshot_date, snapshot_time, sales_at_time, customer_count_at_time, predicted_final')
        .eq('store_id', STORE_ID)
        .gte('snapshot_date', sinceStr)
        .order('snapshot_date', { ascending: false }),
    ])

    const data  = (rows     || []).filter(r => r.cash_up_total > 0)
    const snaps = (snapRows || []).filter(s => s.sales_at_time > 0)
    setHistory(data)

    if (data.length === 0) { setLoading(false); return }

    /* today's snapshot */
    const todaySnapshot = snaps.find(s => s.snapshot_date === todayStr) || null
    setTodaySnap(todaySnapshot)

    /* Phase 2 — always recompute from live ratio/linear logic (never trust stored predicted_final
       as it may have been saved with insufficient ratio data earlier in the same day) */
    if (todaySnapshot) {
      const p2 = buildPhase2Ratio(data, snaps, todayStr, todayDow, todaySnapshot.snapshot_time)
      setRatioSamples(p2.ratioSamples)
      setUsingDomFilter(p2.usingDomFilter)
      setPhase2Method(p2.method)
      setLinearPct(p2.linearPct)
      if (p2.method === 'ratio' && p2.avgRatio) {
        setPhase2Pred(Math.round(todaySnapshot.sales_at_time * p2.avgRatio / 10) * 10)
      } else {
        // Linear time extrapolation — most honest when ratio data is thin
        setPhase2Pred(timeExtrapolate(todaySnapshot.sales_at_time, todaySnapshot.snapshot_time))
      }
    }

    /* predictions for each DOW using next occurrence of that day */
    const momentum = momentumFactor(data)
    const preds = Array.from({ length: 7 }, (_, i) => {
      const dateStr = nextDateForDow(i)
      return scalePred(predictDow(data, i, dateStr), momentum)
    })

    setMonthProj(buildMonthProjection(data, todayStr, momentum))
    setTodayPred(scalePred(predictDow(data, todayDow, todayStr), momentum))
    setWeekPreds(preds)
    setAccuracy(buildAccuracy(data, snaps, 10))

    const valid = preds.filter(Boolean) as DayPrediction[]

    // Best/quietest day: actual recent average per DOW (always live, not skewed by DOM adjustments)
    const dowActualAvgs = Array.from({ length: 7 }, (_, i) => {
      const sameDow = [...data]
        .filter(r => new Date(r.cash_up_date + 'T12:00:00').getDay() === i)
        .sort((a, b) => b.cash_up_date.localeCompare(a.cash_up_date))
        .slice(0, 16) // last 16 occurrences of this DOW
      if (sameDow.length < 2) return null
      const avg = sameDow.reduce((s, r) => s + r.cash_up_total, 0) / sameDow.length
      const matched = valid.find(p => p?.dow === i)
      return { ...(matched ?? { dow: i, label: DOW_FULL[i], min: avg, max: avg, customers: 0, avgTicket: 0, confidence: 0, samples: sameDow.length, domCat: 'mid' as DomCat, domEffect: 0, domSamples: 0, spilloverBoost: 0, seasonEffect: 0 }), mid: avg } as DayPrediction
    })
    const validAvgs = dowActualAvgs.filter((d): d is DayPrediction => d !== null)
    if (validAvgs.length > 0) {
      setBestDay(validAvgs.reduce((a, b) => a.mid > b.mid ? a : b))
      setSlowDay(validAvgs.reduce((a, b) => a.mid < b.mid ? a : b))
    }

    /* 4-week trend */
    const fourWMs = 28 * 24 * 60 * 60 * 1000
    const now     = Date.now()
    const last4w  = data.filter(r => now - new Date(r.cash_up_date + 'T12:00:00').getTime() < fourWMs)
    const prior4w = data.filter(r => { const ms = now - new Date(r.cash_up_date + 'T12:00:00').getTime(); return ms >= fourWMs && ms < 2 * fourWMs })
    if (last4w.length > 0 && prior4w.length > 0) {
      const avg4 = last4w.reduce((s, r)  => s + r.cash_up_total, 0) / last4w.length
      const avgP = prior4w.reduce((s, r) => s + r.cash_up_total, 0) / prior4w.length
      setTrend4w(Math.round(((avg4 - avgP) / avgP) * 100))
    }

    setLoading(false)
  }, [STORE_ID, router, todayStr, todayDow])

  useEffect(() => { if (ctxReady) loadData() }, [ctxReady, loadData])

  /* ── loading / access ──────────────────────────────────────── */
  if (loading) return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f0f4f0' }}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: 48, marginBottom: 12 }}>🔮</div>
        <p style={{ color: '#6b7280', fontSize: 14 }}>Analysing your trading patterns…</p>
      </div>
    </div>
  )

  if (accessDenied) return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ textAlign: 'center', color: '#6b7280' }}>Access restricted</div>
    </div>
  )

  const noData    = history.length === 0
  const globalMax = Math.max(...(weekPreds.filter(Boolean) as DayPrediction[]).map(p => p.max), 1)
  const avgAccuracy = accuracy.length > 0
    ? Math.round(accuracy.reduce((s, a) => s + (100 - a.errorPct), 0) / accuracy.length)
    : null

  const todayCat = getDomCat(todayStr)

  return (
    <div style={{ minHeight: '100vh', background: '#f0f4f0', fontFamily: 'system-ui, sans-serif', color: '#111' }}>

      {/* Header */}
      <div style={{ background: `linear-gradient(135deg, ${DARK}, ${PRIMARY})`, padding: '0 40px' }}>
        <div style={{ maxWidth: 1100, margin: '0 auto', height: 72, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <button onClick={() => router.push('/dashboard')}
              style={{ background: 'rgba(255,255,255,0.12)', border: '1.5px solid rgba(255,255,255,0.25)', borderRadius: 10, padding: '7px 14px', color: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>
              ← Back
            </button>
            <div>
              <div style={{ color: '#fff', fontWeight: 900, fontSize: 20 }}>🔮 Sales Forecast</div>
              <div style={{ color: 'rgba(255,255,255,0.55)', fontSize: 12 }}>AI-powered predictions · {DOM_LABEL[todayCat]}</div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <button onClick={() => router.push('/predictions/snapshot')}
              style={{ background: 'rgba(255,255,255,0.12)', border: '1.5px solid rgba(255,255,255,0.3)', borderRadius: 10, padding: '8px 16px', color: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 700 }}>
              📸 15:00 Snapshot
            </button>
            {avgAccuracy !== null && (
              <div style={{ textAlign: 'right' }}>
                <div style={{ color: 'rgba(255,255,255,0.6)', fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Model Accuracy</div>
                <div style={{ color: '#fff', fontSize: 24, fontWeight: 900 }}>{avgAccuracy}%</div>
              </div>
            )}
          </div>
        </div>
      </div>

      <main style={{ maxWidth: 1100, margin: '0 auto', padding: '32px 40px 60px' }}>

        {noData ? (
          <div style={{ background: '#fff', borderRadius: 20, padding: '60px 40px', textAlign: 'center', border: '1.5px solid #e8f0e8' }}>
            <div style={{ fontSize: 64, marginBottom: 16 }}>📊</div>
            <h2 style={{ fontSize: 22, fontWeight: 800, marginBottom: 8 }}>Not enough data yet</h2>
            <p style={{ color: '#6b7280', fontSize: 15, lineHeight: 1.6, maxWidth: 480, margin: '0 auto' }}>
              Keep capturing daily cash-ups and predictions will start appearing within a week.
            </p>
          </div>
        ) : (
          <>
            {/* ── Month projection ── */}
            {monthProj && (
              <div style={{ marginBottom: 32 }}>
                <h2 style={{ fontSize: 15, fontWeight: 800, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 16 }}>
                  {monthProj.monthLabel} — Month Projection
                </h2>
                <div style={{ background: '#fff', borderRadius: 20, padding: '24px 28px', border: '1.5px solid #e8f0e8', display: 'flex', gap: 32, flexWrap: 'wrap', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase' }}>Projected month total</div>
                    <div style={{ fontSize: 34, fontWeight: 900, color: PRIMARY }}>{cur(monthProj.total)}</div>
                    {monthProj.lastYear && (
                      <div style={{ fontSize: 12, color: '#6b7280', marginTop: 2 }}>
                        Same month last year: {cur(monthProj.lastYear)} ({monthProj.total >= monthProj.lastYear ? '+' : ''}{Math.round((monthProj.total / monthProj.lastYear - 1) * 100)}%)
                      </div>
                    )}
                  </div>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase' }}>Sold so far</div>
                    <div style={{ fontSize: 22, fontWeight: 800 }}>{cur(monthProj.mtd)}</div>
                    <div style={{ fontSize: 12, color: '#9ca3af' }}>{monthProj.daysTraded} trading days</div>
                  </div>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase' }}>Still to come</div>
                    <div style={{ fontSize: 22, fontWeight: 800 }}>{cur(monthProj.remaining)}</div>
                    <div style={{ fontSize: 12, color: '#9ca3af' }}>{monthProj.daysLeft} trading days (closed days excluded)</div>
                  </div>
                  <div style={{ flex: 1, minWidth: 240, fontSize: 12, color: '#6b7280', lineHeight: 1.5 }}>
                    Built from your recent trading, the time of year (using 2025's pattern, including the festive surge from about the 19th of December) and month-end paydays.
                    {Math.abs(monthProj.momentum - 1) >= 0.02 && ` This year is trading ${monthProj.momentum < 1 ? 'below' : 'above'} what the model expected, so the forecast is adjusted ${monthProj.momentum < 1 ? 'down' : 'up'} by ${Math.abs(Math.round((monthProj.momentum - 1) * 100))}%.`}
                  </div>
                </div>
              </div>
            )}

            {/* ── Today's forecast (single unified card) ── */}
            <div style={{ marginBottom: 32 }}>
              <h2 style={{ fontSize: 15, fontWeight: 800, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 16 }}>
                Today — {DOW_FULL[todayDow]}
              </h2>

              {todayPred ? (() => {
                // The authoritative prediction: Phase 2 if snapshot submitted, else Phase 1
                const activePred   = phase2Pred ?? todayPred.mid
                const hasSnapshot  = !!phase2Pred
                const baselinePred = todayPred.mid

                return (
                  <div style={{ background: '#fff', borderRadius: 24, border: `2px solid ${hasSnapshot ? '#86efac' : '#e8f0e8'}`, boxShadow: '0 4px 24px rgba(0,0,0,0.06)', overflow: 'hidden' }}>

                    {/* Snapshot status bar — full width across the top */}
                    {hasSnapshot ? (
                      <div style={{ background: 'linear-gradient(90deg, #f0fdf4, #dcfce7)', borderBottom: '1px solid #bbf7d0', padding: '10px 28px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                        <div style={{ fontSize: 12, color: '#166534', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span>📸 15:00 snapshot recorded · {cur(todaySnap!.sales_at_time)} at {todaySnap!.snapshot_time.substring(0,5)}</span>
                          {phase2Method === 'linear'
                            ? <span style={{ color: '#d97706', fontWeight: 600 }}>⏱ {linearPct}% of day elapsed → linear projection (need 2+ samples for ratio)</span>
                            : <span style={{ color: '#16a34a', fontWeight: 600 }}>✓ {ratioSamples} time-matched ratio sample{ratioSamples !== 1 ? 's' : ''}</span>
                          }
                        </div>
                        <button onClick={() => router.push('/predictions/snapshot')}
                          style={{ background: '#16a34a', color: '#fff', border: 'none', borderRadius: 8, padding: '5px 14px', cursor: 'pointer', fontWeight: 700, fontSize: 12, fontFamily: 'inherit' }}>
                          Update →
                        </button>
                      </div>
                    ) : (
                      <div onClick={() => router.push('/predictions/snapshot')}
                        style={{ background: '#fffbeb', borderBottom: '1px solid #fde68a', padding: '10px 28px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', flexWrap: 'wrap', gap: 8 }}>
                        <span style={{ fontSize: 12, color: '#92400e', fontWeight: 700 }}>📸 Submit your 15:00 snapshot to refine today&apos;s prediction with live sales data</span>
                        <span style={{ fontSize: 12, fontWeight: 700, color: '#d97706' }}>Open →</span>
                      </div>
                    )}

                    <div style={{ padding: '28px 32px' }}>
                      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 20 }}>
                        <div>
                          {/* Single authoritative prediction number */}
                          <div style={{ fontSize: 12, color: hasSnapshot ? '#166534' : '#6b7280', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 }}>
                            {hasSnapshot ? (phase2Method === 'ratio' ? '🔮 Refined prediction' : '🔮 Live estimate') : '🔮 Today\'s prediction'}
                          </div>
                          <div style={{ fontSize: 52, fontWeight: 900, color: hasSnapshot ? '#166534' : PRIMARY, lineHeight: 1, letterSpacing: '-1px' }}>
                            {cur(activePred)}
                          </div>

                          {/* Show baseline as small reference when snapshot overrides */}
                          {hasSnapshot && (
                            <div style={{ fontSize: 13, color: '#9ca3af', marginTop: 6 }}>
                              Morning baseline: {cur(baselinePred)}
                              {activePred !== baselinePred && (
                                <span style={{ marginLeft: 8, fontWeight: 700, color: activePred > baselinePred ? '#16a34a' : '#dc2626' }}>
                                  {activePred > baselinePred
                                    ? `▲ +${Math.round((activePred/baselinePred-1)*100)}% above baseline`
                                    : `▼ ${Math.round((activePred/baselinePred-1)*100)}% below baseline`}
                                </span>
                              )}
                            </div>
                          )}

                          {!hasSnapshot && (
                            <div style={{ fontSize: 15, color: '#9ca3af', marginTop: 6 }}>Range: {cur(todayPred.min)} — {cur(todayPred.max)}</div>
                          )}

                          <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                            <ConfPill pct={todayPred.confidence} />
                            <DomTag effect={todayPred.domEffect} samples={todayPred.domSamples} cat={todayPred.domCat} spillover={todayPred.spilloverBoost} />
                            {todayPred.closed && <span style={{ background: '#f3f4f6', color: '#6b7280', borderRadius: 20, padding: '3px 10px', fontSize: 12, fontWeight: 700 }}>Closed today</span>}
                            {!todayPred.closed && Math.abs(todayPred.seasonEffect ?? 0) >= 3 && (
                              <span style={{ background: (todayPred.seasonEffect ?? 0) > 0 ? '#f0fdf4' : '#f9fafb', color: (todayPred.seasonEffect ?? 0) > 0 ? '#166534' : '#6b7280', borderRadius: 20, padding: '3px 10px', fontSize: 12, fontWeight: 700 }}>
                                {(todayPred.seasonEffect ?? 0) > 0 ? '🎄 Time of year +' : '📆 Time of year '}{todayPred.seasonEffect}%
                              </span>
                            )}
                            <span style={{ fontSize: 12, color: '#9ca3af' }}>based on {todayPred.samples} previous {DOW_FULL[todayDow]}s</span>
                          </div>
                        </div>

                        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                          <div style={{ background: '#f8faf8', borderRadius: 16, padding: '16px 20px', minWidth: 120 }}>
                            <div style={{ fontSize: 11, color: '#6b7280', fontWeight: 700, textTransform: 'uppercase', marginBottom: 4 }}>Customers</div>
                            <div style={{ fontSize: 28, fontWeight: 900 }}>~{todayPred.customers}</div>
                          </div>
                          <div style={{ background: '#f8faf8', borderRadius: 16, padding: '16px 20px', minWidth: 120 }}>
                            <div style={{ fontSize: 11, color: '#6b7280', fontWeight: 700, textTransform: 'uppercase', marginBottom: 4 }}>Avg Ticket</div>
                            <div style={{ fontSize: 28, fontWeight: 900 }}>{cur(todayPred.avgTicket)}</div>
                          </div>
                          {trend4w !== null && (
                            <div style={{ background: trend4w >= 0 ? '#f0fdf4' : '#fef2f2', borderRadius: 16, padding: '16px 20px', minWidth: 120 }}>
                              <div style={{ fontSize: 11, color: '#6b7280', fontWeight: 700, textTransform: 'uppercase', marginBottom: 4 }}>4-Week Trend</div>
                              <div style={{ fontSize: 28, fontWeight: 900, color: trend4w >= 0 ? '#16a34a' : '#dc2626' }}>{trend4w > 0 ? '+' : ''}{trend4w}%</div>
                            </div>
                          )}
                        </div>
                      </div>

                      {!hasSnapshot && (
                        <div style={{ marginTop: 20 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: '#9ca3af', marginBottom: 4 }}>
                            <span>{cur(todayPred.min)}</span>
                            <span style={{ fontWeight: 700, color: PRIMARY }}>Most likely: {cur(todayPred.mid)}</span>
                            <span>{cur(todayPred.max)}</span>
                          </div>
                          <RangeBar min={todayPred.min} mid={todayPred.mid} max={todayPred.max} globalMax={todayPred.max * 1.1} />
                        </div>
                      )}

                      {/* DOM context note */}
                      {(todayPred.domSamples >= 1 || todayPred.spilloverBoost > 0) &&
                       Math.abs(todayPred.domEffect + todayPred.spilloverBoost) > 2 && (
                        <div style={{ marginTop: 16, padding: '10px 14px', background: todayPred.domEffect + todayPred.spilloverBoost > 0 ? '#f0fdf4' : '#f9fafb', borderRadius: 10, fontSize: 13, color: todayPred.domEffect + todayPred.spilloverBoost > 0 ? '#166534' : '#6b7280', border: `1px solid ${todayPred.domEffect + todayPred.spilloverBoost > 0 ? '#bbf7d0' : '#e5e7eb'}` }}>
                          {todayPred.domCat === 'payday'
                            ? `💳 Payday zone: ${DOW_FULL[todayDow]}s in the 25–31 window historically trade ${todayPred.domEffect + todayPred.spilloverBoost}% above average. Weekend-proximity spillover is included.`
                            : todayPred.spilloverBoost > 0
                              ? `📅 Payday spillover: this ${DOW_FULL[todayDow]} is adjacent to a month-end payday landing on a weekend (+${todayPred.spilloverBoost}% estimated).`
                              : todayPred.domEffect > 0
                                ? `📅 Month-end effect: historically ${DOW_FULL[todayDow]}s in the last 10 days of the month trade ${todayPred.domEffect}% above average.`
                                : `📅 ${todayPred.domCat === 'early' ? 'Early-month pattern: historically ' + DOW_FULL[todayDow] + 's in the first 10 days' : 'Mid-month pattern: historically ' + DOW_FULL[todayDow] + 's between the 11th and 19th'} trade ${Math.abs(todayPred.domEffect)}% below average.`
                          }
                        </div>
                      )}
                    </div>
                  </div>
                )
              })() : (
                <div style={{ background: '#fff', borderRadius: 20, padding: '24px', border: '1.5px solid #e8f0e8', color: '#9ca3af', textAlign: 'center' }}>
                  Not enough {DOW_FULL[todayDow]} data yet — keep capturing cash-ups.
                </div>
              )}
            </div>

            {/* ── Week outlook ── */}
            <div style={{ marginBottom: 32 }}>
              <h2 style={{ fontSize: 15, fontWeight: 800, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 16 }}>
                Weekly Outlook
              </h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 10 }}>
                {/* the next 7 days in date order, starting today */}
                {Array.from({ length: 7 }, (_, k) => (todayDow + k) % 7).map((dow, k) => {
                  const pred    = weekPreds[dow] ?? null
                  const isToday = k === 0
                  const dateObj = new Date(); dateObj.setDate(dateObj.getDate() + k)
                  const dateLbl = dateObj.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short' })
                  if (!pred) return (
                    <div key={dow} style={{ background: '#fff', borderRadius: 16, padding: '16px 12px', textAlign: 'center', border: '1.5px solid #e8f0e8', opacity: 0.5 }}>
                      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>{DOW[dow]}</div>
                      <div style={{ fontSize: 11, color: '#9ca3af' }}>No data</div>
                    </div>
                  )
                  const totalEffect = pred.domEffect + pred.spilloverBoost
                  return (
                    <div key={dow} style={{ background: isToday ? PRIMARY : '#fff', borderRadius: 16, padding: '16px 12px', textAlign: 'center', border: `1.5px solid ${isToday ? PRIMARY : '#e8f0e8'}`, boxShadow: isToday ? '0 4px 20px rgba(26,92,56,0.25)' : 'none' }}>
                      <div style={{ fontSize: 13, fontWeight: 800, color: isToday ? '#fff' : '#111', marginBottom: 2 }}>{DOW[dow]}</div>
                      <div style={{ fontSize: 10, color: isToday ? 'rgba(255,255,255,0.7)' : '#9ca3af', marginBottom: 6, fontWeight: 600 }}>{isToday ? `TODAY · ${dateLbl}` : dateLbl}</div>
                      <div style={{ fontSize: 15, fontWeight: 900, color: isToday ? '#fff' : PRIMARY }}>{pred.closed ? 'Closed' : cur(pred.mid)}</div>
                      <div style={{ fontSize: 11, color: isToday ? 'rgba(255,255,255,0.65)' : '#9ca3af', marginTop: 2 }}>~{pred.customers} cust</div>
                      <RangeBar min={pred.min} mid={pred.mid} max={pred.max} globalMax={globalMax} />
                      <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 }}>
                        <span style={{ fontSize: 10, background: isToday ? 'rgba(255,255,255,0.15)' : '#f0f4f0', color: isToday ? '#fff' : '#6b7280', borderRadius: 20, padding: '2px 7px', fontWeight: 700 }}>
                          {pred.confidence}%
                        </span>
                        {Math.abs(totalEffect) > 2 && (
                          <span style={{ fontSize: 9, color: isToday ? 'rgba(255,255,255,0.8)' : (totalEffect > 0 ? '#16a34a' : '#9ca3af'), fontWeight: 700 }}>
                            {totalEffect > 0 ? `↑ +${totalEffect}%` : `↓ ${totalEffect}%`}
                          </span>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            {/* ── Insights row ── */}
            {(bestDay || slowDay || trend4w !== null) && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16, marginBottom: 32 }}>
                {bestDay && (
                  <div style={{ background: '#fff', borderRadius: 20, padding: '24px', border: '1.5px solid #bbf7d0' }}>
                    <div style={{ fontSize: 24, marginBottom: 8 }}>🏆</div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 4 }}>Best Trading Day</div>
                    <div style={{ fontSize: 22, fontWeight: 900, color: '#166534' }}>{bestDay.label}</div>
                    <div style={{ fontSize: 15, color: '#16a34a', fontWeight: 700 }}>{cur(bestDay.mid)} avg</div>
                  </div>
                )}
                {slowDay && slowDay.dow !== bestDay?.dow && (
                  <div style={{ background: '#fff', borderRadius: 20, padding: '24px', border: '1.5px solid #e8f0e8' }}>
                    <div style={{ fontSize: 24, marginBottom: 8 }}>📉</div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 4 }}>Quietest Day</div>
                    <div style={{ fontSize: 22, fontWeight: 900, color: '#374151' }}>{slowDay.label}</div>
                    <div style={{ fontSize: 15, color: '#9ca3af', fontWeight: 700 }}>{cur(slowDay.mid)} avg</div>
                  </div>
                )}
                {trend4w !== null && (
                  <div style={{ background: trend4w >= 0 ? '#f0fdf4' : '#fef2f2', borderRadius: 20, padding: '24px', border: `1.5px solid ${trend4w >= 0 ? '#bbf7d0' : '#fecaca'}` }}>
                    <div style={{ fontSize: 24, marginBottom: 8 }}>{trend4w >= 0 ? '📈' : '📉'}</div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 4 }}>Sales Trend</div>
                    <div style={{ fontSize: 22, fontWeight: 900, color: trend4w >= 0 ? '#166534' : '#dc2626' }}>{trend4w > 0 ? '+' : ''}{trend4w}%</div>
                    <div style={{ fontSize: 13, color: '#6b7280' }}>Last 4 weeks vs prior 4 weeks</div>
                  </div>
                )}
              </div>
            )}

            {/* ── Accuracy history ── */}
            {accuracy.length >= 3 && (
              <div style={{ marginBottom: 32 }}>
                <h2 style={{ fontSize: 15, fontWeight: 800, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 16 }}>
                  Prediction Accuracy — Last {accuracy.length} Completed Days
                </h2>
                <div style={{ background: '#fff', borderRadius: 20, border: '1.5px solid #e8f0e8', overflow: 'hidden' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', padding: '12px 24px', background: '#f8faf8', borderBottom: '1px solid #e8f0e8' }}>
                    {['Date','Predicted','Actual','Error'].map(h => (
                      <div key={h} style={{ fontSize: 11, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{h}</div>
                    ))}
                  </div>
                  {accuracy.map((pt, i) => {
                    const good = pt.errorPct <= 10
                    const ok   = pt.errorPct <= 20
                    return (
                      <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', padding: '14px 24px', borderBottom: i < accuracy.length - 1 ? '1px solid #f0f4f0' : 'none', alignItems: 'center' }}>
                        <div>
                          <div style={{ fontSize: 13, color: '#6b7280' }}>{pt.label}</div>
                          {pt.isPhase2 && (
                            <span style={{ fontSize: 10, background: '#eff6ff', color: '#1d4ed8', borderRadius: 4, padding: '1px 5px', fontWeight: 700 }}>P2</span>
                          )}
                        </div>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{cur(pt.predicted)}</div>
                        <div style={{ fontSize: 13, fontWeight: 700 }}>{cur(pt.actual)}</div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontSize: 13, fontWeight: 700, color: good ? '#16a34a' : ok ? '#d97706' : '#dc2626' }}>{pt.errorPct}% off</span>
                          <span style={{ fontSize: 11, background: good ? '#dcfce7' : ok ? '#fef3c7' : '#fee2e2', color: good ? '#166534' : ok ? '#92400e' : '#991b1b', borderRadius: 20, padding: '2px 8px', fontWeight: 700 }}>
                            {good ? '✓ Good' : ok ? '~ Fair' : '× Wide'}
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>
                {avgAccuracy !== null && (
                  <div style={{ marginTop: 12, fontSize: 13, color: '#6b7280', textAlign: 'right' }}>
                    Overall accuracy: <strong style={{ color: avgAccuracy >= 85 ? '#16a34a' : avgAccuracy >= 70 ? '#d97706' : '#dc2626' }}>{avgAccuracy}%</strong>
                    {' '}— model improves as more cash-ups are captured.
                    {accuracy.some(a => a.isPhase2) && <span style={{ marginLeft: 8, color: '#1d4ed8', fontWeight: 600 }}> · P2 = Phase 2 snapshot used</span>}
                  </div>
                )}
              </div>
            )}

            {/* ── Day-by-day breakdown ── */}
            <div style={{ marginBottom: 32 }}>
              <h2 style={{ fontSize: 15, fontWeight: 800, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 16 }}>
                Historical Averages by Day
              </h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 12 }}>
                {Array.from({ length: 7 }, (_, dow) => {
                  // True history: the last 12 trading days that fell on this weekday (no forecast adjustments)
                  const rows = history
                    .filter(r => new Date(r.cash_up_date + 'T12:00:00').getDay() === dow && r.cash_up_total > 0)
                    .sort((a, b) => b.cash_up_date.localeCompare(a.cash_up_date))
                    .slice(0, 12)
                  if (rows.length === 0) return null
                  const n     = rows.length
                  const avg   = rows.reduce((s, r) => s + r.cash_up_total, 0) / n
                  const cust  = rows.reduce((s, r) => s + r.customer_count, 0) / n
                  const sd    = Math.sqrt(rows.reduce((s, r) => s + Math.pow(r.cash_up_total - avg, 2), 0) / n)
                  const lo    = Math.max(0, avg - sd)
                  const hi    = avg + sd
                  const histMax = Math.max(...Array.from({ length: 7 }, (_, d) => {
                    const rr = history.filter(r => new Date(r.cash_up_date + 'T12:00:00').getDay() === d && r.cash_up_total > 0).slice(0, 12)
                    if (rr.length === 0) return 0
                    const m = rr.reduce((s, r) => s + r.cash_up_total, 0) / rr.length
                    const v = Math.sqrt(rr.reduce((s, r) => s + Math.pow(r.cash_up_total - m, 2), 0) / rr.length)
                    return m + v
                  }), 1) * 1.05
                  return (
                    <div key={dow} style={{ background: '#fff', borderRadius: 16, padding: '20px 24px', border: '1.5px solid #e8f0e8', display: 'flex', alignItems: 'center', gap: 16 }}>
                      <div style={{ width: 48, height: 48, borderRadius: 14, background: dow === todayDow ? PRIMARY : '#f0f4f0', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        <span style={{ fontSize: 14, fontWeight: 900, color: dow === todayDow ? '#fff' : '#374151' }}>{DOW[dow]}</span>
                      </div>
                      <div style={{ flex: 1 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                          <span style={{ fontSize: 16, fontWeight: 800 }}>{cur(avg)}</span>
                          <span style={{ fontSize: 12, color: '#9ca3af' }}>last {n} {DOW_FULL[dow]}s</span>
                        </div>
                        <div style={{ fontSize: 12, color: '#6b7280' }}>~{Math.round(cust)} customers · {cur(cust > 0 ? avg / cust : 0)} avg ticket</div>
                        <RangeBar min={lo} mid={avg} max={hi} globalMax={histMax} />
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>

            <div style={{ padding: '14px 20px', background: '#fffbeb', borderRadius: 14, border: '1.5px solid #fde68a', fontSize: 13, color: '#92400e', lineHeight: 1.6 }}>
              <strong>How this works:</strong> Phase 1 uses weighted weekday averages + 4-zone day-of-month adjustments (early/mid/pre-payday/payday 25–31) with payday-weekend spillover. Phase 2 activates when you submit a 15:00 snapshot. It uses a <em>time-matched ratio</em> (previous snapshots taken at a similar time vs their final total) once 2+ samples exist per weekday; until then it uses <em>linear time extrapolation</em> (current sales ÷ % of trading day elapsed). Snapshots taken at different times of day are never mixed — a 15:00 and an 18:30 reading have very different afternoon multipliers.
            </div>
          </>
        )}
      </main>
    </div>
  )
}
