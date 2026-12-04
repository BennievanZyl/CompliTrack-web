'use client'
import { useStoreContext } from '@/lib/store-context'

import { useState, useEffect } from 'react'
import { supabase } from '@/lib/supabase'
import { useRouter } from 'next/navigation'

type Employee = { id: string; full_name: string; role: string }
type EmployeeWage = { id: string; employee_id: string; hourly_rate: number; uif_employee: number; uif_employer: number; tax_rate: number; pay_frequency: string; bank_name?: string; bank_account?: string; bank_branch?: string; id_number?: string }
type PayrollPeriod = { id: string; period_start: string; period_end: string; pay_frequency: string; status: string }
type PayrollRun = { id: string; payroll_period_id: string; employee_id: string; hours_worked: number; hourly_rate: number; gross_pay: number; uif_employee: number; uif_employer: number; paye_tax: number; advances_deducted: number; savings_deducted: number; net_pay: number; status: string; normal_hours?: number; sunday_hours?: number; holiday_hours?: number; night_hours?: number }
type EmployeeAdvance = { id: string; employee_id: string; amount: number; reason?: string; advance_date: string; repayment_status: string; deduct_from_wages: boolean; is_payment?: boolean; payroll_period_id?: string }
type EmployeeSavings = { id: string; employee_id: string; store_id: string; deduction_per_payroll: number; balance: number }

const TAB_STYLE = (active: boolean) => ({ padding: '10px 20px', borderRadius: '10px', fontSize: '13px', fontWeight: '700', cursor: 'pointer', border: 'none', background: active ? '#1a5c38' : 'transparent', color: active ? '#fff' : '#6b7280' })
const INPUT_STYLE = { width: '100%', border: '1.5px solid #e5e7eb', borderRadius: '10px', padding: '10px 12px', fontSize: '14px', outline: 'none', boxSizing: 'border-box' as const }
const LABEL_STYLE = { display: 'block', fontSize: '12px', fontWeight: '700', color: '#374151', marginBottom: '6px', textTransform: 'uppercase' as const, letterSpacing: '0.5px' }

function formatCurrency(val: number) { return `R ${val.toFixed(2)}` }
function formatHours(val: number) { return `${Math.floor(val)}h ${Math.round((val % 1) * 60)}m` }

export default function WagesPage() {
  const { storeId: STORE_ID, ready: ctxReady } = useStoreContext()
  const router = useRouter()
  const [tab, setTab] = useState<'payroll' | 'payments' | 'advances' | 'savings' | 'settings'>('payroll')
  const [employees, setEmployees] = useState<Employee[]>([])
  const [wages, setWages] = useState<EmployeeWage[]>([])
  const [periods, setPeriods] = useState<PayrollPeriod[]>([])
  const [runs, setRuns] = useState<PayrollRun[]>([])
  const [advances, setAdvances] = useState<EmployeeAdvance[]>([])
  const [savings, setSavings] = useState<EmployeeSavings[]>([])
  const [savingsEditId, setSavingsEditId] = useState<string | null>(null)
  const [savingsInput, setSavingsInput] = useState('')
  const [withdrawId, setWithdrawId] = useState<string | null>(null)
  const [withdrawInput, setWithdrawInput] = useState('')
  const [withdrawDate, setWithdrawDate] = useState(new Date().toISOString().split('T')[0])
  const [withdrawNotes, setWithdrawNotes] = useState('')
  const [historyId, setHistoryId] = useState<string | null>(null)
  const [ledger, setLedger] = useState<{ id: string; amount: number; transaction_type: string; notes?: string; created_at: string }[]>([])
  const [ledgerLoading, setLedgerLoading] = useState(false)
  const [loading, setLoading] = useState(true)
  const [selectedPeriod, setSelectedPeriod] = useState<PayrollPeriod | null>(null)
  const [showNewPeriod, setShowNewPeriod] = useState(false)
  const [showAdvanceModal, setShowAdvanceModal] = useState(false)
  const [advanceMonth, setAdvanceMonth] = useState(() => new Date().toISOString().slice(0, 7))
  const [showWageModal, setShowWageModal] = useState(false)
  const [showSlip, setShowSlip] = useState<PayrollRun | null>(null)
  const [slipBreakdown, setSlipBreakdown] = useState<{
    normalHours: number; normalPay: number;
    sundayHours: number; sundayPay: number;
    holidayHours: number; holidayPay: number;
    nightHours: number; nightPay: number;
    overtimeHours: number; overtimePay: number;
  } | null>(null)
  const [calculating, setCalculating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [periodForm, setPeriodForm] = useState({ period_start: '', period_end: '', pay_frequency: 'monthly' })
  const [advanceForm, setAdvanceForm] = useState({ employee_id: '', amount: '', reason: '', advance_date: new Date().toISOString().split('T')[0] })
  const [showPaymentModal, setShowPaymentModal] = useState(false)
  const [paymentForm, setPaymentForm] = useState({ employee_id: '', amount: '', reason: '', payment_date: new Date().toISOString().split('T')[0], method: 'cash' })
  const [paymentSaving, setPaymentSaving] = useState(false)
  const [paymentMonth, setPaymentMonth] = useState(() => new Date().toISOString().slice(0, 7))
  const [wageForm, setWageForm] = useState({ employee_id: '', hourly_rate: '', night_allowance_rate: '', uif_employee: '0.01', uif_employer: '0.01', tax_rate: '0', pay_frequency: 'monthly', bank_name: '', bank_account: '', bank_branch: '', id_number: '' })

  useEffect(() => { if (ctxReady && STORE_ID) loadAll() }, [ctxReady, STORE_ID])

  async function loadAll() {
    setLoading(true)
    const [empRes, wageRes, periodRes, runRes, advRes, savRes] = await Promise.all([
      supabase.from('employees').select('id, full_name, role, hourly_rate, night_allowance_rate, pay_frequency, id_number').eq('store_id', STORE_ID).eq('is_active', true).order('full_name'),
      supabase.from('employee_wages').select('*').eq('store_id', STORE_ID),
      supabase.from('payroll_periods').select('*').eq('store_id', STORE_ID).order('period_start', { ascending: false }),
      supabase.from('payroll_runs').select('*').eq('store_id', STORE_ID),
      supabase.from('employee_advances').select('*').eq('store_id', STORE_ID).order('advance_date', { ascending: false }),
      supabase.from('employee_savings').select('*').eq('store_id', STORE_ID),
    ])
    setEmployees(empRes.data || [])
    setWages(wageRes.data || [])
    setPeriods(periodRes.data || [])
    setRuns(runRes.data || [])
    setAdvances(advRes.data || [])
    setSavings(savRes.data || [])
    if (periodRes.data?.length) setSelectedPeriod(periodRes.data[0])
    setLoading(false)
  }

  async function createPeriod() {
    if (!periodForm.period_start || !periodForm.period_end) return
    setSaving(true)
    const { data } = await supabase.from('payroll_periods').insert({ store_id: STORE_ID, ...periodForm, status: 'open' }).select().single()
    if (data) { setSelectedPeriod(data); setShowNewPeriod(false); setPeriodForm({ period_start: '', period_end: '', pay_frequency: 'monthly' }) }
    await loadAll()
    setSaving(false)
  }

  async function calculatePayroll() {
    if (!selectedPeriod) return
    setCalculating(true)

    // Fetch public holidays for the period once (shared across all employees)
    const { data: holidays } = await supabase
      .from('public_holidays')
      .select('holiday_date')
      .gte('holiday_date', selectedPeriod.period_start)
      .lte('holiday_date', selectedPeriod.period_end)
    const holidaySet = new Set((holidays || []).map((h: any) => h.holiday_date))

    for (const emp of employees) {
      const wage = wages.find(w => w.employee_id === emp.id)
      if (!wage) continue

      const { data: att } = await supabase
        .from('attendance')
        .select('work_date, hours_worked, clock_in, clock_out')
        .eq('store_id', STORE_ID)
        .eq('employee_id', emp.id)
        .gte('work_date', selectedPeriod.period_start)
        .lte('work_date', selectedPeriod.period_end)
        .not('clock_out', 'is', null)

      // Break hours into normal / Sunday / public holiday / night — same logic as the payslip breakdown
      let normalH = 0, sunH = 0, holH = 0, nightH = 0
      for (const r of (att || [])) {
        const dow = new Date(r.work_date + 'T00:00:00').getDay()
        const h = r.hours_worked || 0
        if (holidaySet.has(r.work_date)) holH += h
        else if (dow === 0) sunH += h
        else normalH += h
        // Night allowance: actual overlap with 18:00–06:00 SAST window (capped 2h/shift)
        if (r.clock_in && r.clock_out) {
          const toTs = (s: string) => {
            // Handle "2026-09-30 13:00:00+00" (space) or ISO with T; ensure +HH → +HH:00
            return new Date(s.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'))
          }
          const inTs = toTs(r.clock_in)
          const outTs = toTs(r.clock_out)
          if (!isNaN(inTs.getTime()) && !isNaN(outTs.getTime()) && outTs > inTs) {
            const SAST_MS = 2 * 3600 * 1000 // UTC+2
            const STEP_MS = 5 * 60 * 1000   // 5-min steps
            let overlapH = 0
            for (let t = inTs.getTime(); t < outTs.getTime(); t += STEP_MS) {
              const stepEnd = Math.min(t + STEP_MS, outTs.getTime())
              const midSAST = new Date((t + stepEnd) / 2 + SAST_MS)
              const hh = midSAST.getUTCHours()
              if (hh >= 18 || hh < 6) overlapH += (stepEnd - t) / 3600000
            }
            nightH += Math.min(overlapH, 2)
          }
        }
      }

      const rate = wage.hourly_rate
      const hours = normalH + sunH + holH
      const gross = (normalH * rate) + (sunH * rate * 1.5) + (holH * rate * 2) + (nightH * 0.5)
      const uif_emp = gross * wage.uif_employee
      const uif_emr = gross * wage.uif_employer
      const paye = gross * wage.tax_rate

      // Deduct: (1) outstanding advances taken on/before period end, plus
      // (2) direct cash/bank payments (is_payment=true) linked to this period
      const empAdvances = advances.filter(a =>
        a.employee_id === emp.id &&
        a.deduct_from_wages === true &&
        (
          (a.repayment_status === 'outstanding' && a.advance_date <= selectedPeriod.period_end) ||
          (a.is_payment === true && a.payroll_period_id === selectedPeriod.id)
        )
      )
      const advTotal = empAdvances.reduce((sum, a) => sum + a.amount, 0)
      const empSaving = savings.find(s => s.employee_id === emp.id)
      const savingsAmt = empSaving?.deduction_per_payroll || 0
      const net = gross - uif_emp - paye - advTotal - savingsAmt

      const breakdown = { normal_hours: normalH, sunday_hours: sunH, holiday_hours: holH, night_hours: nightH }
      const existing = runs.find(r => r.payroll_period_id === selectedPeriod.id && r.employee_id === emp.id)
      if (existing) {
        await supabase.from('payroll_runs').update({
          hours_worked: hours, hourly_rate: wage.hourly_rate, gross_pay: gross,
          uif_employee: uif_emp, uif_employer: uif_emr, paye_tax: paye,
          advances_deducted: advTotal, savings_deducted: savingsAmt, net_pay: net,
          ...breakdown,
        }).eq('id', existing.id)
      } else {
        await supabase.from('payroll_runs').insert({
          payroll_period_id: selectedPeriod.id, employee_id: emp.id, store_id: STORE_ID,
          hours_worked: hours, hourly_rate: wage.hourly_rate, gross_pay: gross,
          uif_employee: uif_emp, uif_employer: uif_emr, paye_tax: paye,
          advances_deducted: advTotal, savings_deducted: savingsAmt, net_pay: net, status: 'draft',
          ...breakdown,
        })
      }

      // NOTE: advances are NOT marked paid here — only when "Mark as Paid" is clicked
      // This allows re-calculation without incorrectly settling advances
    }
    await loadAll()
    setCalculating(false)
  }

  async function approvePeriod() {
    if (!selectedPeriod) return
    await supabase.from('payroll_periods').update({ status: 'approved', approved_at: new Date().toISOString() }).eq('id', selectedPeriod.id)
    await supabase.from('payroll_runs').update({ status: 'approved' }).eq('payroll_period_id', selectedPeriod.id)
    await loadAll()
  }

  async function markPaid() {
    if (!selectedPeriod) return
    // Step 1: mark period and runs as paid
    await supabase.from('payroll_periods').update({ status: 'paid', paid_at: new Date().toISOString() }).eq('id', selectedPeriod.id)
    await supabase.from('payroll_runs').update({ status: 'paid' }).eq('payroll_period_id', selectedPeriod.id)

    // Step 1b: write each employee's payment to wage_payments so the attendance-page payslip
    // always reflects the exact figures the wages page calculated (same gross/UIF/net).
    const paidPeriodMonth = selectedPeriod.period_start.substring(0, 7) // YYYY-MM
    const todayStr = new Date().toISOString().split('T')[0]
    const runsToRecord = runs.filter(r => r.payroll_period_id === selectedPeriod.id)
    for (const run of runsToRecord) {
      await supabase.from('wage_payments').upsert({
        store_id: STORE_ID,
        employee_id: run.employee_id,
        period: paidPeriodMonth,
        paid_date: todayStr,
        gross_pay: run.gross_pay,
        uif_employee: run.uif_employee,
        uif_employer: run.uif_employer,
        advances_deducted: run.advances_deducted,
        net_pay: run.net_pay,
        payment_method: 'wages_page',
      }, { onConflict: 'employee_id,period' })
    }

    // Step 2: NOW mark deducted advances as paid (only on actual payment, not on calculate)
    const runsForPeriod = runs.filter(r => r.payroll_period_id === selectedPeriod.id && r.advances_deducted > 0)
    for (const run of runsForPeriod) {
      const empAdvances = advances.filter(a =>
        a.employee_id === run.employee_id &&
        a.repayment_status === 'outstanding' &&
        a.deduct_from_wages === true
      )
      for (const adv of empAdvances) {
        await supabase.from('employee_advances').update({
          repayment_status: 'paid',
          payroll_period_id: selectedPeriod.id,
        }).eq('id', adv.id)
      }
    }

    // Step 3: Update savings balances and record ledger entries
    const savingsRuns = runs.filter(r => r.payroll_period_id === selectedPeriod.id && (r.savings_deducted || 0) > 0)
    for (const run of savingsRuns) {
      const empSaving = savings.find(s => s.employee_id === run.employee_id)
      if (empSaving) {
        const newBalance = empSaving.balance + (run.savings_deducted || 0)
        await supabase.from('employee_savings').update({ balance: newBalance, updated_at: new Date().toISOString() }).eq('id', empSaving.id)
        await supabase.from('employee_savings_ledger').insert({
          employee_id: run.employee_id, store_id: STORE_ID,
          amount: run.savings_deducted, transaction_type: 'payroll_deduction',
          payroll_period_id: selectedPeriod.id,
          notes: `Payroll deduction for ${selectedPeriod.period_start} – ${selectedPeriod.period_end}`,
        })
      }
    }
    await loadAll()
  }

  async function saveAdvance() {
    if (!advanceForm.employee_id || !advanceForm.amount) return
    setSaving(true)
    await supabase.from('employee_advances').insert({
      store_id: STORE_ID,
      employee_id: advanceForm.employee_id,
      amount: parseFloat(advanceForm.amount),
      reason: advanceForm.reason || null,
      advance_date: advanceForm.advance_date,
      repayment_status: 'outstanding',
      deduct_from_wages: true,
    })
    setAdvanceForm({ employee_id: '', amount: '', reason: '', advance_date: new Date().toISOString().split('T')[0] })
    setShowAdvanceModal(false)
    await loadAll()
    setSaving(false)
  }

  async function saveDirectPayment() {
    if (!paymentForm.employee_id || !paymentForm.amount) return
    setPaymentSaving(true)
    await supabase.from('employee_advances').insert({
      store_id: STORE_ID,
      employee_id: paymentForm.employee_id,
      amount: parseFloat(paymentForm.amount),
      reason: paymentForm.reason || (paymentForm.method === 'cash' ? 'Cash payment' : 'Bank transfer payment'),
      advance_date: paymentForm.payment_date,
      repayment_status: 'outstanding',
      deduct_from_wages: true,
      is_payment: true,
    })
    setShowPaymentModal(false)
    setPaymentForm({ employee_id: '', amount: '', reason: '', payment_date: new Date().toISOString().split('T')[0], method: 'cash' })
    setPaymentMonth(paymentForm.payment_date.slice(0, 7))
    await loadAll()
    setPaymentSaving(false)
  }

  async function saveWage() {
    if (!wageForm.employee_id || !wageForm.hourly_rate) return
    setSaving(true)
    const hourlyRate = parseFloat(wageForm.hourly_rate)
    const nightRate = parseFloat(wageForm.night_allowance_rate) || 0
    const existing = wages.find(w => w.employee_id === wageForm.employee_id)
    const payload = {
      store_id: STORE_ID, employee_id: wageForm.employee_id,
      hourly_rate: hourlyRate,
      uif_employee: parseFloat(wageForm.uif_employee),
      uif_employer: parseFloat(wageForm.uif_employer),
      tax_rate: parseFloat(wageForm.tax_rate),
      pay_frequency: wageForm.pay_frequency,
      bank_name: wageForm.bank_name || null,
      bank_account: wageForm.bank_account || null,
      bank_branch: wageForm.bank_branch || null,
      id_number: wageForm.id_number || null,
    }
    if (existing) await supabase.from('employee_wages').update(payload).eq('id', existing.id)
    else await supabase.from('employee_wages').insert(payload)

    // Sync hourly_rate AND night_allowance_rate to employees table
    // so Time & Attendance payroll register always has the correct rates
    await supabase.from('employees').update({
      hourly_rate: hourlyRate,
      night_allowance_rate: nightRate || null,
      pay_frequency: wageForm.pay_frequency,
    }).eq('id', wageForm.employee_id)

    setShowWageModal(false)
    setWageForm({ employee_id: '', hourly_rate: '', night_allowance_rate: '', uif_employee: '0.01', uif_employer: '0.01', tax_rate: '0', pay_frequency: 'monthly', bank_name: '', bank_account: '', bank_branch: '', id_number: '' })
    await loadAll()
    setSaving(false)
  }

  async function upsertSavings(employeeId: string, deductionPerPayroll: number) {
    const existing = savings.find(s => s.employee_id === employeeId)
    if (existing) {
      await supabase.from('employee_savings').update({ deduction_per_payroll: deductionPerPayroll, updated_at: new Date().toISOString() }).eq('id', existing.id)
    } else {
      await supabase.from('employee_savings').insert({ employee_id: employeeId, store_id: STORE_ID, deduction_per_payroll: deductionPerPayroll, balance: 0 })
    }
    setSavingsEditId(null); setSavingsInput('')
    await loadAll()
  }

  async function withdrawSavings(employeeId: string, amount: number, date: string, notes: string) {
    const empSaving = savings.find(s => s.employee_id === employeeId)
    if (!empSaving || amount <= 0 || amount > empSaving.balance) return
    await supabase.from('employee_savings').update({ balance: empSaving.balance - amount, updated_at: new Date().toISOString() }).eq('id', empSaving.id)
    await supabase.from('employee_savings_ledger').insert({
      employee_id: employeeId, store_id: STORE_ID,
      amount: -amount, transaction_type: 'withdrawal',
      notes: notes || null,
      created_at: date ? `${date}T00:00:00.000Z` : undefined,
    })
    setWithdrawId(null); setWithdrawInput(''); setWithdrawDate(new Date().toISOString().split('T')[0]); setWithdrawNotes('')
    await loadAll()
  }

  async function loadLedger(employeeId: string) {
    setLedgerLoading(true)
    const { data } = await supabase
      .from('employee_savings_ledger')
      .select('*')
      .eq('employee_id', employeeId)
      .eq('store_id', STORE_ID)
      .order('created_at', { ascending: false })
    setLedger(data || [])
    setLedgerLoading(false)
  }

  const periodRuns = runs.filter(r => r.payroll_period_id === selectedPeriod?.id)
  const totalGross = periodRuns.reduce((s, r) => s + r.gross_pay, 0)
  const totalNet = periodRuns.reduce((s, r) => s + r.net_pay, 0)
  const totalUIF = periodRuns.reduce((s, r) => s + r.uif_employee + r.uif_employer, 0)
  const totalAdvances = periodRuns.reduce((s, r) => s + (r.advances_deducted || 0), 0)
  const totalSavings = periodRuns.reduce((s, r) => s + (r.savings_deducted || 0), 0)
  const directPaymentsThisPeriod = selectedPeriod ? advances.filter(a =>
    a.is_payment === true &&
    a.advance_date >= selectedPeriod.period_start &&
    a.advance_date <= selectedPeriod.period_end
  ) : []
  const totalDirectPayments = directPaymentsThisPeriod.reduce((s, a) => s + a.amount, 0)
  const totalWageCost = totalGross + totalDirectPayments
  const unpaidAdvances = advances.filter(a => a.repayment_status === 'outstanding' && a.deduct_from_wages && !a.is_payment)
  const sc = (s: string) => s === 'paid' ? { bg: '#dcfce7', color: '#166534' } : s === 'approved' ? { bg: '#dbeafe', color: '#1e40af' } : { bg: '#f3f4f6', color: '#6b7280' }

  return (
    <div style={{ minHeight: '100vh', background: '#f0f4f0' }}>
      <header style={{ background: 'linear-gradient(135deg, #0a1f12 0%, #1a5c38 100%)', position: 'sticky', top: 0, zIndex: 10, padding: '0 40px' }}>
        <div style={{ maxWidth: '1200px', margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: '72px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{ width: '40px', height: '40px', borderRadius: '12px', background: 'rgba(255,255,255,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none"><path d="M3 10L8 15L17 6" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
            </div>
            <div>
              <div style={{ fontWeight: '800', fontSize: '16px', color: 'white' }}>CompliTrack</div>
              <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.55)' }}>Wages & Payroll</div>
            </div>
          </div>
          <button onClick={() => router.push('/dashboard')} style={{ padding: '8px 16px', border: '1.5px solid rgba(255,255,255,0.4)', borderRadius: '10px', fontSize: '13px', fontWeight: '700', color: 'white', background: 'rgba(255,255,255,0.15)', cursor: 'pointer' }}>← Dashboard</button>
        </div>
      </header>

      <div style={{ background: 'linear-gradient(135deg, #0a1f12 0%, #1a5c38 100%)', padding: '40px 40px 100px' }}>
        <div style={{ maxWidth: '1200px', margin: '0 auto' }}>
          <h1 style={{ fontSize: '32px', fontWeight: '800', color: 'white', margin: '0 0 6px', letterSpacing: '-0.5px' }}>Wages & Payroll 💰</h1>
          <p style={{ fontSize: '15px', color: 'rgba(255,255,255,0.6)', margin: 0 }}>Manage employee wages, advances and payroll settings</p>
        </div>
      </div>

      <main style={{ maxWidth: '1200px', margin: '-60px auto 0', padding: '0 40px 60px', position: 'relative', zIndex: 1 }}>
        <div style={{ background: 'white', borderRadius: '16px', padding: '6px', display: 'inline-flex', gap: '4px', marginBottom: '24px', boxShadow: '0 2px 8px rgba(0,0,0,0.06)' }}>
          {(['payroll', 'payments', 'advances', 'savings', 'settings'] as const).map(t => (
            <button key={t} onClick={() => setTab(t)} style={TAB_STYLE(tab === t)}>
              {t === 'payroll' ? '📊 Payroll' : t === 'payments' ? '💸 Payments' : t === 'advances' ? '💵 Advances' : t === 'savings' ? '🐷 Savings' : '⚙️ Settings'}
            </button>
          ))}
        </div>

        {loading ? <div style={{ textAlign: 'center', padding: '60px', color: '#9ca3af' }}>Loading...</div> : (<>

          {/* PAYROLL TAB */}
          {tab === 'payroll' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <div style={{ background: 'white', borderRadius: '20px', border: '1.5px solid #eef2ee', padding: '20px 24px', boxShadow: '0 2px 8px rgba(0,0,0,0.04)', display: 'flex', alignItems: 'center', gap: '16px', flexWrap: 'wrap' as const }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: '12px', fontWeight: '700', color: '#9ca3af', textTransform: 'uppercase' as const, letterSpacing: '0.5px', marginBottom: '6px' }}>Pay Period</div>
                  <select value={selectedPeriod?.id || ''} onChange={e => setSelectedPeriod(periods.find(p => p.id === e.target.value) || null)} style={{ border: '1.5px solid #e5e7eb', borderRadius: '10px', padding: '8px 12px', fontSize: '14px', fontWeight: '700', outline: 'none', background: 'white', minWidth: '280px' }}>
                    {periods.length === 0 && <option value="">No periods yet — create one</option>}
                    {periods.map(p => <option key={p.id} value={p.id}>{new Date(p.period_start).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' })} – {new Date(p.period_end).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' })} ({p.status})</option>)}
                  </select>
                </div>
                {selectedPeriod && <span style={{ fontSize: '12px', fontWeight: '700', padding: '4px 12px', borderRadius: '100px', background: sc(selectedPeriod.status).bg, color: sc(selectedPeriod.status).color }}>{selectedPeriod.status.toUpperCase()}</span>}
                <button onClick={() => setShowNewPeriod(true)} style={{ padding: '10px 18px', background: '#1a5c38', color: 'white', border: 'none', borderRadius: '10px', fontSize: '13px', fontWeight: '800', cursor: 'pointer' }}>+ New Period</button>
              </div>

              {selectedPeriod && (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '16px' }}>
                    {[
                      { label: 'Total Gross Pay', value: formatCurrency(totalGross), color: '#111', border: '#eef2ee' },
                      { label: 'Total UIF', value: formatCurrency(totalUIF), color: '#d97706', border: '#fde68a' },
                      { label: 'Total Net Pay', value: formatCurrency(totalNet), color: '#1a5c38', border: '#bbf7d0' },
                    ].map((k, i) => (
                      <div key={i} style={{ background: 'white', borderRadius: '20px', border: `1.5px solid ${k.border}`, padding: '24px', textAlign: 'center', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                        <div style={{ fontSize: '24px', fontWeight: '800', color: k.color }}>{k.value}</div>
                        <div style={{ fontSize: '13px', color: '#9ca3af', marginTop: '4px' }}>{k.label}</div>
                      </div>
                    ))}
                  </div>
                  {totalDirectPayments > 0 && (
                    <div style={{ background: 'white', borderRadius: '16px', border: '1.5px solid #d1fae5', padding: '16px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <div style={{ width: '36px', height: '36px', borderRadius: '10px', background: '#d1fae5', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '18px' }}>💸</div>
                        <div>
                          <div style={{ fontWeight: '700', fontSize: '14px', color: '#065f46' }}>Direct Payments This Period</div>
                          <div style={{ fontSize: '12px', color: '#059669' }}>{directPaymentsThisPeriod.length} payment{directPaymentsThisPeriod.length !== 1 ? 's' : ''} already paid out — deducted from net pay at payroll</div>
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: '20px', fontWeight: '900', color: '#065f46' }}>{formatCurrency(totalDirectPayments)}</div>
                        <div style={{ fontSize: '11px', color: '#6b7280', marginTop: '2px' }}>Total wage spend: <strong style={{ color: '#111' }}>{formatCurrency(totalWageCost)}</strong></div>
                      </div>
                    </div>
                  )}
                </>
              )}

              {selectedPeriod && selectedPeriod.status === 'open' && (
                <div style={{ display: 'flex', gap: '12px' }}>
                  <button onClick={calculatePayroll} disabled={calculating} style={{ padding: '12px 24px', background: calculating ? '#d1d5db' : '#1a5c38', color: 'white', border: 'none', borderRadius: '12px', fontSize: '14px', fontWeight: '800', cursor: calculating ? 'not-allowed' : 'pointer' }}>
                    {calculating ? '⏳ Calculating...' : '⚡ Calculate from Attendance'}
                  </button>
                  {periodRuns.length > 0 && (
                    <button onClick={approvePeriod} style={{ padding: '12px 24px', background: '#1d4ed8', color: 'white', border: 'none', borderRadius: '12px', fontSize: '14px', fontWeight: '800', cursor: 'pointer' }}>✓ Approve Payroll</button>
                  )}
                </div>
              )}
              {selectedPeriod && selectedPeriod.status === 'approved' && (
                <button onClick={markPaid} style={{ padding: '12px 24px', background: '#16a34a', color: 'white', border: 'none', borderRadius: '12px', fontSize: '14px', fontWeight: '800', cursor: 'pointer', width: 'fit-content' }}>💳 Mark as Paid</button>
              )}

              {selectedPeriod && periodRuns.length > 0 && (
                <div style={{ background: 'white', borderRadius: '20px', border: '1.5px solid #eef2ee', overflow: 'hidden', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                  <div style={{ padding: '16px 24px', borderBottom: '1px solid #f3f4f6', fontWeight: '800', fontSize: '15px', color: '#111' }}>Employee Breakdown</div>
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                      <thead>
                        <tr style={{ background: '#f9fafb' }}>
                          {['Employee', 'Hours', 'Rate', 'Gross', 'UIF', 'PAYE', 'Advances', 'Savings', 'Net Pay', 'Status', ''].map(h => (
                            <th key={h} style={{ padding: '12px 16px', textAlign: 'left', fontSize: '11px', fontWeight: '700', color: '#9ca3af', textTransform: 'uppercase' as const, letterSpacing: '0.5px', whiteSpace: 'nowrap' as const }}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {periodRuns.filter(run => employees.some(e => e.id === run.employee_id)).map(run => {
                          const emp = employees.find(e => e.id === run.employee_id)
                          const s = sc(run.status)
                          return (
                            <tr key={run.id} style={{ borderTop: '1px solid #f3f4f6' }}>
                              <td style={{ padding: '14px 16px' }}>
                                <div style={{ fontWeight: '700', fontSize: '14px', color: '#111' }}>{emp?.full_name || '—'}</div>
                                <div style={{ fontSize: '12px', color: '#9ca3af' }}>{emp?.role}</div>
                              </td>
                              <td style={{ padding: '10px 16px' }}>
                                <div style={{ fontSize: '14px', fontWeight: '700', color: '#111' }}>{formatHours(run.hours_worked)}</div>
                                {((run.sunday_hours || 0) > 0 || (run.holiday_hours || 0) > 0 || (run.night_hours || 0) > 0) && (
                                  <div style={{ marginTop: '4px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                    {(run.normal_hours || 0) > 0 && <div style={{ fontSize: '11px', color: '#6b7280' }}>📋 {formatHours(run.normal_hours || 0)} normal</div>}
                                    {(run.sunday_hours || 0) > 0 && <div style={{ fontSize: '11px', color: '#7c3aed', fontWeight: '600' }}>☀ {formatHours(run.sunday_hours || 0)} Sun 1.5×</div>}
                                    {(run.holiday_hours || 0) > 0 && <div style={{ fontSize: '11px', color: '#dc2626', fontWeight: '600' }}>🎉 {formatHours(run.holiday_hours || 0)} holiday 2×</div>}
                                    {(run.night_hours || 0) > 0 && <div style={{ fontSize: '11px', color: '#1d4ed8', fontWeight: '600' }}>🌙 {formatHours(run.night_hours || 0)} night +R0.50</div>}
                                  </div>
                                )}
                              </td>
                              <td style={{ padding: '14px 16px', fontSize: '14px', color: '#374151' }}>R {run.hourly_rate.toFixed(2)}/h</td>
                              <td style={{ padding: '14px 16px', fontSize: '14px', color: '#111', fontWeight: '700' }}>{formatCurrency(run.gross_pay)}</td>
                              <td style={{ padding: '14px 16px', fontSize: '14px', color: '#d97706' }}>{formatCurrency(run.uif_employee)}</td>
                              <td style={{ padding: '14px 16px', fontSize: '14px', color: '#dc2626' }}>{formatCurrency(run.paye_tax)}</td>
                              <td style={{ padding: '14px 16px', fontSize: '14px', color: '#7c3aed' }}>{formatCurrency(run.advances_deducted)}</td>
                              <td style={{ padding: '14px 16px', fontSize: '14px', color: '#0891b2' }}>{formatCurrency(run.savings_deducted || 0)}</td>
                              <td style={{ padding: '14px 16px', fontSize: '15px', color: '#1a5c38', fontWeight: '800' }}>{formatCurrency(run.net_pay)}</td>
                              <td style={{ padding: '14px 16px' }}><span style={{ fontSize: '11px', fontWeight: '700', padding: '3px 10px', borderRadius: '100px', background: s.bg, color: s.color }}>{run.status}</span></td>
                              <td style={{ padding: '14px 16px' }}><button onClick={async () => {
                              setShowSlip(run)
                              setSlipBreakdown(null)
                              // Fetch attendance for Sunday/Holiday/Night breakdown
                              if (!selectedPeriod) return
                              const { data: att } = await supabase.from('attendance')
                                .select('work_date, hours_worked, clock_in, clock_out')
                                .eq('employee_id', run.employee_id)
                                .gte('work_date', selectedPeriod.period_start)
                                .lte('work_date', selectedPeriod.period_end)
                                .not('clock_out', 'is', null)
                              const { data: holidays } = await supabase.from('public_holidays')
                                .select('holiday_date')
                                .gte('holiday_date', selectedPeriod.period_start)
                                .lte('holiday_date', selectedPeriod.period_end)
                              const holidaySet = new Set((holidays || []).map((h: any) => h.holiday_date))
                              const nightStart = 18
                              let normalH = 0, sunH = 0, holH = 0, nightH = 0, otH = 0
                              for (const r of (att || [])) {
                                const dow = new Date(r.work_date + 'T00:00:00').getDay()
                                const h = r.hours_worked || 0
                                if (holidaySet.has(r.work_date)) holH += h
                                else if (dow === 0) sunH += h
                                else normalH += h
                                // Night hours
                                if (r.clock_in && r.clock_out) {
                                  const inH = parseInt(r.clock_in.split('T')[1]?.split(':')[0] || r.clock_in.split(':')[0] || '0')
                                  if (inH >= nightStart || inH < 6) nightH += Math.min(h, 2)
                                }
                              }
                              const rate = run.hourly_rate || 0
                              const sunMult = 1.5, holMult = 2, nightRate = 0.5
                              setSlipBreakdown({
                                normalHours: normalH, normalPay: normalH * rate,
                                sundayHours: sunH, sundayPay: sunH * rate * sunMult,
                                holidayHours: holH, holidayPay: holH * rate * holMult,
                                nightHours: nightH, nightPay: nightH * nightRate,
                                overtimeHours: 0, overtimePay: 0,
                              })
                            }} style={{ fontSize: '12px', color: '#1d4ed8', background: '#eff6ff', border: 'none', borderRadius: '8px', padding: '5px 10px', cursor: 'pointer', fontWeight: '600' }}>Slip</button></td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {selectedPeriod && periodRuns.length === 0 && (
                <div style={{ background: 'white', borderRadius: '20px', border: '1.5px solid #eef2ee', padding: '48px', textAlign: 'center', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                  <div style={{ fontSize: '48px', marginBottom: '12px' }}>⚡</div>
                  <div style={{ fontSize: '16px', fontWeight: '700', color: '#111', marginBottom: '6px' }}>No payroll calculated yet</div>
                  <div style={{ fontSize: '13px', color: '#9ca3af' }}>Click &quot;Calculate from Attendance&quot; to pull hours and compute wages</div>
                </div>
              )}
            </div>
          )}

          {/* ADVANCES TAB */}
          {tab === 'advances' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontSize: '18px', fontWeight: '800', color: '#111' }}>Wage Advances</div>
                  <div style={{ fontSize: '13px', color: '#9ca3af', marginTop: '2px' }}>Advances marked &quot;deduct from wages&quot; are automatically deducted on next payroll run. This includes advances logged in Cash Up.</div>
                </div>
                <button onClick={() => setShowAdvanceModal(true)} style={{ padding: '10px 20px', background: '#1a5c38', color: 'white', border: 'none', borderRadius: '10px', fontSize: '13px', fontWeight: '800', cursor: 'pointer' }}>+ Log Advance</button>
              </div>

              {unpaidAdvances.length > 0 && (
                <div style={{ background: 'white', border: '1.5px solid #fde68a', borderRadius: '16px', padding: '16px 24px', display: 'flex', alignItems: 'center', gap: '14px', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                  <div style={{ width: '38px', height: '38px', borderRadius: '10px', background: '#fef3c7', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '18px', flexShrink: 0 }}>💵</div>
                  <div>
                    <div style={{ fontWeight: '700', color: '#92400e', fontSize: '14px' }}>{unpaidAdvances.length} outstanding advance{unpaidAdvances.length > 1 ? 's' : ''} pending deduction</div>
                    <div style={{ fontSize: '12px', color: '#b45309' }}>Total: {formatCurrency(unpaidAdvances.reduce((s, a) => s + a.amount, 0))} — will be deducted on next payroll run</div>
                  </div>
                </div>
              )}

              <div style={{ background: 'white', borderRadius: '20px', border: '1.5px solid #eef2ee', overflow: 'hidden', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                  <div style={{ fontWeight: 700, color: '#374151', fontSize: 14 }}>
                    {advances.filter(a => !a.is_payment && a.advance_date?.replace(/\//g, '-').slice(0,7) === advanceMonth).length} advance(s) in {new Date(advanceMonth + '-01').toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' })}
                  </div>
                  <input type="month" value={advanceMonth} onChange={e => setAdvanceMonth(e.target.value)}
                    style={{ padding: '6px 12px', border: '1.5px solid #e5e7eb', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer', background: '#f9fafb' }} />
                </div>

                {advances.filter(a => a.repayment_status === 'paid').length > 0 && (
                  <div style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 10, padding: 12, marginBottom: 16, fontSize: 13, color: '#92400e' }}>
                    <strong>⚠ Incorrectly settled advances?</strong> If advances were marked paid by a calculate run (not by actual payment), use the Revert button below to reset them to Outstanding.
                  </div>
                )}
                {advances.length === 0 ? (
                  <div style={{ padding: '48px', textAlign: 'center', color: '#9ca3af' }}>No advances logged yet</div>
                ) : (
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ background: '#f9fafb' }}>
                        {['Employee', 'Amount', 'Date', 'Reason', 'Deduct from Wages', 'Status'].map(h => (
                          <th key={h} style={{ padding: '12px 20px', textAlign: 'left', fontSize: '11px', fontWeight: '700', color: '#9ca3af', textTransform: 'uppercase' as const, letterSpacing: '0.5px' }}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {advances.filter(adv => !adv.is_payment && adv.advance_date?.replace(/\//g, '-').slice(0,7) === advanceMonth).map(adv => {
                        const emp = employees.find(e => e.id === adv.employee_id)
                        return (
                          <tr key={adv.id} style={{ borderTop: '1px solid #f3f4f6' }}>
                            <td style={{ padding: '14px 20px', fontWeight: '700', fontSize: '14px', color: '#111' }}>{emp?.full_name || '—'}</td>
                            <td style={{ padding: '14px 20px', fontWeight: '800', fontSize: '15px', color: '#dc2626' }}>{formatCurrency(adv.amount)}</td>
                            <td style={{ padding: '14px 20px', fontSize: '13px', color: '#6b7280' }}>{new Date(adv.advance_date).toLocaleDateString('en-ZA')}</td>
                            <td style={{ padding: '14px 20px', fontSize: '13px', color: '#374151' }}>{adv.reason || '—'}</td>
                            <td style={{ padding: '14px 20px' }}>
                              <span style={{ fontSize: '11px', fontWeight: '700', padding: '3px 10px', borderRadius: '100px', background: adv.deduct_from_wages ? '#dcfce7' : '#fef2f2', color: adv.deduct_from_wages ? '#166534' : '#dc2626' }}>
                                {adv.deduct_from_wages ? '✓ Yes' : 'No'}
                              </span>
                              {!adv.deduct_from_wages && adv.repayment_status === 'outstanding' && (
                                <button onClick={async () => { await supabase.from('employee_advances').update({ deduct_from_wages: true }).eq('id', adv.id); await loadAll() }} style={{ fontSize: '11px', fontWeight: '700', color: '#166534', background: '#dcfce7', border: '1px solid #bbf7d0', borderRadius: '6px', padding: '2px 8px', cursor: 'pointer', marginLeft: '6px' }}>Enable</button>
                              )}
                            </td>
                            <td style={{ padding: '14px 20px' }}>
                              <span style={{ fontSize: '11px', fontWeight: '700', padding: '3px 10px', borderRadius: '100px', background: adv.repayment_status === 'paid' ? '#dcfce7' : '#fef3c7', color: adv.repayment_status === 'paid' ? '#166634' : '#92400e' }}>
                                {adv.repayment_status === 'paid' ? 'Deducted' : 'Outstanding'}
                              </span>
                              {adv.repayment_status === 'paid' && (
                                <button onClick={async () => { if (!confirm('Revert to Outstanding?')) return; await supabase.from('employee_advances').update({ repayment_status: 'outstanding', payroll_period_id: null }).eq('id', adv.id); await loadAll() }} style={{ fontSize: '11px', fontWeight: '700', color: '#d97706', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: '6px', padding: '2px 8px', cursor: 'pointer', marginLeft: '6px' }}>↩ Revert</button>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {/* SLIPS TAB */}

          {/* PAYMENTS TAB */}
          {tab === 'payments' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap' as const, gap: '12px' }}>
                <div>
                  <div style={{ fontSize: '18px', fontWeight: '800', color: '#111' }}>Direct & Cash Payments</div>
                  <div style={{ fontSize: '13px', color: '#6b7280', marginTop: '2px' }}>Record payments made directly to workers during the month — these count toward your monthly wage total and will be deducted from their next payroll run.</div>
                </div>
                <button onClick={() => setShowPaymentModal(true)} style={{ padding: '10px 20px', background: '#059669', color: 'white', border: 'none', borderRadius: '10px', fontSize: '13px', fontWeight: '800', cursor: 'pointer', flexShrink: 0 }}>💸 Log Payment</button>
              </div>

              <div style={{ background: '#f0fdf4', border: '1.5px solid #bbf7d0', borderRadius: '14px', padding: '14px 20px', fontSize: '13px', color: '#065f46', fontWeight: '600' }}>
                💡 <strong>How it works:</strong> When you pay a casual worker or any staff member directly (cash or bank transfer) during the month, log it here. The payment will be recorded as a wage expense and automatically deducted from their next payroll run so they don&apos;t get paid twice.
              </div>

              <div style={{ background: 'white', borderRadius: '20px', border: '1.5px solid #eef2ee', overflow: 'hidden', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                <div style={{ padding: '16px 24px', borderBottom: '1px solid #f3f4f6', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ fontWeight: '700', fontSize: '15px', color: '#111' }}>
                    {advances.filter(a => a.is_payment && a.advance_date?.slice(0,7) === paymentMonth).length} payment(s) in {new Date(paymentMonth + '-01').toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' })}
                    {advances.filter(a => a.is_payment && a.advance_date?.slice(0,7) === paymentMonth).length > 0 && (
                      <span style={{ marginLeft: 12, fontSize: '14px', color: '#059669', fontWeight: '900' }}>
                        Total: {formatCurrency(advances.filter(a => a.is_payment && a.advance_date?.slice(0,7) === paymentMonth).reduce((s,a)=>s+a.amount,0))}
                      </span>
                    )}
                  </div>
                  <input type="month" value={paymentMonth} onChange={e => setPaymentMonth(e.target.value)}
                    style={{ padding: '6px 12px', border: '1.5px solid #e5e7eb', borderRadius: '8px', fontSize: '13px', fontWeight: '600', cursor: 'pointer', background: '#f9fafb' }} />
                </div>
                {advances.filter(a => a.is_payment && a.advance_date?.slice(0,7) === paymentMonth).length === 0 ? (
                  <div style={{ padding: '48px', textAlign: 'center', color: '#9ca3af' }}>
                    <div style={{ fontSize: '32px', marginBottom: '12px' }}>💸</div>
                    <div style={{ fontWeight: '700', marginBottom: '4px' }}>No payments logged for this month</div>
                    <div style={{ fontSize: '12px' }}>Click &quot;Log Payment&quot; to record a cash or bank transfer payment made to a worker.</div>
                  </div>
                ) : (
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ background: '#f9fafb' }}>
                        {['Employee', 'Amount', 'Date', 'Method / Reason', 'Status'].map(h => (
                          <th key={h} style={{ padding: '12px 20px', textAlign: 'left', fontSize: '11px', fontWeight: '700', color: '#9ca3af', textTransform: 'uppercase' as const, letterSpacing: '0.5px' }}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {advances.filter(a => a.is_payment && a.advance_date?.slice(0,7) === paymentMonth).map(pmt => {
                        const emp = employees.find(e => e.id === pmt.employee_id)
                        return (
                          <tr key={pmt.id} style={{ borderTop: '1px solid #f3f4f6' }}>
                            <td style={{ padding: '14px 20px' }}>
                              <div style={{ fontWeight: '700', fontSize: '14px', color: '#111' }}>{emp?.full_name || '—'}</div>
                              <div style={{ fontSize: '12px', color: '#9ca3af' }}>{emp?.role}</div>
                            </td>
                            <td style={{ padding: '14px 20px', fontWeight: '900', fontSize: '16px', color: '#059669' }}>{formatCurrency(pmt.amount)}</td>
                            <td style={{ padding: '14px 20px', fontSize: '13px', color: '#6b7280' }}>{new Date(pmt.advance_date).toLocaleDateString('en-ZA')}</td>
                            <td style={{ padding: '14px 20px', fontSize: '13px', color: '#374151' }}>{pmt.reason || '—'}</td>
                            <td style={{ padding: '14px 20px' }}>
                              <span style={{ fontSize: '11px', fontWeight: '700', padding: '3px 10px', borderRadius: '100px', background: pmt.repayment_status === 'paid' ? '#dcfce7' : '#fef3c7', color: pmt.repayment_status === 'paid' ? '#166534' : '#92400e' }}>
                                {pmt.repayment_status === 'paid' ? '✓ Reconciled' : '⏳ Pending payroll'}
                              </span>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {/* SAVINGS TAB */}
          {tab === 'savings' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <div>
                <div style={{ fontSize: '18px', fontWeight: '800', color: '#111' }}>Employee Savings</div>
                <div style={{ fontSize: '13px', color: '#9ca3af', marginTop: '2px' }}>Set how much to deduct per payroll for each employee&apos;s savings. Savings are held by you and can be withdrawn at any time.</div>
              </div>
              {totalSavings > 0 && (
                <div style={{ background: 'white', border: '1.5px solid #a5f3fc', borderRadius: '16px', padding: '16px 24px', display: 'flex', alignItems: 'center', gap: '14px', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                  <div style={{ width: '38px', height: '38px', borderRadius: '10px', background: '#e0f2fe', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '18px', flexShrink: 0 }}>🐷</div>
                  <div>
                    <div style={{ fontWeight: '700', color: '#0e7490', fontSize: '14px' }}>Total savings held across all employees</div>
                    <div style={{ fontSize: '12px', color: '#0891b2' }}>{formatCurrency(savings.reduce((s, e) => s + e.balance, 0))} in savings balances · {formatCurrency(totalSavings)} deducted this period</div>
                  </div>
                </div>
              )}
              <div style={{ background: 'white', borderRadius: '20px', border: '1.5px solid #eef2ee', overflow: 'hidden', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ background: '#f9fafb' }}>
                      {['Employee', 'Deduction / Payroll', 'Current Balance', ''].map(h => (
                        <th key={h} style={{ padding: '12px 20px', textAlign: 'left', fontSize: '11px', fontWeight: '700', color: '#9ca3af', textTransform: 'uppercase' as const, letterSpacing: '0.5px' }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {employees.map(emp => {
                      const empSaving = savings.find(s => s.employee_id === emp.id)
                      const isEditing = savingsEditId === emp.id
                      return (
                        <tr key={emp.id} style={{ borderTop: '1px solid #f3f4f6' }}>
                          <td style={{ padding: '14px 20px' }}>
                            <div style={{ fontWeight: '700', fontSize: '14px', color: '#111' }}>{emp.full_name}</div>
                            <div style={{ fontSize: '12px', color: '#9ca3af' }}>{emp.role}</div>
                          </td>
                          <td style={{ padding: '14px 20px' }}>
                            {isEditing ? (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <input type="number" step="0.01" min="0" value={savingsInput} onChange={e => setSavingsInput(e.target.value)} placeholder="0.00" style={{ ...INPUT_STYLE, width: 110 }} />
                                <button onClick={() => upsertSavings(emp.id, parseFloat(savingsInput) || 0)} style={{ padding: '6px 14px', background: '#1a5c38', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '12px', fontWeight: '700' }}>Save</button>
                                <button onClick={() => { setSavingsEditId(null); setSavingsInput('') }} style={{ padding: '6px 10px', background: '#f3f4f6', color: '#6b7280', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '14px' }}>✕</button>
                              </div>
                            ) : (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <span style={{ fontWeight: '700', color: empSaving?.deduction_per_payroll ? '#0891b2' : '#9ca3af' }}>
                                  {empSaving?.deduction_per_payroll ? formatCurrency(empSaving.deduction_per_payroll) : 'Not set'}
                                </span>
                                <button onClick={() => { setSavingsEditId(emp.id); setSavingsInput(empSaving?.deduction_per_payroll?.toString() || '') }} style={{ fontSize: '11px', color: '#1d4ed8', background: '#eff6ff', border: 'none', borderRadius: '6px', padding: '3px 8px', cursor: 'pointer', fontWeight: '600' }}>
                                  {empSaving?.deduction_per_payroll ? 'Edit' : 'Set up'}
                                </button>
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '14px 20px' }}>
                            <span style={{ fontWeight: '800', fontSize: '15px', color: (empSaving?.balance || 0) > 0 ? '#1a5c38' : '#9ca3af' }}>
                              {formatCurrency(empSaving?.balance || 0)}
                            </span>
                          </td>
                          <td style={{ padding: '14px 20px' }}>
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' as const }}>
                              <button onClick={() => { setWithdrawId(emp.id); setWithdrawInput(''); setWithdrawDate(new Date().toISOString().split('T')[0]); setWithdrawNotes('') }} style={{ fontSize: '12px', color: '#dc2626', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', padding: '5px 12px', cursor: 'pointer', fontWeight: '700' }}>
                                Withdraw
                              </button>
                              <button onClick={() => { setHistoryId(emp.id); loadLedger(emp.id) }} style={{ fontSize: '12px', color: '#1d4ed8', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '8px', padding: '5px 12px', cursor: 'pointer', fontWeight: '700' }}>
                                History
                              </button>
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* SETTINGS TAB */}
          {tab === 'settings' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontSize: '18px', fontWeight: '800', color: '#111' }}>Employee Wage Settings</div>
                  <div style={{ fontSize: '13px', color: '#9ca3af', marginTop: '2px' }}>Set hourly rate, UIF and tax per employee</div>
                </div>
                <button onClick={() => setShowWageModal(true)} style={{ padding: '10px 20px', background: '#1a5c38', color: 'white', border: 'none', borderRadius: '10px', fontSize: '13px', fontWeight: '800', cursor: 'pointer' }}>+ Set Wage</button>
              </div>
              <div style={{ background: 'white', borderRadius: '20px', border: '1.5px solid #eef2ee', overflow: 'hidden', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ background: '#f9fafb' }}>
                      {['Employee', 'Role', 'Hourly Rate', 'Night Rate', 'UIF %', 'PAYE %', 'Pay Freq', ''].map(h => (
                        <th key={h} style={{ padding: '12px 20px', textAlign: 'left', fontSize: '11px', fontWeight: '700', color: '#9ca3af', textTransform: 'uppercase' as const, letterSpacing: '0.5px' }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {employees.map(emp => {
                      const wage = wages.find(w => w.employee_id === emp.id)
                      return (
                        <tr key={emp.id} style={{ borderTop: '1px solid #f3f4f6' }}>
                          <td style={{ padding: '14px 20px', fontWeight: '700', fontSize: '14px', color: '#111' }}>{emp.full_name}</td>
                          <td style={{ padding: '14px 20px', fontSize: '13px', color: '#6b7280' }}>{emp.role}</td>
                          <td style={{ padding: '14px 20px', fontWeight: '800', fontSize: '14px', color: '#1a5c38' }}>{wage ? `R ${wage.hourly_rate.toFixed(2)}/h` : <span style={{ color: '#d1d5db' }}>Not set</span>}</td>
                          <td style={{ padding: '14px 16px', fontSize: '14px', color: '#374151' }}>{(emp as any).night_allowance_rate ? `R ${parseFloat((emp as any).night_allowance_rate).toFixed(2)}/h` : <span style={{ color: '#d1d5db' }}>—</span>}</td>
                          <td style={{ padding: '14px 20px', fontSize: '13px', color: '#374151' }}>{wage ? `${(wage.uif_employee * 100).toFixed(1)}%` : '—'}</td>
                          <td style={{ padding: '14px 20px', fontSize: '13px', color: '#374151' }}>{wage ? `${(wage.tax_rate * 100).toFixed(1)}%` : '—'}</td>
                          <td style={{ padding: '14px 20px', fontSize: '13px', color: '#374151' }}>{wage?.pay_frequency || '—'}</td>
                          <td style={{ padding: '14px 20px' }}>
                            <button onClick={() => {
                              setWageForm({ employee_id: emp.id, hourly_rate: wage?.hourly_rate?.toString() || '', night_allowance_rate: (emp as any).night_allowance_rate?.toString() || '', uif_employee: wage?.uif_employee?.toString() || '0.01', uif_employer: wage?.uif_employer?.toString() || '0.01', tax_rate: wage?.tax_rate?.toString() || '0', pay_frequency: wage?.pay_frequency || 'monthly', bank_name: wage?.bank_name || '', bank_account: wage?.bank_account || '', bank_branch: wage?.bank_branch || '', id_number: wage?.id_number || '' })
                              setShowWageModal(true)
                            }} style={{ fontSize: '12px', color: '#1d4ed8', background: '#eff6ff', border: 'none', borderRadius: '8px', padding: '5px 10px', cursor: 'pointer', fontWeight: '600' }}>Edit</button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>)}

        <div style={{ marginTop: '48px', textAlign: 'center' }}><p style={{ fontSize: '12px', color: '#9ca3af' }}>CompliTrack © 2026 • Store Management Platform • South Africa 🇿🇦</p></div>
      </main>

      {/* New Period Modal */}
      {showNewPeriod && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: '16px' }}>
          <div style={{ background: 'white', borderRadius: '24px', width: '100%', maxWidth: '440px', boxShadow: '0 24px 60px rgba(0,0,0,0.2)' }}>
            <div style={{ padding: '24px 28px 16px', borderBottom: '1px solid #f3f4f6', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h2 style={{ fontSize: '18px', fontWeight: '800', color: '#111', margin: 0 }}>New Pay Period</h2>
              <button onClick={() => setShowNewPeriod(false)} style={{ background: '#f3f4f6', border: 'none', borderRadius: '8px', width: '32px', height: '32px', cursor: 'pointer', fontSize: '16px' }}>✕</button>
            </div>
            <div style={{ padding: '20px 28px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div><label style={LABEL_STYLE}>Pay Frequency</label><select value={periodForm.pay_frequency} onChange={e => setPeriodForm(f => ({ ...f, pay_frequency: e.target.value }))} style={INPUT_STYLE}><option value="weekly">Weekly</option><option value="biweekly">Bi-weekly</option><option value="monthly">Monthly</option></select></div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div><label style={LABEL_STYLE}>Start Date</label><input type="date" value={periodForm.period_start} onChange={e => setPeriodForm(f => ({ ...f, period_start: e.target.value }))} style={INPUT_STYLE} /></div>
                <div><label style={LABEL_STYLE}>End Date</label><input type="date" value={periodForm.period_end} onChange={e => setPeriodForm(f => ({ ...f, period_end: e.target.value }))} style={INPUT_STYLE} /></div>
              </div>
            </div>
            <div style={{ padding: '16px 28px 24px', display: 'flex', gap: '12px' }}>
              <button onClick={() => setShowNewPeriod(false)} style={{ flex: 1, border: '1.5px solid #e5e7eb', color: '#374151', borderRadius: '12px', padding: '12px', fontSize: '14px', fontWeight: '700', cursor: 'pointer', background: 'white' }}>Cancel</button>
              <button onClick={createPeriod} disabled={saving} style={{ flex: 1, background: '#1a5c38', color: 'white', border: 'none', borderRadius: '12px', padding: '12px', fontSize: '14px', fontWeight: '800', cursor: 'pointer' }}>Create Period</button>
            </div>
          </div>
        </div>
      )}

      {/* Direct Payment Modal */}
      {showPaymentModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: '16px' }}>
          <div style={{ background: 'white', borderRadius: '24px', width: '100%', maxWidth: '460px', boxShadow: '0 24px 60px rgba(0,0,0,0.2)' }}>
            <div style={{ background: 'linear-gradient(135deg, #064e3b, #059669)', borderRadius: '24px 24px 0 0', padding: '24px 28px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div>
                  <div style={{ fontSize: '20px', fontWeight: '900', color: 'white' }}>💸 Log Direct Payment</div>
                  <div style={{ fontSize: '12px', color: 'rgba(255,255,255,0.7)', marginTop: '4px' }}>Record a payment already made to a worker</div>
                </div>
                <button onClick={() => setShowPaymentModal(false)} style={{ background: 'rgba(255,255,255,0.2)', border: 'none', borderRadius: '8px', width: '32px', height: '32px', cursor: 'pointer', fontSize: '16px', color: 'white' }}>✕</button>
              </div>
            </div>
            <div style={{ padding: '20px 28px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <label style={LABEL_STYLE}>Employee *</label>
                <select value={paymentForm.employee_id} onChange={e => setPaymentForm(f => ({ ...f, employee_id: e.target.value }))} style={INPUT_STYLE}>
                  <option value="">Select employee</option>
                  {employees.map(e => <option key={e.id} value={e.id}>{e.full_name} ({e.role})</option>)}
                </select>
              </div>
              {/* Balance summary — appears as soon as an employee is chosen */}
              {paymentForm.employee_id && (() => {
                const empRun      = periodRuns.find(r => r.employee_id === paymentForm.employee_id)
                const empPayments = directPaymentsThisPeriod.filter(a => a.employee_id === paymentForm.employee_id)
                const alreadyPaid = empPayments.reduce((s, a) => s + a.amount, 0)
                const grossPay    = empRun?.gross_pay ?? null
                const remaining   = grossPay !== null ? grossPay - alreadyPaid : null
                const overPaid    = remaining !== null && remaining < 0
                return (
                  <div style={{ background: overPaid ? '#fef2f2' : '#f0fdf4', border: `1.5px solid ${overPaid ? '#fecaca' : '#86efac'}`, borderRadius: '12px', padding: '14px 16px' }}>
                    {grossPay !== null ? (
                      <>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', fontSize: '13px' }}>
                          <span style={{ color: '#6b7280' }}>Earned this period</span>
                          <span style={{ fontWeight: '700', color: '#111' }}>R {grossPay.toFixed(2)}</span>
                        </div>
                        {alreadyPaid > 0 && (
                          <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', fontSize: '13px' }}>
                            <span style={{ color: '#6b7280' }}>Already paid ({empPayments.length} payment{empPayments.length !== 1 ? 's' : ''})</span>
                            <span style={{ fontWeight: '700', color: '#dc2626' }}>−R {alreadyPaid.toFixed(2)}</span>
                          </div>
                        )}
                        <div style={{ borderTop: '1px solid rgba(0,0,0,0.08)', paddingTop: '8px', marginTop: '4px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span style={{ fontSize: '13px', fontWeight: '800', color: overPaid ? '#dc2626' : '#065f46' }}>
                            {overPaid ? '⚠ Overpaid this period' : 'Balance still owed'}
                          </span>
                          <span style={{ fontSize: '17px', fontWeight: '900', color: overPaid ? '#dc2626' : '#065f46' }}>
                            R {Math.abs(remaining!).toFixed(2)}
                          </span>
                        </div>
                      </>
                    ) : (
                      <div style={{ fontSize: '12px', color: '#6b7280', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        {alreadyPaid > 0 && (
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', marginBottom: '4px' }}>
                            <span>Already paid this period</span>
                            <span style={{ fontWeight: '700', color: '#dc2626' }}>R {alreadyPaid.toFixed(2)}</span>
                          </div>
                        )}
                        <span>💡 Calculate payroll on the Payroll tab to see the exact amount owed</span>
                      </div>
                    )}
                  </div>
                )
              })()}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={LABEL_STYLE}>Amount (R) *</label>
                  <input type="number" step="0.01" min="0" value={paymentForm.amount} onChange={e => setPaymentForm(f => ({ ...f, amount: e.target.value }))} placeholder="e.g. 200.00" style={INPUT_STYLE} />
                </div>
                <div>
                  <label style={LABEL_STYLE}>Date Paid *</label>
                  <input type="date" value={paymentForm.payment_date} onChange={e => setPaymentForm(f => ({ ...f, payment_date: e.target.value }))} style={INPUT_STYLE} />
                </div>
              </div>
              <div>
                <label style={LABEL_STYLE}>Payment Method</label>
                <select value={paymentForm.method} onChange={e => setPaymentForm(f => ({ ...f, method: e.target.value }))} style={INPUT_STYLE}>
                  <option value="cash">💵 Cash</option>
                  <option value="bank">🏦 Bank Transfer / EFT</option>
                </select>
              </div>
              <div>
                <label style={LABEL_STYLE}>Reason / Notes</label>
                <input type="text" value={paymentForm.reason} onChange={e => setPaymentForm(f => ({ ...f, reason: e.target.value }))} placeholder="e.g. Day's wages, cleaning job, maintenance work…" style={INPUT_STYLE} />
              </div>
              <div style={{ background: '#f0fdf4', borderRadius: '12px', padding: '14px', fontSize: '12px', color: '#065f46', fontWeight: '600', lineHeight: '1.5' }}>
                ✅ This payment will be recorded as a wage expense for <strong>{new Date(paymentForm.payment_date || new Date().toISOString().split('T')[0]).toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' })}</strong> and automatically deducted from this employee&apos;s next payroll run.
              </div>
            </div>
            <div style={{ padding: '16px 28px 24px', display: 'flex', gap: '12px' }}>
              <button onClick={() => setShowPaymentModal(false)} style={{ flex: 1, border: '1.5px solid #e5e7eb', color: '#374151', borderRadius: '12px', padding: '12px', fontSize: '14px', fontWeight: '700', cursor: 'pointer', background: 'white' }}>Cancel</button>
              <button onClick={saveDirectPayment} disabled={paymentSaving || !paymentForm.employee_id || !paymentForm.amount} style={{ flex: 1, background: !paymentForm.employee_id || !paymentForm.amount ? '#d1d5db' : '#059669', color: 'white', border: 'none', borderRadius: '12px', padding: '12px', fontSize: '14px', fontWeight: '800', cursor: !paymentForm.employee_id || !paymentForm.amount ? 'not-allowed' : 'pointer' }}>
                {paymentSaving ? '⏳ Saving...' : '💸 Record Payment'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Advance Modal */}
      {showAdvanceModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: '16px' }}>
          <div style={{ background: 'white', borderRadius: '24px', width: '100%', maxWidth: '440px', boxShadow: '0 24px 60px rgba(0,0,0,0.2)' }}>
            <div style={{ padding: '24px 28px 16px', borderBottom: '1px solid #f3f4f6', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h2 style={{ fontSize: '18px', fontWeight: '800', color: '#111', margin: 0 }}>Log Advance</h2>
              <button onClick={() => setShowAdvanceModal(false)} style={{ background: '#f3f4f6', border: 'none', borderRadius: '8px', width: '32px', height: '32px', cursor: 'pointer', fontSize: '16px' }}>✕</button>
            </div>
            <div style={{ padding: '20px 28px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div><label style={LABEL_STYLE}>Employee *</label><select value={advanceForm.employee_id} onChange={e => setAdvanceForm(f => ({ ...f, employee_id: e.target.value }))} style={INPUT_STYLE}><option value="">Select employee</option>{employees.map(e => <option key={e.id} value={e.id}>{e.full_name}</option>)}</select></div>
              <div><label style={LABEL_STYLE}>Amount (R) *</label><input type="number" value={advanceForm.amount} onChange={e => setAdvanceForm(f => ({ ...f, amount: e.target.value }))} placeholder="e.g. 500" style={INPUT_STYLE} /></div>
              <div><label style={LABEL_STYLE}>Date</label><input type="date" value={advanceForm.advance_date} onChange={e => setAdvanceForm(f => ({ ...f, advance_date: e.target.value }))} style={INPUT_STYLE} /></div>
              <div><label style={LABEL_STYLE}>Reason</label><input type="text" value={advanceForm.reason} onChange={e => setAdvanceForm(f => ({ ...f, reason: e.target.value }))} placeholder="e.g. Emergency" style={INPUT_STYLE} /></div>
              <div style={{ background: '#f0fdf4', borderRadius: '10px', padding: '12px', fontSize: '12px', color: '#166534', fontWeight: '600' }}>
                ✅ This advance will be automatically deducted from the next payroll run
              </div>
            </div>
            <div style={{ padding: '16px 28px 24px', display: 'flex', gap: '12px' }}>
              <button onClick={() => setShowAdvanceModal(false)} style={{ flex: 1, border: '1.5px solid #e5e7eb', color: '#374151', borderRadius: '12px', padding: '12px', fontSize: '14px', fontWeight: '700', cursor: 'pointer', background: 'white' }}>Cancel</button>
              <button onClick={saveAdvance} disabled={saving} style={{ flex: 1, background: '#1a5c38', color: 'white', border: 'none', borderRadius: '12px', padding: '12px', fontSize: '14px', fontWeight: '800', cursor: 'pointer' }}>Save Advance</button>
            </div>
          </div>
        </div>
      )}

      {/* Wage Settings Modal */}
      {showWageModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: '16px' }}>
          <div style={{ background: 'white', borderRadius: '24px', width: '100%', maxWidth: '520px', boxShadow: '0 24px 60px rgba(0,0,0,0.2)', maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ padding: '24px 28px 16px', borderBottom: '1px solid #f3f4f6', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h2 style={{ fontSize: '18px', fontWeight: '800', color: '#111', margin: 0 }}>Wage Settings</h2>
              <button onClick={() => setShowWageModal(false)} style={{ background: '#f3f4f6', border: 'none', borderRadius: '8px', width: '32px', height: '32px', cursor: 'pointer', fontSize: '16px' }}>✕</button>
            </div>
            <div style={{ padding: '20px 28px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div><label style={LABEL_STYLE}>Employee *</label><select value={wageForm.employee_id} onChange={e => setWageForm(f => ({ ...f, employee_id: e.target.value }))} style={INPUT_STYLE}><option value="">Select employee</option>{employees.map(e => <option key={e.id} value={e.id}>{e.full_name}</option>)}</select></div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div><label style={LABEL_STYLE}>Hourly Rate (R) *</label><input type="number" step="0.01" value={wageForm.hourly_rate} onChange={e => setWageForm(f => ({ ...f, hourly_rate: e.target.value }))} placeholder="e.g. 25.00" style={INPUT_STYLE} /></div>
                <div><label style={LABEL_STYLE}>Night Allowance Rate (R/hr)</label><input type="number" step="0.01" value={wageForm.night_allowance_rate} onChange={e => setWageForm(f => ({ ...f, night_allowance_rate: e.target.value }))} placeholder="e.g. 5.00 extra per night hour" style={INPUT_STYLE} /><div style={{ fontSize: '11px', color: '#9ca3af', marginTop: 4 }}>Extra rate added per hour worked during night hours (on top of hourly rate)</div></div>
                <div><label style={LABEL_STYLE}>Pay Frequency</label><select value={wageForm.pay_frequency} onChange={e => setWageForm(f => ({ ...f, pay_frequency: e.target.value }))} style={INPUT_STYLE}><option value="weekly">Weekly</option><option value="biweekly">Bi-weekly</option><option value="monthly">Monthly</option></select></div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' }}>
                <div><label style={LABEL_STYLE}>UIF Emp %</label><input type="number" step="0.1" value={(parseFloat(wageForm.uif_employee || '0') * 100).toFixed(1)} onChange={e => setWageForm(f => ({ ...f, uif_employee: (parseFloat(e.target.value) / 100).toString() }))} style={INPUT_STYLE} /></div>
                <div><label style={LABEL_STYLE}>UIF Emr %</label><input type="number" step="0.1" value={(parseFloat(wageForm.uif_employer || '0') * 100).toFixed(1)} onChange={e => setWageForm(f => ({ ...f, uif_employer: (parseFloat(e.target.value) / 100).toString() }))} style={INPUT_STYLE} /></div>
                <div><label style={LABEL_STYLE}>PAYE %</label><input type="number" step="0.1" value={(parseFloat(wageForm.tax_rate || '0') * 100).toFixed(1)} onChange={e => setWageForm(f => ({ ...f, tax_rate: (parseFloat(e.target.value) / 100).toString() }))} style={INPUT_STYLE} /></div>
              </div>
              <div style={{ borderTop: '1px solid #f3f4f6', paddingTop: '16px' }}>
                <div style={{ fontSize: '13px', fontWeight: '700', color: '#374151', marginBottom: '12px' }}>Banking Details</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div><label style={LABEL_STYLE}>ID Number</label><input type="text" value={wageForm.id_number} onChange={e => setWageForm(f => ({ ...f, id_number: e.target.value }))} placeholder="RSA ID number" style={INPUT_STYLE} /></div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                    <div><label style={LABEL_STYLE}>Bank Name</label><input type="text" value={wageForm.bank_name} onChange={e => setWageForm(f => ({ ...f, bank_name: e.target.value }))} placeholder="e.g. FNB" style={INPUT_STYLE} /></div>
                    <div><label style={LABEL_STYLE}>Branch Code</label><input type="text" value={wageForm.bank_branch} onChange={e => setWageForm(f => ({ ...f, bank_branch: e.target.value }))} placeholder="e.g. 250655" style={INPUT_STYLE} /></div>
                  </div>
                  <div><label style={LABEL_STYLE}>Account Number</label><input type="text" value={wageForm.bank_account} onChange={e => setWageForm(f => ({ ...f, bank_account: e.target.value }))} placeholder="Bank account number" style={INPUT_STYLE} /></div>
                </div>
              </div>
            </div>
            <div style={{ padding: '16px 28px 24px', display: 'flex', gap: '12px' }}>
              <button onClick={() => setShowWageModal(false)} style={{ flex: 1, border: '1.5px solid #e5e7eb', color: '#374151', borderRadius: '12px', padding: '12px', fontSize: '14px', fontWeight: '700', cursor: 'pointer', background: 'white' }}>Cancel</button>
              <button onClick={saveWage} disabled={saving} style={{ flex: 1, background: '#1a5c38', color: 'white', border: 'none', borderRadius: '12px', padding: '12px', fontSize: '14px', fontWeight: '800', cursor: 'pointer' }}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Withdrawal Modal */}
      {withdrawId && (() => {
        const emp = employees.find(e => e.id === withdrawId)
        const empSaving = savings.find(s => s.employee_id === withdrawId)
        return (
          <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: '16px' }}>
            <div style={{ background: 'white', borderRadius: '24px', width: '100%', maxWidth: '400px', boxShadow: '0 24px 60px rgba(0,0,0,0.2)' }}>
              <div style={{ padding: '24px 28px 16px', borderBottom: '1px solid #f3f4f6', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h2 style={{ fontSize: '18px', fontWeight: '800', color: '#111', margin: 0 }}>Withdraw Savings</h2>
                <button onClick={() => { setWithdrawId(null); setWithdrawInput('') }} style={{ background: '#f3f4f6', border: 'none', borderRadius: '8px', width: '32px', height: '32px', cursor: 'pointer', fontSize: '16px' }}>✕</button>
              </div>
              <div style={{ padding: '20px 28px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div style={{ background: '#f0fdf4', borderRadius: '10px', padding: '12px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontSize: '12px', color: '#166534', fontWeight: '700' }}>{emp?.full_name}</div>
                    <div style={{ fontSize: '11px', color: '#4ade80' }}>Current savings balance</div>
                  </div>
                  <div style={{ fontSize: '22px', fontWeight: '900', color: '#1a5c38' }}>{formatCurrency(empSaving?.balance || 0)}</div>
                </div>
                <div>
                  <label style={LABEL_STYLE}>Withdrawal Amount (R) *</label>
                  <input type="number" step="0.01" min="0" max={empSaving?.balance || 0} value={withdrawInput} onChange={e => setWithdrawInput(e.target.value)} placeholder="0.00" style={INPUT_STYLE} />
                </div>
                <div>
                  <label style={LABEL_STYLE}>Date *</label>
                  <input type="date" value={withdrawDate} onChange={e => setWithdrawDate(e.target.value)} style={INPUT_STYLE} />
                </div>
                <div>
                  <label style={LABEL_STYLE}>Reason / Notes</label>
                  <input type="text" value={withdrawNotes} onChange={e => setWithdrawNotes(e.target.value)} placeholder="e.g. Emergency, school fees, personal request…" style={INPUT_STYLE} />
                </div>
                {(empSaving?.balance || 0) === 0 && (
                  <div style={{ fontSize: '12px', color: '#d97706', fontWeight: '600', background: '#fef9c3', borderRadius: '8px', padding: '8px 12px' }}>⚠ This employee has no savings balance yet. Once payroll is marked as <strong>Paid</strong>, deductions will credit their balance and withdrawals can be processed.</div>
                )}
                {parseFloat(withdrawInput) > (empSaving?.balance || 0) && (empSaving?.balance || 0) > 0 && (
                  <div style={{ fontSize: '12px', color: '#dc2626', fontWeight: '600' }}>⚠ Amount exceeds available balance of {formatCurrency(empSaving?.balance || 0)}</div>
                )}
              </div>
              <div style={{ padding: '16px 28px 24px', display: 'flex', gap: '12px' }}>
                <button onClick={() => { setWithdrawId(null); setWithdrawInput(''); setWithdrawDate(new Date().toISOString().split('T')[0]); setWithdrawNotes('') }} style={{ flex: 1, border: '1.5px solid #e5e7eb', color: '#374151', borderRadius: '12px', padding: '12px', fontSize: '14px', fontWeight: '700', cursor: 'pointer', background: 'white' }}>Cancel</button>
                <button onClick={() => withdrawSavings(withdrawId, parseFloat(withdrawInput) || 0, withdrawDate, withdrawNotes)} disabled={!withdrawInput || parseFloat(withdrawInput) <= 0 || parseFloat(withdrawInput) > (empSaving?.balance || 0)} style={{ flex: 1, background: '#dc2626', color: 'white', border: 'none', borderRadius: '12px', padding: '12px', fontSize: '14px', fontWeight: '800', cursor: 'pointer' }}>Record Withdrawal</button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* Savings History Modal */}
      {historyId && (() => {
        const emp = employees.find(e => e.id === historyId)
        const empSaving = savings.find(s => s.employee_id === historyId)
        return (
          <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60, padding: '16px' }}>
            <div style={{ background: 'white', borderRadius: '20px', width: '100%', maxWidth: '560px', boxShadow: '0 24px 60px rgba(0,0,0,0.3)', maxHeight: '85vh', display: 'flex', flexDirection: 'column' }}>
              <div style={{ background: 'linear-gradient(135deg, #1e3a5f, #2563eb)', padding: '24px 28px', borderRadius: '20px 20px 0 0', flexShrink: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div>
                    <div style={{ fontSize: '11px', fontWeight: '700', color: 'rgba(255,255,255,0.6)', textTransform: 'uppercase', letterSpacing: '1px', marginBottom: '4px' }}>Savings Ledger</div>
                    <div style={{ fontSize: '20px', fontWeight: '900', color: 'white' }}>{emp?.full_name}</div>
                    <div style={{ fontSize: '13px', color: 'rgba(255,255,255,0.7)', marginTop: '4px' }}>Balance: <strong style={{ color: '#86efac' }}>{formatCurrency(empSaving?.balance || 0)}</strong></div>
                  </div>
                  <button onClick={() => setHistoryId(null)} style={{ background: 'rgba(255,255,255,0.2)', border: 'none', color: 'white', borderRadius: '50%', width: '32px', height: '32px', cursor: 'pointer', fontSize: '18px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>×</button>
                </div>
              </div>
              <div style={{ overflowY: 'auto', flex: 1, padding: '20px 28px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {ledgerLoading ? (
                  <div style={{ textAlign: 'center', padding: '40px', color: '#9ca3af', fontSize: '14px' }}>Loading transactions…</div>
                ) : ledger.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '40px', color: '#9ca3af', fontSize: '14px' }}>No transactions recorded yet.</div>
                ) : (
                  <>
                    {ledger.map((entry) => {
                      const isDeduction = entry.transaction_type === 'payroll_deduction'
                      const isWithdrawal = entry.transaction_type === 'withdrawal'
                      const isAdjust = entry.transaction_type === 'manual_adjustment'
                      const positive = entry.amount > 0
                      return (
                        <div key={entry.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', padding: '14px 16px', borderRadius: '12px', background: isWithdrawal ? '#fef2f2' : isDeduction ? '#f0fdf4' : '#f5f3ff', border: `1px solid ${isWithdrawal ? '#fecaca' : isDeduction ? '#bbf7d0' : '#ddd6fe'}` }}>
                          <div>
                            <div style={{ fontSize: '13px', fontWeight: '700', color: isWithdrawal ? '#991b1b' : isDeduction ? '#166534' : '#5b21b6' }}>
                              {isDeduction ? '⬇ Payroll Deduction' : isWithdrawal ? '⬆ Withdrawal' : '⚙ Adjustment'}
                            </div>
                            <div style={{ fontSize: '11px', color: '#6b7280', marginTop: '2px' }}>{new Date(entry.created_at).toLocaleDateString('en-ZA', { day: '2-digit', month: 'long', year: 'numeric' })}</div>
                            {entry.notes && <div style={{ fontSize: '11px', color: '#374151', marginTop: '4px', fontStyle: 'italic' }}>{entry.notes}</div>}
                          </div>
                          <div style={{ fontSize: '16px', fontWeight: '900', color: positive ? '#166534' : '#dc2626', whiteSpace: 'nowrap', marginLeft: '12px' }}>
                            {positive ? '+' : ''}{formatCurrency(Math.abs(entry.amount))}
                          </div>
                        </div>
                      )
                    })}
                  </>
                )}
              </div>
              <div style={{ padding: '16px 28px 24px', borderTop: '1px solid #e5e7eb', flexShrink: 0 }}>
                <button onClick={() => setHistoryId(null)} style={{ width: '100%', border: '1.5px solid #e5e7eb', color: '#374151', borderRadius: '12px', padding: '12px', fontSize: '14px', fontWeight: '700', cursor: 'pointer', background: 'white' }}>Close</button>
              </div>
            </div>
          </div>
        )
      })()}

      {/* Wage Slip Modal */}
      {showSlip && (() => {
        const emp = employees.find(e => e.id === showSlip.employee_id)
        const wage = wages.find(w => w.employee_id === showSlip.employee_id)
        const period = periods.find(p => p.id === showSlip.payroll_period_id)
        return (
          <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: '16px' }}>
            <div style={{ background: 'white', borderRadius: '20px', width: '100%', maxWidth: '560px', boxShadow: '0 24px 60px rgba(0,0,0,0.3)', maxHeight: '90vh', overflowY: 'auto' }}>
              <div style={{ background: 'linear-gradient(135deg, #0a1f12, #1a5c38)', padding: '28px 32px', borderRadius: '20px 20px 0 0' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div>
                    <div style={{ fontSize: '20px', fontWeight: '900', color: 'white', letterSpacing: '-0.5px' }}>WAGE SLIP</div>
                    <div style={{ fontSize: '13px', color: 'rgba(255,255,255,0.6)', marginTop: '4px' }}>Mochachos Hartswater (Pty) Ltd</div>
                  </div>
                  <button onClick={() => setShowSlip(null)} style={{ background: 'rgba(255,255,255,0.15)', border: 'none', borderRadius: '8px', width: '32px', height: '32px', cursor: 'pointer', fontSize: '16px', color: 'white' }}>✕</button>
                </div>
              </div>
              <div style={{ padding: '28px 32px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
                  <div style={{ background: '#f9fafb', borderRadius: '12px', padding: '14px 16px' }}>
                    <div style={{ fontSize: '11px', fontWeight: '700', color: '#9ca3af', textTransform: 'uppercase' as const, letterSpacing: '0.5px', marginBottom: '6px' }}>Employee</div>
                    <div style={{ fontWeight: '800', fontSize: '15px', color: '#111' }}>{emp?.full_name}</div>
                    <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '2px' }}>{emp?.role}</div>
                    {wage?.id_number && <div style={{ fontSize: '12px', color: '#6b7280' }}>ID: {wage.id_number}</div>}
                  </div>
                  <div style={{ background: '#f9fafb', borderRadius: '12px', padding: '14px 16px' }}>
                    <div style={{ fontSize: '11px', fontWeight: '700', color: '#9ca3af', textTransform: 'uppercase' as const, letterSpacing: '0.5px', marginBottom: '6px' }}>Pay Period</div>
                    <div style={{ fontWeight: '700', fontSize: '14px', color: '#111' }}>{period ? new Date(period.period_start).toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' }) : '—'}</div>
                    <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '2px' }}>{period ? `${new Date(period.period_start).toLocaleDateString('en-ZA')} – ${new Date(period.period_end).toLocaleDateString('en-ZA')}` : '—'}</div>
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '12px', fontWeight: '700', color: '#9ca3af', textTransform: 'uppercase' as const, letterSpacing: '0.5px', marginBottom: '10px' }}>Earnings</div>
                  <div style={{ background: '#f9fafb', borderRadius: '12px', overflow: 'hidden' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 16px', borderBottom: '1px solid #e5e7eb' }}>
                      <span style={{ fontSize: '14px', color: '#374151' }}>Basic Pay ({formatHours(showSlip.hours_worked)} × R{showSlip.hourly_rate.toFixed(2)}/h)</span>
                      <span style={{ fontSize: '14px', fontWeight: '700', color: '#111' }}>{formatCurrency(showSlip.gross_pay)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 16px', background: '#f0fdf4' }}>
                      <span style={{ fontSize: '14px', fontWeight: '700', color: '#166534' }}>Gross Pay</span>
                      <span style={{ fontSize: '15px', fontWeight: '800', color: '#166534' }}>{formatCurrency(showSlip.gross_pay)}</span>
                    </div>
                  </div>
                </div>
                <div>
                  <div style={{ fontSize: '12px', fontWeight: '700', color: '#9ca3af', textTransform: 'uppercase' as const, letterSpacing: '0.5px', marginBottom: '10px' }}>Deductions</div>
                  <div style={{ background: '#f9fafb', borderRadius: '12px', overflow: 'hidden' }}>
                    {(() => {
                      const liveAdvs = advances.filter(a => a.employee_id === showSlip.employee_id && a.repayment_status === 'outstanding' && a.deduct_from_wages && a.advance_date <= (period?.period_end ?? '9999-12-31'))
                      const liveAdvTotal = liveAdvs.reduce((sum, a) => sum + a.amount, 0)
                      const savAmt = showSlip.savings_deducted || 0
                      const hasUnmatched = liveAdvTotal > 0 && showSlip.advances_deducted === 0
                      const deductionRows = [
                        { label: 'UIF (Employee 1%)', value: showSlip.uif_employee },
                        { label: 'PAYE Tax', value: showSlip.paye_tax },
                        { label: 'Advances Deducted', value: liveAdvTotal },
                        { label: 'Savings Deducted', value: savAmt },
                      ]
                      const totalDed = showSlip.uif_employee + showSlip.paye_tax + liveAdvTotal + savAmt
                      return <>
                        {hasUnmatched && <div style={{ background: '#fff7ed', border: '1px solid #fed7aa', padding: '8px 12px', fontSize: '12px', color: '#c2410c', borderRadius: '6px', marginBottom: '4px' }}>⚠️ Outstanding advance of {formatCurrency(liveAdvTotal)} entered — recalculate payroll to apply to net pay</div>}
                        {deductionRows.map((row, i) => (
                          <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 16px', borderBottom: '1px solid #e5e7eb' }}>
                            <span style={{ fontSize: '14px', color: '#374151' }}>{row.label}</span>
                            <span style={{ fontSize: '14px', fontWeight: '700', color: '#dc2626' }}>- {formatCurrency(row.value)}</span>
                          </div>
                        ))}
                        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '12px 16px', background: '#fef2f2' }}>
                          <span style={{ fontSize: '14px', fontWeight: '700', color: '#991b1b' }}>Total Deductions</span>
                          <span style={{ fontSize: '15px', fontWeight: '800', color: '#991b1b' }}>- {formatCurrency(totalDed)}</span>
                        </div>
                      </>
                    })()}
                  </div>
                </div>
                <div style={{ background: '#eff6ff', borderRadius: '10px', padding: '12px 16px', fontSize: '12px', color: '#1e40af' }}>
                  <strong>Employer UIF Contribution:</strong> {formatCurrency(showSlip.uif_employer)} (paid by employer, not deducted from employee)
                </div>
                <div style={{ background: 'linear-gradient(135deg, #0a1f12, #1a5c38)', borderRadius: '16px', padding: '20px 24px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '16px', fontWeight: '800', color: 'white' }}>NET PAY</span>
                  <span style={{ fontSize: '28px', fontWeight: '900', color: 'white' }}>{formatCurrency(showSlip.net_pay)}</span>
                </div>
                {(() => {
                  const empSaving = savings.find(s => s.employee_id === showSlip.employee_id)
                  if (!empSaving) return null
                  return (
                    <div style={{ background: '#f0fdf4', border: '2px solid #bbf7d0', borderRadius: '12px', padding: '14px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div>
                        <div style={{ fontSize: '12px', fontWeight: '700', color: '#166534', textTransform: 'uppercase' as const, letterSpacing: '0.5px' }}>🐷 Savings Balance Held by Employer</div>
                        <div style={{ fontSize: '11px', color: '#6b7280', marginTop: '2px' }}>R{empSaving.deduction_per_payroll.toFixed(2)}/payroll · cumulative savings balance</div>
                      </div>
                      <div style={{ fontSize: '18px', fontWeight: '900', color: '#166534' }}>{formatCurrency(empSaving.balance)}</div>
                    </div>
                  )
                })()}
                {(wage?.bank_name || wage?.bank_account) && (
                  <div style={{ background: '#f9fafb', borderRadius: '12px', padding: '14px 16px' }}>
                    <div style={{ fontSize: '11px', fontWeight: '700', color: '#9ca3af', textTransform: 'uppercase' as const, letterSpacing: '0.5px', marginBottom: '8px' }}>Banking Details</div>
                    {wage?.bank_name && <div style={{ fontSize: '13px', color: '#374151' }}>Bank: <strong>{wage.bank_name}</strong></div>}
                    {wage?.bank_branch && <div style={{ fontSize: '13px', color: '#374151' }}>Branch: <strong>{wage.bank_branch}</strong></div>}
                    {wage?.bank_account && <div style={{ fontSize: '13px', color: '#374151' }}>Account: <strong>{wage.bank_account}</strong></div>}
                  </div>
                )}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '24px', paddingTop: '8px' }}>
                  {['Employee Signature', 'Employer Signature'].map(label => (
                    <div key={label}>
                      <div style={{ borderBottom: '1.5px solid #374151', marginBottom: '6px', height: '32px' }} />
                      <div style={{ fontSize: '11px', color: '#9ca3af', textAlign: 'center' as const }}>{label}</div>
                    </div>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={() => {
                    const win = window.open('', '_blank')
                    if (!win || !emp) return
                    const monthLabel = period ? `${period.period_start} – ${period.period_end}` : ''
                    const rows = slipBreakdown ? [
                      slipBreakdown.normalHours > 0 ? `<tr><td>Normal Hours</td><td>${formatHours(slipBreakdown.normalHours)}h</td><td>R${showSlip.hourly_rate.toFixed(2)}/hr</td><td>R${slipBreakdown.normalPay.toFixed(2)}</td></tr>` : '',
                      slipBreakdown.sundayHours > 0 ? `<tr><td>Sunday</td><td>${formatHours(slipBreakdown.sundayHours)}h</td><td>R${(showSlip.hourly_rate*1.5).toFixed(2)}/hr</td><td>R${slipBreakdown.sundayPay.toFixed(2)}</td></tr>` : '',
                      slipBreakdown.holidayHours > 0 ? `<tr><td>Public Holiday</td><td>${formatHours(slipBreakdown.holidayHours)}h</td><td>R${(showSlip.hourly_rate*2).toFixed(2)}/hr</td><td>R${slipBreakdown.holidayPay.toFixed(2)}</td></tr>` : '',
                      slipBreakdown.nightHours > 0 ? `<tr><td>Night Allowance</td><td>${formatHours(slipBreakdown.nightHours)}h</td><td>R0.50/hr</td><td>R${slipBreakdown.nightPay.toFixed(2)}</td></tr>` : '',
                    ].join('') : `<tr><td>Basic Pay</td><td>${formatHours(showSlip.hours_worked)}h</td><td>R${showSlip.hourly_rate.toFixed(2)}/hr</td><td>R${showSlip.gross_pay.toFixed(2)}</td></tr>`
                    // Live advances — filtered to period end so future advances don't appear
                    const liveAdvances = advances.filter(a => a.employee_id === showSlip.employee_id && a.repayment_status === 'outstanding' && a.deduct_from_wages && a.advance_date <= (period?.period_end ?? '9999-12-31'))
                    const liveAdvTotal = liveAdvances.reduce((sum, a) => sum + a.amount, 0)
                    const empSav = savings.find(s => s.employee_id === showSlip.employee_id)
                    const savAmt = showSlip.savings_deducted || 0
                    const liveNetPay = showSlip.gross_pay - showSlip.uif_employee - showSlip.paye_tax - liveAdvTotal - savAmt
                    const advHtml = liveAdvances.map(a => `<div class="row" style="color:#c2410c"><span>Advance${a.reason ? ': ' + a.reason : ''} (${a.advance_date})</span><span>-R${a.amount.toFixed(2)}</span></div>`).join('')
                    win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Payslip — ${emp.full_name}</title>
                    <style>body{font-family:Arial,sans-serif;padding:24px;color:#111;font-size:13px}h1{color:#1a5c38;margin:0 0 4px;font-size:18px}.badge{background:#1a5c38;color:#fff;padding:4px 12px;border-radius:20px;font-size:11px;font-weight:700}.head{display:flex;justify-content:space-between;border-bottom:2px solid #1a5c38;padding-bottom:12px;margin-bottom:16px}.grid{display:grid;grid-template-columns:1fr 1fr;gap:4px 24px;margin-bottom:16px;font-size:12px}.grid .lbl{color:#888}table{width:100%;border-collapse:collapse;margin-bottom:16px;font-size:13px}th{background:#f3f4f6;padding:8px 10px;text-align:left;font-size:11px;text-transform:uppercase}th:last-child,th:nth-child(3){text-align:right}td{padding:8px 10px;border-bottom:1px solid #f0f0f0}td:last-child,td:nth-child(3){text-align:right}.totals{border-top:2px solid #111;padding-top:10px}.row{display:flex;justify-content:space-between;padding:4px 0}.net{font-size:17px;font-weight:800;color:#1a5c38;border-top:1px solid #ddd;margin-top:6px;padding-top:6px}.sign{margin-top:50px;display:grid;grid-template-columns:1fr 1fr;gap:40px;font-size:11px}.sign div{border-top:1px solid #999;padding-top:6px;color:#666;text-align:center}.footer{margin-top:20px;font-size:10px;color:#aaa;text-align:center;border-top:1px solid #eee;padding-top:12px}</style>
                    </head><body>
                    <div class="head"><div><h1>Mochachos Hartswater (Pty) Ltd</h1><div style="font-size:12px;color:#666">Payslip · ${monthLabel}</div></div><div class="badge">PAYSLIP</div></div>
                    <div class="grid"><div><span class="lbl">Employee: </span><b>${emp.full_name}</b></div><div><span class="lbl">ID Number: </span>${wage?.id_number || '—'}</div><div><span class="lbl">Role: </span>${emp.role}</div><div><span class="lbl">Pay Frequency: </span>Monthly</div></div>
                    <table><thead><tr><th>Description</th><th>Hours</th><th>Rate</th><th>Amount</th></tr></thead><tbody>${rows}</tbody></table>
                    <div class="totals"><div class="row"><span>Gross Pay</span><b>R${showSlip.gross_pay.toFixed(2)}</b></div><div class="row" style="color:#c2410c"><span>UIF (1%)</span><span>-R${showSlip.uif_employee.toFixed(2)}</span></div>${advHtml}${savAmt > 0 ? `<div class="row" style="color:#0891b2"><span>Savings Deduction</span><span>-R${savAmt.toFixed(2)}</span></div>` : ''}<div class="row net"><span>Net Pay</span><span>R${liveNetPay.toFixed(2)}</span></div>${empSav ? `<div style="background:#f0fdf4;color:#166534;border:1.5px solid #bbf7d0;margin-top:10px;border-radius:8px;padding:10px 12px;display:flex;justify-content:space-between;align-items:center"><div><b style="font-size:11px">🐷 Savings Balance Held by Employer</b><div style="font-size:9px;color:#4ade80;margin-top:2px">R${empSav.deduction_per_payroll.toFixed(2)}/payroll deduction · cumulative savings</div></div><b style="font-size:13px">R${empSav.balance.toFixed(2)}</b></div>` : ''} </div>
                    <div class="sign"><div>Employee Signature</div><div>Employer Signature</div></div>
                    <div class="footer">Generated by CompliTrack · complitrack.co.za · ${new Date().toLocaleString('en-ZA')}</div>
                    <script>window.onload=()=>{window.print()}<\/script></body></html>`)
                    win.document.close()
                  }} style={{ flex: 1, padding: '12px', background: '#1a5c38', color: '#fff', border: 'none', borderRadius: '10px', cursor: 'pointer', fontWeight: '700', fontSize: '13px' }}>🖨 Print / PDF</button>
                  <button onClick={() => {
                    if (!emp) return
                    const body = `Hi ${emp.full_name},%0A%0AYour payslip:%0AGross: R${showSlip.gross_pay.toFixed(2)}%0AUIF: -R${showSlip.uif_employee.toFixed(2)}%0ANet Pay: R${showSlip.net_pay.toFixed(2)}`
                    window.open(`mailto:?subject=Payslip&body=${body}`, '_blank')
                  }} style={{ padding: '12px 16px', background: '#2563eb', color: '#fff', border: 'none', borderRadius: '10px', cursor: 'pointer', fontWeight: '700', fontSize: '13px' }}>✉️ Email</button>
                  <button onClick={() => {
                    if (!emp) return
                    const text = `*Payslip — ${emp.full_name}*%0AGross: R${showSlip.gross_pay.toFixed(2)}%0AUIF: -R${showSlip.uif_employee.toFixed(2)}%0A*Net Pay: R${showSlip.net_pay.toFixed(2)}*`
                    const phone = emp.phone ? emp.phone.replace(/[^0-9]/g,'').replace(/^0/,'27') : ''
                    window.open(phone ? `https://wa.me/${phone}?text=${text}` : `https://wa.me/?text=${text}`, '_blank')
                  }} style={{ padding: '12px 16px', background: '#25d366', color: '#fff', border: 'none', borderRadius: '10px', cursor: 'pointer', fontWeight: '700', fontSize: '13px' }}>💬 WhatsApp</button>
                </div>
              </div>
            </div>
          </div>
        )
      })()}
    </div>
  )
}
