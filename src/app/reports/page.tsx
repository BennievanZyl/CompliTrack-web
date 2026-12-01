'use client'
import { useStoreContext } from '@/lib/store-context'
import React, { useState, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'

const PRIMARY = '#1a5c38'
const DARK = '#0a1f12'

// ── Helpers ──────────────────────────────────────────────────────────────────
function fmt(n: number) { return 'R ' + (n || 0).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }
function today() { return new Date().toISOString().slice(0, 10) }
function monthStart() { return new Date().toISOString().slice(0, 7) + '-01' }
function lastMonthStart() { const d = new Date(); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7) + '-01' }
function lastMonthEnd() { const d = new Date(); d.setDate(0); return d.toISOString().slice(0, 10) }

// ── CSV / Excel / PDF generators ─────────────────────────────────────────────
function downloadCSV(rows: Record<string, any>[], filename: string) {
  if (!rows.length) { alert('No data found for this period.'); return }
  const headers = Object.keys(rows[0])
  const csv = [headers.join(','), ...rows.map(r => headers.map(h => {
    const v = r[h] ?? ''
    return typeof v === 'string' && (v.includes(',') || v.includes('"') || v.includes('\n'))
      ? `"${v.replace(/"/g, '""')}"` : v
  }).join(','))].join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob)
  a.download = filename + '.csv'; a.click()
}

function downloadExcel(sheets: { name: string; rows: Record<string, any>[] }[], filename: string) {
  // Load SheetJS from CDN if not already loaded
  const go = (XLSX: any) => {
    const wb = XLSX.utils.book_new()
    sheets.forEach(s => {
      if (!s.rows.length) return
      const ws = XLSX.utils.json_to_sheet(s.rows)
      // Auto-width columns
      const cols = Object.keys(s.rows[0]).map(k => ({ wch: Math.max(k.length, ...s.rows.map(r => String(r[k] ?? '').length)) + 2 }))
      ws['!cols'] = cols
      XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31))
    })
    XLSX.writeFile(wb, filename + '.xlsx')
  }
  if ((window as any).XLSX) { go((window as any).XLSX); return }
  const script = document.createElement('script')
  script.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js'
  script.onload = () => go((window as any).XLSX)
  document.head.appendChild(script)
}

function printPDF(title: string, html: string, dateLabel: string) {
  const win = window.open('', '_blank')!
  win.document.write(`<!DOCTYPE html><html><head><title>${title}</title>
<style>
  body{font-family:system-ui,sans-serif;font-size:11px;color:#111;padding:20px}
  h1{font-size:18px;margin:0 0 4px}
  .sub{color:#888;font-size:11px;margin-bottom:16px}
  table{width:100%;border-collapse:collapse;margin-top:12px}
  th{background:#1a5c38;color:#fff;padding:8px 10px;text-align:left;font-size:11px;font-weight:700}
  td{padding:7px 10px;border-bottom:1px solid #f0f0f0;font-size:11px}
  tr:nth-child(even) td{background:#f9fafb}
  .total td{font-weight:800;background:#f0f7f4;border-top:2px solid #1a5c38}
  .footer{margin-top:24px;font-size:10px;color:#aaa;text-align:center}
  @media print{body{padding:10px}}
</style></head><body>
<h1>CompliTrack — ${title}</h1>
<div class="sub">Period: ${dateLabel} &nbsp;|&nbsp; Generated: ${new Date().toLocaleString('en-ZA')}</div>
${html}
<div class="footer">CompliTrack © ${new Date().getFullYear()} · Mochachos Hartswater</div>
<script>window.onload=()=>{window.print()}<\/script>
</body></html>`)
  win.document.close()
}

function tableHTML(rows: Record<string, any>[], totals?: Record<string, any>) {
  if (!rows.length) return '<p style="color:#888">No data for this period.</p>'
  const headers = Object.keys(rows[0])
  return `<table>
    <thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead>
    <tbody>
      ${rows.map(r => `<tr>${headers.map(h => `<td>${r[h] ?? ''}</td>`).join('')}</tr>`).join('')}
      ${totals ? `<tr class="total">${headers.map(h => `<td>${totals[h] ?? ''}</td>`).join('')}</tr>` : ''}
    </tbody>
  </table>`
}

// ── Main Component ─────────────────────────────────────────────────────────────
export default function ReportsPage() {
  const { storeId: STORE_ID } = useStoreContext()
  const [isHROnly, setIsHROnly] = React.useState(false)
  React.useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!user) return
      supabase.from('profiles').select('role').eq('id', user.id).single()
        .then(({ data }) => { if (data?.role === 'hr_admin') setIsHROnly(true) })
    })
  }, [])
  const router = useRouter()
  const [startDate, setStartDate] = useState(lastMonthStart())
  const [endDate, setEndDate] = useState(lastMonthEnd())
  const [loading, setLoading] = useState<string | null>(null)
  const [singleDate, setSingleDate] = useState(false)
  const handleStartDate = (val: string) => { setStartDate(val); if (singleDate) setEndDate(val) }
  const handleSingleDate = (on: boolean) => { setSingleDate(on); if (on) setEndDate(startDate) }
  const guard = () => { if (!STORE_ID) { alert('Store not ready — try again in a moment.'); return false } return true }

  const dateLabel = `${startDate} to ${endDate}`

  // ── AI Monthly Report state ───────────────────────────────────────────────
  const now = new Date()
  const [aiMonth, setAiMonth] = React.useState(now.getMonth() === 0 ? 12 : now.getMonth())
  const [aiYear, setAiYear] = React.useState(now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear())
  const [aiLoading, setAiLoading] = React.useState(false)
  const [aiReport, setAiReport] = React.useState<string | null>(null)
  const [reportData, setReportData] = React.useState<any>(null)
  const [aiError, setAiError] = React.useState<string | null>(null)
  const [savedReports, setSavedReports] = React.useState<any[]>([])
  const [aiTab, setAiTab] = React.useState<'generate' | 'history'>('generate')
  const [userId, setUserId] = React.useState<string | null>(null)

  React.useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => { if (user) setUserId(user.id) })
  }, [])

  React.useEffect(() => {
    if (!STORE_ID) return
    fetch(`/api/monthly-report?storeId=${STORE_ID}&limit=12`)
      .then(r => r.json()).then(d => { if (d.reports) setSavedReports(d.reports) })
      .catch(() => {})
  }, [STORE_ID])

  async function generateAIReport() {
    if (!STORE_ID) { alert('Store not ready'); return }
    setAiLoading(true); setAiError(null); setAiReport(null); setReportData(null)
    try {
      const res = await fetch('/api/monthly-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ storeId: STORE_ID, month: aiMonth, year: aiYear, userId }),
      })
      // Safely parse JSON — a Vercel timeout or server crash returns plain-text
      let data: any
      const rawText = await res.text()
      try { data = JSON.parse(rawText) } catch {
        if (res.status === 504 || res.status === 408) throw new Error('Report generation timed out. Please try again — it usually works on the second attempt.')
        throw new Error(`Server returned an unexpected response (HTTP ${res.status}). Please try again.`)
      }
      if (!res.ok) throw new Error(data.error ?? 'Generation failed')
      setAiReport(data.report)
      if (data.dataSnapshot) setReportData(data.dataSnapshot)
      // Refresh history
      fetch(`/api/monthly-report?storeId=${STORE_ID}&limit=12`)
        .then(r => r.json()).then(d => { if (d.reports) setSavedReports(d.reports) })
    } catch (e: any) {
      setAiError(e.message)
    } finally {
      setAiLoading(false)
    }
  }

  async function run(key: string, fn: () => Promise<void>) {
    if (!guard()) return
    setLoading(key); try { await fn() } catch (e: any) { alert('Error: ' + e.message) } finally { setLoading(null) }
  }


  // ── VAT RETURN (VAT 201) ────────────────────────────────────────────────────
  async function vatReturn() {
    if (!STORE_ID) return

    // 1. Output VAT — cash-ups (sales collected in period)
    const { data: cashUps } = await supabase
      .from('cash_ups').select('cash_up_total')
      .eq('store_id', STORE_ID).eq('status', 'signed_off')
      .gte('cash_up_date', startDate).lte('cash_up_date', endDate)

    const totalSalesIncl = (cashUps || []).reduce((s: number, c: any) => s + Number(c.cash_up_total || 0), 0)
    const outputVAT = totalSalesIncl - totalSalesIncl / 1.15
    const totalSalesExcl = totalSalesIncl / 1.15

    // 2. Quick expenses VAT (cash purchases)
    const { data: qe } = await supabase
      .from('expenses').select('amount,vat_amount,category_name')
      .eq('store_id', STORE_ID)
      .gte('expense_date', startDate).lte('expense_date', endDate)
    const qeVAT = (qe || []).reduce((s: number, e: any) => s + Number(e.vat_amount || 0), 0)

    // 3. Invoice / supplier VAT — use total_vat directly from invoices (no invoice_lines needed)
    const { data: invData } = await supabase
      .from('invoices').select('supplier,total_amount,total_vat')
      .eq('store_id', STORE_ID).in('status', ['received', 'paid'])
      .gte('invoice_date', startDate).lte('invoice_date', endDate)

    // Group input VAT by supplier
    const supMap = new Map<string, { name: string; totalIncl: number; vatAmt: number; zeroRated: number }>()
    for (const inv of invData || []) {
      const vatAmt = Number(inv.total_vat || 0)
      const totalIncl = Number(inv.total_amount || 0)
      const zeroRated = vatAmt === 0 ? totalIncl : 0
      const key = inv.supplier || 'Unknown Supplier'
      const ex = supMap.get(key)
      if (ex) { ex.totalIncl += totalIncl; ex.vatAmt += vatAmt; ex.zeroRated += zeroRated }
      else supMap.set(key, { name: key, totalIncl, vatAmt, zeroRated })
    }

    const supRows = Array.from(supMap.values()).sort((a, b) => b.vatAmt - a.vatAmt)
    const invoiceInputVAT = supRows.reduce((s, r) => s + r.vatAmt, 0)
    const totalInputVAT = invoiceInputVAT + qeVAT
    const netVAT = outputVAT - totalInputVAT
    const payable = netVAT > 0

    const bg = payable ? '#fff3cd' : '#d4edda'
    const border = payable ? '#ffc107' : '#28a745'
    const textCol = payable ? '#856404' : '#155724'

    const supTableRows = supRows.map(r => `
      <tr>
        <td>${r.name}</td>
        <td style="text-align:right">${fmt(r.totalIncl)}</td>
        <td style="text-align:right;color:#c0392b">${fmt(r.vatAmt)}</td>
        <td style="text-align:right;color:#888">${r.zeroRated > 0 ? fmt(r.zeroRated) : '—'}</td>
      </tr>`).join('')

    const html = `
<h2 style="font-size:16px;margin:0 0 12px">Output VAT (Tax Collected on Sales)</h2>
<table>
  <tbody>
    <tr><td>Total Sales (Incl. VAT)</td><td style="text-align:right"><strong>${fmt(totalSalesIncl)}</strong></td></tr>
    <tr><td style="color:#888">Sales (Excl. VAT)</td><td style="text-align:right;color:#888">${fmt(totalSalesExcl)}</td></tr>
    <tr class="total"><td>Output VAT @ 15%</td><td style="text-align:right;color:#1a5c38">${fmt(outputVAT)}</td></tr>
  </tbody>
</table>

<h2 style="font-size:16px;margin:24px 0 12px">Input VAT (Tax Paid on Purchases)</h2>
${supRows.length ? `<table>
  <thead>
    <tr><th>Supplier</th><th>Total (Incl.)</th><th>VAT (15%)</th><th>Zero-Rated</th></tr>
  </thead>
  <tbody>
    ${supTableRows}
    ${qeVAT > 0 ? `<tr><td>Quick / Cash Expenses</td><td></td><td style="text-align:right;color:#c0392b">${fmt(qeVAT)}</td><td></td></tr>` : ''}
  </tbody>
  <tfoot>
    <tr class="total"><td colspan="2">Total Input VAT</td><td style="text-align:right;color:#c0392b">${fmt(totalInputVAT)}</td><td></td></tr>
  </tfoot>
</table>` : `<p style="color:#888">No supplier invoices found for this period.${qeVAT > 0 ? ` Quick expenses VAT: ${fmt(qeVAT)}` : ''}</p>`}

<div style="margin-top:24px;padding:20px;background:${bg};border:2px solid ${border};border-radius:8px;text-align:center;print-color-adjust:exact;-webkit-print-color-adjust:exact">
  <div style="font-size:12px;color:${textCol};margin-bottom:4px">NET VAT POSITION</div>
  <div style="font-size:28px;font-weight:800;color:${textCol}">${fmt(Math.abs(netVAT))}</div>
  <div style="font-size:14px;font-weight:700;color:${textCol};margin-top:4px">${payable ? '⚠️ PAYABLE TO SARS' : '✅ REFUNDABLE FROM SARS'}</div>
  <div style="font-size:11px;color:${textCol};margin-top:8px;opacity:.8">Output VAT ${fmt(outputVAT)} − Input VAT ${fmt(totalInputVAT)} = ${netVAT >= 0 ? '' : '−'}${fmt(Math.abs(netVAT))}</div>
</div>

<div style="margin-top:16px;padding:12px;background:#fff8e1;border-left:4px solid #ffc107;font-size:11px;color:#666">
  <strong>⚠️ Important:</strong> This is a calculation aid only. Have a registered tax practitioner verify all figures before submitting to SARS.
  Ensure zero-rated and exempt supplies are correctly classified. A VAT registration number and official VAT 201 form are required for SARS submission.
</div>`

    printPDF('VAT Return (VAT 201)', html, dateLabel)
  }

  // ── INCOME & EXPENSES STATEMENT (P&L) ──────────────────────────────────────
  async function incomeStatement() {
    const VAT = 0.15

    // Step 1: get invoice IDs (same as analytics — status must be received or paid)
    const { data: invIdsData } = await supabase.from('invoices').select('id,supplier,total_amount')
      .eq('store_id', STORE_ID).in('status', ['received', 'paid'])
      .gte('invoice_date', startDate).lte('invoice_date', endDate)
    const invIds = (invIdsData || []).map((r: any) => r.id)

    // Step 2: fetch all data using same queries as analytics page
    const [
      { data: cashUps },
      { data: invLines },
      { data: quickExp },
      { data: wages },
      { data: storeData },
      { data: empRates },
    ] = await Promise.all([
      supabase.from('cash_ups').select('cash_up_date,cash_up_total,payouts')
        .eq('store_id', STORE_ID).neq('status', 'draft')
        .gte('cash_up_date', startDate).lte('cash_up_date', endDate),
      invIds.length
        ? supabase.from('invoice_lines').select('amount,vat_amount,category_key,invoice_id')
            .eq('store_id', STORE_ID).in('invoice_id', invIds)
        : Promise.resolve({ data: [] }),
      supabase.from('expenses').select('expense_date,category_name,category_key,amount')
        .eq('store_id', STORE_ID).gte('expense_date', startDate).lte('expense_date', endDate),
      supabase.from('wage_payments').select('gross_pay,uif_employer,net_pay')
        .eq('store_id', STORE_ID).gte('paid_date', startDate).lte('paid_date', endDate),
      supabase.from('stores').select('name,city').eq('id', STORE_ID).single(),
      supabase.from('employees').select('id,hourly_rate').eq('store_id', STORE_ID).eq('is_active', true),
    ])

    const storeName = storeData?.name || 'Mochachos Hartswater'
    const storeCity = storeData?.city || ''

    // INCOME — using cash_up_total (same as analytics)
    // Payouts NOT deducted here — they are already captured as supplier invoices/expenses (double entry if deducted)
    const salesInclVAT = (cashUps || []).reduce((s: number, r: any) => s + Number(r.cash_up_total || 0), 0)
    const salesExclVAT = salesInclVAT / (1 + VAT)

    // COGS category keys — covers all variants used in the system
    const COGS_KEYS = ['cost_of_sales', 'stock', 'cogs', 'food_beverage', 'stock_cogs', 'food', 'packaging', '']
    const isCogs = (k: string) => COGS_KEYS.includes(k.toLowerCase()) || k.toLowerCase().startsWith('stock') || k.toLowerCase().startsWith('food')

    const hasLines = (invLines || []).length > 0
    let cogsTotal = 0
    const cogsBySupplier: Record<string, number> = {}

    if (hasLines) {
      const cogsLines = (invLines || []).filter((l: any) => isCogs(l.category_key || ''))
      cogsTotal = cogsLines.reduce((s: number, l: any) => s + Number(l.amount || 0) - Number(l.vat_amount || 0), 0)
      cogsLines.forEach((l: any) => {
        const inv = (invIdsData || []).find((i: any) => i.id === l.invoice_id)
        const sup = inv?.supplier || 'Supplier'
        cogsBySupplier[sup] = (cogsBySupplier[sup] || 0) + Number(l.amount || 0) - Number(l.vat_amount || 0)
      })
    } else {
      ;(invIdsData || []).forEach((i: any) => {
        const exclVat = Number(i.total_amount || 0) / (1 + VAT)
        cogsBySupplier[i.supplier || 'Supplier'] = (cogsBySupplier[i.supplier || 'Supplier'] || 0) + exclVat
        cogsTotal += exclVat
      })
    }
    const cogsInvoices = Object.entries(cogsBySupplier)

    // OPERATING EXPENSES — non-COGS invoice lines only (no quick expenses here — shown separately)
    const opByCategory: Record<string, number> = {}
    ;(invLines || []).filter((l: any) => !isCogs(l.category_key || '')).forEach((l: any) => {
      const cat = l.category_key || 'other'
      opByCategory[cat] = (opByCategory[cat] || 0) + Number(l.amount || 0) - Number(l.vat_amount || 0)
    })
    const opInvoiceTotal = Object.values(opByCategory).reduce((s: number, v: any) => s + v, 0)

    // Quick expenses by category
    const quickByCategory: Record<string, number> = {}
    ;(quickExp || []).forEach(e => {
      const cat = e.category_name || 'Other'
      quickByCategory[cat] = (quickByCategory[cat] || 0) + Number(e.amount || 0)
    })
    const quickTotal = Object.values(quickByCategory).reduce((s, v) => s + v, 0)

    // Wages from wage_payments; if none paid yet estimate from attendance (same as analytics)
    const wagesGross = (wages || []).reduce((s: number, r: any) => s + Number(r.gross_pay || 0), 0)
    const uifEmployer = (wages || []).reduce((s: number, r: any) => s + Number(r.uif_employer || 0), 0)
    let estimatedWages = 0
    let isWageEstimate = false
    if (wagesGross === 0 && (empRates || []).length > 0) {
      const rateMap: Record<string, number> = {}
      const empIds = (empRates || []).map((e: any) => { rateMap[e.id] = Number(e.hourly_rate || 0); return e.id })
      const { data: attData } = await supabase.from('attendance').select('employee_id,hours_worked')
        .in('employee_id', empIds).gte('work_date', startDate).lte('work_date', endDate)
      estimatedWages = (attData || []).reduce((s: number, a: any) => s + Number(a.hours_worked || 0) * (rateMap[a.employee_id] || 0), 0)
      isWageEstimate = estimatedWages > 0
    }
    const displayWages = wagesGross > 0 ? wagesGross : estimatedWages
    const displayUIF = wagesGross > 0 ? uifEmployer : displayWages * 0.01
    const totalWages = displayWages + displayUIF

    // Calculations
    const totalIncome = salesExclVAT  // clean revenue, payouts excluded (already in expenses)
    const grossProfit = totalIncome - cogsTotal
    const grossMargin = totalIncome > 0 ? (grossProfit / totalIncome * 100) : 0
    const totalOpEx = opInvoiceTotal + quickTotal + totalWages
    const netProfit = grossProfit - totalOpEx
    const netMargin = totalIncome > 0 ? (netProfit / totalIncome * 100) : 0

    const fmtR = (n: number) => 'R ' + Math.abs(n).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    const fmtPct = (n: number) => n.toFixed(1) + '%'
    const row = (label: string, value: number, bold = false, indent = false, isTotal = false, highlight = '') => {
      const trStyle = (isTotal ? 'border-top:2px solid #1a5c38;' : '') + (highlight ? 'background:' + highlight + ';' : '')
      const td1Style = 'padding:6px 12px;' + (indent ? 'padding-left:28px;' : '') + (bold ? 'font-weight:700;' : '') + 'font-size:12px;'
      const td2Style = 'padding:6px 12px;text-align:right;' + (bold ? 'font-weight:800;' : '') + 'font-size:12px;white-space:nowrap;'
      const valStr = value < 0 ? '(' + fmtR(value) + ')' : fmtR(value)
      return '<tr style="' + trStyle + '"><td style="' + td1Style + '">' + label + '</td><td style="' + td2Style + '">' + valStr + '</td><td style="padding:6px 12px;text-align:right;font-size:11px;color:#888;"></td></tr>'
    }
    const divider = (label: string) => `
      <tr><td colspan="3" style="padding:14px 12px 4px;font-weight:800;font-size:11px;text-transform:uppercase;letter-spacing:0.8px;color:#1a5c38;border-top:1px solid #e5e7eb;">${label}</td></tr>`
    const spacer = () => `<tr><td colspan="3" style="padding:4px;"></td></tr>`

    const html = `
      <div style="max-width:680px;margin:0 auto;font-family:Arial,sans-serif;">
        <!-- Header -->
        <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:20px;padding-bottom:16px;border-bottom:3px solid #1a5c38;">
          <div>
            <div style="font-size:22px;font-weight:800;color:#1a5c38;">${storeName}</div>
            <div style="font-size:13px;color:#666;margin-top:2px;">${storeCity ? storeCity + ' · ' : ''}VAT Registered</div>
          </div>
          <div style="text-align:right;">
            <div style="font-size:16px;font-weight:800;color:#111;">Income &amp; Expenses Statement</div>
            <div style="font-size:12px;color:#666;margin-top:2px;">${startDate} to ${endDate}</div>
            <div style="font-size:11px;color:#9ca3af;margin-top:2px;">Generated ${new Date().toLocaleString('en-ZA')}</div>
          </div>
        </div>

        <table style="width:100%;border-collapse:collapse;">
          <!-- INCOME -->
          ${divider('Income')}
          ${row('Sales (excl. VAT)', salesExclVAT, false, true)}
          ${row('Total Income', salesExclVAT, true, false, true, '#f0fdf4')}
          ${spacer()}

          <!-- COST OF GOODS SOLD -->
          ${divider('Cost of Goods Sold')}
          ${cogsInvoices.length === 0
            ? '<tr><td colspan="3" style="padding:6px 28px;color:#9ca3af;font-size:12px;font-style:italic;">No supplier invoices for this period</td></tr>'
            : cogsInvoices.map(([sup, val]) => row(sup, val as number, false, true)).join('')
            }
          ${row('Total Cost of Goods Sold', cogsTotal, true, false, true, '#fef2f2')}
          ${spacer()}

          <!-- GROSS PROFIT -->
          <tr>
            <td style="padding:10px 12px;font-weight:800;font-size:13px;color:#fff;background:#1a5c38;">GROSS PROFIT</td>
            <td style="padding:10px 12px;text-align:right;font-weight:800;font-size:13px;color:#fff;background:#1a5c38;">${grossProfit < 0 ? '(' + fmtR(grossProfit) + ')' : fmtR(grossProfit)}</td>
            <td style="padding:10px 12px;text-align:right;font-size:12px;color:rgba(255,255,255,0.7);background:#1a5c38;">${fmtPct(grossMargin)} margin</td>
          </tr>
          ${spacer()}

          <!-- OPERATING EXPENSES -->
          ${divider('Operating Expenses')}

          <!-- Wages -->
          <tr><td colspan="3" style="padding:6px 12px 2px;font-weight:700;font-size:11px;color:#374151;">Labour</td></tr>
          ${row((isWageEstimate ? 'Gross Wages (est.)' : 'Gross Wages'), displayWages, false, true)}
          ${row('UIF (Employer Contribution)', displayUIF, false, true)}
          ${row((isWageEstimate ? 'Total Labour (est.)' : 'Total Labour'), totalWages, true, false, false, '#fafafa')}
          ${spacer()}

          <!-- Operating invoices by category -->
          ${Object.entries(opByCategory).length > 0 ? `
            <tr><td colspan="3" style="padding:6px 12px 2px;font-weight:700;font-size:11px;color:#374151;">Operating Expenses (Invoices)</td></tr>
            ${Object.entries(opByCategory).map(([cat, val]) => row(cat, val, false, true)).join('')}
            ${row('Total Operating Invoices', opInvoiceTotal, true, false, false, '#fafafa')}
            ${spacer()}
          ` : ''}

          <!-- Quick expenses by category -->
          ${Object.entries(quickByCategory).length > 0 ? `
            <tr><td colspan="3" style="padding:6px 12px 2px;font-weight:700;font-size:11px;color:#374151;">Quick Expenses</td></tr>
            ${Object.entries(quickByCategory).map(([cat, val]) => row(cat, val, false, true)).join('')}
            ${row('Total Quick Expenses', quickTotal, true, false, false, '#fafafa')}
            ${spacer()}
          ` : ''}

          ${row('Total Operating Expenses', totalOpEx, true, false, true, '#fef2f2')}
          ${spacer()}

          <!-- NET PROFIT -->
          <tr>
            <td style="padding:12px 12px;font-weight:800;font-size:14px;color:#fff;background:${netProfit >= 0 ? '#1a5c38' : '#dc2626'};">NET ${netProfit >= 0 ? 'PROFIT' : 'LOSS'}</td>
            <td style="padding:12px 12px;text-align:right;font-weight:800;font-size:14px;color:#fff;background:${netProfit >= 0 ? '#1a5c38' : '#dc2626'};">${netProfit < 0 ? '(' + fmtR(netProfit) + ')' : fmtR(netProfit)}</td>
            <td style="padding:12px 12px;text-align:right;font-size:12px;color:rgba(255,255,255,0.8);background:${netProfit >= 0 ? '#1a5c38' : '#dc2626'};">${fmtPct(netMargin)} margin</td>
          </tr>
        </table>

        <!-- Summary boxes -->
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px;margin-top:24px;">
          <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:14px;text-align:center;">
            <div style="font-size:11px;color:#166534;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;">Total Income</div>
            <div style="font-size:16px;font-weight:800;color:#166534;margin-top:4px;">${fmtR(totalIncome)}</div>
          </div>
          <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:10px;padding:14px;text-align:center;">
            <div style="font-size:11px;color:#991b1b;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;">Total Expenses</div>
            <div style="font-size:16px;font-weight:800;color:#991b1b;margin-top:4px;">${fmtR(cogsTotal + totalOpEx)}</div>
          </div>
          <div style="background:${netProfit >= 0 ? '#f0fdf4' : '#fef2f2'};border:1px solid ${netProfit >= 0 ? '#bbf7d0' : '#fecaca'};border-radius:10px;padding:14px;text-align:center;">
            <div style="font-size:11px;color:${netProfit >= 0 ? '#166534' : '#991b1b'};font-weight:700;text-transform:uppercase;letter-spacing:0.5px;">Net ${netProfit >= 0 ? 'Profit' : 'Loss'}</div>
            <div style="font-size:16px;font-weight:800;color:${netProfit >= 0 ? '#166534' : '#991b1b'};margin-top:4px;">${fmtR(netProfit)}</div>
          </div>
        </div>

        <div style="margin-top:40px;padding-top:16px;border-top:1px solid #e5e7eb;display:grid;grid-template-columns:1fr 1fr;gap:40px;">
          <div style="border-top:1px solid #999;padding-top:8px;text-align:center;font-size:11px;color:#666;">Authorised Signature</div>
          <div style="border-top:1px solid #999;padding-top:8px;text-align:center;font-size:11px;color:#666;">Date</div>
        </div>
        <div style="margin-top:20px;text-align:center;font-size:10px;color:#aaa;">
          Generated by CompliTrack &middot; complitrack.co.za &middot; All figures exclude VAT unless stated
        </div>
      </div>`

    printPDF('Income & Expenses Statement', html, dateLabel)
  }

  // ── FINANCIAL REPORTS ──────────────────────────────────────────────────────
  async function salesReport(fmt_: 'csv' | 'excel' | 'pdf') {
    const { data } = await supabase.from('cash_ups').select('cash_up_date,cash_up_total,a_total,bank_total,eft_total,payouts,float_total,variance,status,signed_by_name,notes').eq('store_id', STORE_ID).gte('cash_up_date', startDate).lte('cash_up_date', endDate).order('cash_up_date')
    const rows = (data || []).map(r => ({ Date: r.cash_up_date, 'Sales (incl VAT)': Number(r.cash_up_total || 0).toFixed(2), 'Sales (ex-VAT)': (Number(r.cash_up_total || 0) / 1.15).toFixed(2), 'VAT (15%)': (Number(r.cash_up_total || 0) * 0.15 / 1.15).toFixed(2), 'A Total': Number(r.a_total || 0).toFixed(2), 'Bank': Number(r.bank_total || 0).toFixed(2), 'EFT': Number(r.eft_total || 0).toFixed(2), Variance: Number(r.variance || 0).toFixed(2), 'Signed By': r.signed_by_name || '', Status: r.status || '', Notes: r.notes || '' }))
    const total = (data || []).reduce((s, r) => s + Number(r.cash_up_total || 0), 0)
    const totals = { Date: 'TOTAL', 'Sales (incl VAT)': total.toFixed(2), 'Sales (ex-VAT)': (total / 1.15).toFixed(2), 'VAT (15%)': (total * 0.15 / 1.15).toFixed(2), 'A Total': '', 'Bank': '', 'EFT': '', Variance: '', 'Signed By': '', Status: '', Notes: '' }
    if (fmt_ === 'csv') downloadCSV(rows, `Sales_Report_${startDate}`)
    else if (fmt_ === 'excel') downloadExcel([{ name: 'Sales', rows }], `Sales_Report_${startDate}`)
    else printPDF('Cash-Up Sales Report', tableHTML(rows, totals), dateLabel)
  }

  async function expensesReport(fmt_: 'csv' | 'excel' | 'pdf') {
    const [{ data: exp }, { data: inv }] = await Promise.all([
      supabase.from('expenses').select('expense_date,category_name,description,amount,vat_amount,supplier,invoice_number,payment_method').eq('store_id', STORE_ID).gte('expense_date', startDate).lte('expense_date', endDate).order('expense_date'),
      supabase.from('invoices').select('invoice_date,supplier,invoice_number,total_amount,total_vat,status,payment_method').eq('store_id', STORE_ID).in('status', ['received', 'paid']).gte('invoice_date', startDate).lte('invoice_date', endDate).order('invoice_date'),
    ])
    const expRows = (exp || []).map(r => ({ Date: r.expense_date, Type: 'Quick Expense', Category: r.category_name || '', Description: r.description || '', Supplier: r.supplier || '', 'Invoice #': r.invoice_number || '', 'Amount (excl VAT)': Number(r.amount || 0).toFixed(2), VAT: Number(r.vat_amount || 0).toFixed(2), 'Amount (incl VAT)': (Number(r.amount || 0) + Number(r.vat_amount || 0)).toFixed(2), 'Payment Method': r.payment_method || '' }))
    const invRows = (inv || []).map(r => ({ Date: r.invoice_date, Type: 'Supplier Invoice', Category: 'Supplier Bill', Description: '', Supplier: r.supplier || '', 'Invoice #': r.invoice_number || '', 'Amount (excl VAT)': (Number(r.total_amount || 0) - Number(r.total_vat || 0)).toFixed(2), VAT: Number(r.total_vat || 0).toFixed(2), 'Amount (incl VAT)': Number(r.total_amount || 0).toFixed(2), 'Payment Method': r.payment_method || '' }))
    const rows = [...expRows, ...invRows].sort((a, b) => a.Date.localeCompare(b.Date))
    if (fmt_ === 'csv') downloadCSV(rows, `Expenses_Report_${startDate}`)
    else if (fmt_ === 'excel') downloadExcel([{ name: 'Expenses', rows: expRows }, { name: 'Supplier Invoices', rows: invRows }], `Expenses_Report_${startDate}`)
    else printPDF('Expenses Report', tableHTML(rows), dateLabel)
  }

  async function invoiceReport(fmt_: 'csv' | 'excel' | 'pdf') {
    const { data: invs } = await supabase.from('invoices').select('invoice_date,due_date,supplier,invoice_number,total_amount,total_vat,status,payment_method,notes').eq('store_id', STORE_ID).gte('invoice_date', startDate).lte('invoice_date', endDate).order('invoice_date')
    const rows = (invs || []).map(r => ({ Date: r.invoice_date, 'Due Date': r.due_date || '', Supplier: r.supplier || '', 'Invoice #': r.invoice_number || '', Status: r.status || '', 'Total (excl VAT)': (Number(r.total_amount || 0) - Number(r.total_vat || 0)).toFixed(2), VAT: Number(r.total_vat || 0).toFixed(2), 'Total (incl VAT)': Number(r.total_amount || 0).toFixed(2), 'Payment Method': r.payment_method || '', Notes: r.notes || '' }))
    if (fmt_ === 'csv') downloadCSV(rows, `Invoices_${startDate}`)
    else if (fmt_ === 'excel') downloadExcel([{ name: 'Invoices', rows }], `Invoices_${startDate}`)
    else printPDF('Supplier Invoice Report', tableHTML(rows), dateLabel)
  }

  async function outstandingBillsReport(fmt_: 'csv' | 'excel' | 'pdf') {
    const { data } = await supabase.from('invoices').select('invoice_date,due_date,supplier,invoice_number,total_amount,notes').eq('store_id', STORE_ID).eq('status', 'received').order('due_date', { ascending: true, nullsFirst: false })
    const today_ = today()
    const rows = (data || []).map(r => ({ Supplier: r.supplier || '', 'Invoice #': r.invoice_number || '', 'Invoice Date': r.invoice_date, 'Due Date': r.due_date || 'No due date', 'Days Overdue': r.due_date && r.due_date < today_ ? Math.round((new Date(today_).getTime() - new Date(r.due_date).getTime()) / 86400000) : 0, 'Amount (incl VAT)': Number(r.total_amount || 0).toFixed(2), Notes: r.notes || '' }))
    const total = (data || []).reduce((s, r) => s + Number(r.total_amount || 0), 0)
    if (fmt_ === 'csv') downloadCSV(rows, `Outstanding_Bills`)
    else if (fmt_ === 'excel') downloadExcel([{ name: 'Outstanding Bills', rows }], `Outstanding_Bills`)
    else printPDF('Outstanding Bills', tableHTML(rows, { Supplier: 'TOTAL', 'Invoice #': '', 'Invoice Date': '', 'Due Date': '', 'Days Overdue': '', 'Amount (incl VAT)': total.toFixed(2), Notes: '' }), 'As of ' + today_)
  }

  // ── LABOUR / PAYROLL ───────────────────────────────────────────────────────
  async function payrollReport(fmt_: 'csv' | 'excel' | 'pdf') {
    const { data } = await supabase.from('wage_payments').select('paid_date,payment_method,gross_pay,net_pay,uif_employee,uif_employer,employee_id,period').eq('store_id', STORE_ID).gte('paid_date', startDate).lte('paid_date', endDate).order('paid_date')
    const empIds = [...new Set((data || []).map(r => r.employee_id).filter(Boolean))]
    const { data: emps } = empIds.length ? await supabase.from('employees').select('id,full_name,id_number,role').in('id', empIds) : { data: [] }
    const empMap: Record<string, any> = {}; (emps || []).forEach(e => empMap[e.id] = e)
    const rows = (data || []).map(r => { const e = empMap[r.employee_id] || {}; return { Period: r.period, 'Pay Date': r.paid_date, 'Employee': e.full_name || r.employee_id || '', 'ID Number': e.id_number || '', Role: e.role || '', 'Gross Pay': Number(r.gross_pay || 0).toFixed(2), 'UIF Employee': Number(r.uif_employee || 0).toFixed(2), 'Net Pay': Number(r.net_pay || 0).toFixed(2), 'UIF Employer': Number(r.uif_employer || 0).toFixed(2), 'Payment Method': r.payment_method || '' } })
    const grossTotal = (data || []).reduce((s, r) => s + Number(r.gross_pay || 0), 0)
    const netTotal = (data || []).reduce((s, r) => s + Number(r.net_pay || 0), 0)
    const uifEmpTotal = (data || []).reduce((s, r) => s + Number(r.uif_employee || 0), 0)
    const uifErTotal = (data || []).reduce((s, r) => s + Number(r.uif_employer || 0), 0)
    const totals = { Period: 'TOTAL', 'Pay Date': '', Employee: '', 'ID Number': '', Role: '', 'Gross Pay': grossTotal.toFixed(2), 'UIF Employee': uifEmpTotal.toFixed(2), 'Net Pay': netTotal.toFixed(2), 'UIF Employer': uifErTotal.toFixed(2), 'Payment Method': '' }
    if (fmt_ === 'csv') downloadCSV(rows, `Payroll_${startDate}`)
    else if (fmt_ === 'excel') downloadExcel([{ name: 'Payroll', rows }], `Payroll_${startDate}`)
    else printPDF('Monthly Payroll Report', tableHTML(rows, totals), dateLabel)
  }

  async function attendanceReport(fmt_: 'csv' | 'excel' | 'pdf') {
    const { data } = await supabase.from('attendance').select('work_date,clock_in,clock_out,hours_worked,is_late,employee_id').eq('store_id', STORE_ID).gte('work_date', startDate).lte('work_date', endDate).order('work_date')
    const empIds = [...new Set((data || []).map(r => r.employee_id).filter(Boolean))]
    const { data: emps } = empIds.length ? await supabase.from('employees').select('id,full_name,role').in('id', empIds) : { data: [] }
    const empMap: Record<string, any> = {}; (emps || []).forEach(e => empMap[e.id] = e)
    const rows = (data || []).map(r => { const e = empMap[r.employee_id] || {}; const h = Number(r.hours_worked || 0); return { Date: r.work_date, Employee: e.full_name || '', Role: e.role || '', 'Clock In': r.clock_in || '', 'Clock Out': r.clock_out || '', Hours: h.toFixed(2), 'Hrs (formatted)': `${Math.floor(h)}h ${Math.round((h % 1) * 60)}m`, Late: r.is_late ? 'Yes' : 'No' } })
    if (fmt_ === 'csv') downloadCSV(rows, `Attendance_${startDate}`)
    else if (fmt_ === 'excel') downloadExcel([{ name: 'Attendance', rows }], `Attendance_${startDate}`)
    else printPDF('Attendance Register', tableHTML(rows), dateLabel)
  }

  async function uifReport(fmt_: 'csv' | 'excel' | 'pdf') {
    const { data } = await supabase.from('wage_payments').select('period,gross_pay,uif_employee,uif_employer,employee_id').eq('store_id', STORE_ID).gte('paid_date', startDate).lte('paid_date', endDate)
    const empIds = [...new Set((data || []).map(r => r.employee_id).filter(Boolean))]
    const { data: emps } = empIds.length ? await supabase.from('employees').select('id,full_name,id_number').in('id', empIds) : { data: [] }
    const empMap: Record<string, any> = {}; (emps || []).forEach(e => empMap[e.id] = e)
    const rows = (data || []).map(r => { const e = empMap[r.employee_id] || {}; return { Period: r.period, 'Employee Name': e.full_name || '', 'ID Number': e.id_number || '', 'Gross Remuneration': Number(r.gross_pay || 0).toFixed(2), 'UIF Employee (1%)': Number(r.uif_employee || 0).toFixed(2), 'UIF Employer (1%)': Number(r.uif_employer || 0).toFixed(2), 'Total UIF': (Number(r.uif_employee || 0) + Number(r.uif_employer || 0)).toFixed(2) } })
    const total = (data || []).reduce((s, r) => s + Number(r.uif_employee || 0) + Number(r.uif_employer || 0), 0)
    if (fmt_ === 'csv') downloadCSV(rows, `UIF_Schedule_${startDate}`)
    else if (fmt_ === 'excel') downloadExcel([{ name: 'UIF Schedule', rows }], `UIF_Schedule_${startDate}`)
    else printPDF('UIF Schedule (for SARS)', tableHTML(rows, { Period: 'TOTAL', 'Employee Name': '', 'ID Number': '', 'Gross Remuneration': '', 'UIF Employee (1%)': '', 'UIF Employer (1%)': '', 'Total UIF': total.toFixed(2) }), dateLabel)
  }

  // ── STOCK REPORTS ──────────────────────────────────────────────────────────
  async function stockValuationReport(fmt_: 'csv' | 'excel' | 'pdf') {
    const { data } = await supabase.from('stock_items').select('name,description,unit,current_qty,cost_price,price,supplier,category').eq('store_id', STORE_ID).eq('is_active', true).order('name')
    const rows = (data || []).map(r => ({ Item: r.description || r.name || '', Unit: r.unit || '', Supplier: r.supplier || '', 'On Hand': Number(r.current_qty || 0).toFixed(3), 'Cost Price': Number(r.cost_price || r.price || 0).toFixed(2), 'Total Value': (Number(r.current_qty || 0) * Number(r.cost_price || r.price || 0)).toFixed(2) }))
    const totalValue = rows.reduce((s, r) => s + parseFloat(r['Total Value']), 0)
    if (fmt_ === 'csv') downloadCSV(rows, `Stock_Valuation_${today()}`)
    else if (fmt_ === 'excel') downloadExcel([{ name: 'Stock Valuation', rows }], `Stock_Valuation_${today()}`)
    else printPDF('Stock Valuation Report', tableHTML(rows, { Item: 'TOTAL STOCK VALUE', Unit: '', Supplier: '', 'On Hand': '', 'Cost Price': '', 'Total Value': totalValue.toFixed(2) }), 'As of ' + today())
  }

  async function purchasesReport(fmt_: 'csv' | 'excel' | 'pdf') {
    const { data } = await supabase.from('stock_purchases').select('purchase_date,stock_item_id,item_name,qty_received,unit,unit_cost,total_cost,supplier').eq('store_id', STORE_ID).gte('purchase_date', startDate).lte('purchase_date', endDate).order('purchase_date')
    const rows = (data || []).map(r => ({ Date: r.purchase_date, Item: r.item_name || '', Supplier: r.supplier || '', 'Qty Received': Number(r.qty_received || 0).toFixed(3), Unit: r.unit || '', 'Unit Cost': Number(r.unit_cost || 0).toFixed(4), 'Total Cost': Number(r.total_cost || 0).toFixed(2) }))
    const total = (data || []).reduce((s, r) => s + Number(r.total_cost || 0), 0)
    if (fmt_ === 'csv') downloadCSV(rows, `Purchases_${startDate}`)
    else if (fmt_ === 'excel') downloadExcel([{ name: 'Purchases (GRV)', rows }], `Purchases_${startDate}`)
    else printPDF('Stock Purchases / GRV Report', tableHTML(rows, { Date: 'TOTAL', Item: '', Supplier: '', 'Qty Received': '', Unit: '', 'Unit Cost': '', 'Total Cost': total.toFixed(2) }), dateLabel)
  }

  async function wastageReport(fmt_: 'csv' | 'excel' | 'pdf') {
    const { data } = await supabase.from('stock_wastage').select('wastage_date,item_name,qty,unit,unit_cost,total_cost,reason,recorded_by').eq('store_id', STORE_ID).gte('wastage_date', startDate).lte('wastage_date', endDate).order('wastage_date')
    const rows = (data || []).map(r => ({ Date: r.wastage_date, Item: r.item_name || '', Qty: Number(r.qty || 0).toFixed(3), Unit: r.unit || '', 'Unit Cost': Number(r.unit_cost || 0).toFixed(4), 'Total Loss': Number(r.total_cost || 0).toFixed(2), Reason: r.reason || '', 'Recorded By': r.recorded_by || '' }))
    const total = (data || []).reduce((s, r) => s + Number(r.total_cost || 0), 0)
    if (fmt_ === 'csv') downloadCSV(rows, `Wastage_${startDate}`)
    else if (fmt_ === 'excel') downloadExcel([{ name: 'Wastage', rows }], `Wastage_${startDate}`)
    else printPDF('Stock Wastage Report', tableHTML(rows, { Date: 'TOTAL', Item: '', Qty: '', Unit: '', 'Unit Cost': '', 'Total Loss': total.toFixed(2), Reason: '', 'Recorded By': '' }), dateLabel)
  }

  async function stockMovementReport(fmt_: 'csv' | 'excel' | 'pdf') {
    const [{ data: purchases }, { data: issues }, { data: wastage }] = await Promise.all([
      supabase.from('stock_purchases').select('purchase_date,item_name,qty_received,unit,total_cost').eq('store_id', STORE_ID).gte('purchase_date', startDate).lte('purchase_date', endDate),
      supabase.from('stock_issues').select('issue_date,item_name,quantity,unit,issued_to').eq('store_id', STORE_ID).gte('issue_date', startDate).lte('issue_date', endDate),
      supabase.from('stock_wastage').select('wastage_date,item_name,qty,unit,total_cost').eq('store_id', STORE_ID).gte('wastage_date', startDate).lte('wastage_date', endDate),
    ])
    const purchRows = (purchases || []).map(r => ({ Date: r.purchase_date, Type: 'IN — Purchase', Item: r.item_name || '', Qty: `+${Number(r.qty_received || 0).toFixed(3)}`, Unit: r.unit || '', Value: Number(r.total_cost || 0).toFixed(2), Notes: '' }))
    const issueRows = (issues || []).map(r => ({ Date: r.issue_date, Type: 'OUT — Issue', Item: r.item_name || '', Qty: `-${Number(r.quantity || 0).toFixed(3)}`, Unit: r.unit || '', Value: '', Notes: r.issued_to || '' }))
    const wastRows = (wastage || []).map(r => ({ Date: r.wastage_date, Type: 'OUT — Wastage', Item: r.item_name || '', Qty: `-${Number(r.qty || 0).toFixed(3)}`, Unit: r.unit || '', Value: Number(r.total_cost || 0).toFixed(2), Notes: '' }))
    const rows = [...purchRows, ...issueRows, ...wastRows].sort((a, b) => a.Date.localeCompare(b.Date))
    if (fmt_ === 'csv') downloadCSV(rows, `Stock_Movement_${startDate}`)
    else if (fmt_ === 'excel') downloadExcel([{ name: 'All Movements', rows }, { name: 'Purchases', rows: purchRows }, { name: 'Issues', rows: issueRows }, { name: 'Wastage', rows: wastRows }], `Stock_Movement_${startDate}`)
    else printPDF('Stock Movement Report', tableHTML(rows), dateLabel)
  }

  // ── COMPLIANCE REPORTS ────────────────────────────────────────────────────
  async function complianceReport(fmt_: 'csv' | 'excel' | 'pdf') {
    const { data: sessions } = await supabase.from('daily_sessions').select('id,session_date,status,duration_seconds,session_type').eq('store_id', STORE_ID).eq('session_type', 'daily').gte('session_date', startDate).lte('session_date', endDate).order('session_date')
    const rows = await Promise.all((sessions || []).map(async s => {
      const [{ data: total }, { data: done }] = await Promise.all([
        supabase.from('checklist_items').select('id', { count: 'exact' }).eq('session_id', s.id),
        supabase.from('checklist_items').select('id', { count: 'exact' }).eq('session_id', s.id).eq('completed', true),
      ])
      const t = total?.length || 0, d = done?.length || 0, p = t > 0 ? Math.round(d / t * 100) : 0
      const dur = s.duration_seconds ? `${Math.floor(s.duration_seconds / 60)}m` : ''
      return { Date: s.session_date, Status: s.status || '', 'Tasks Completed': `${d}/${t}`, 'Compliance %': p + '%', Duration: dur, Result: p >= 90 ? 'PASS' : p >= 70 ? 'PARTIAL' : 'FAIL' }
    }))
    const avg = rows.length ? Math.round(rows.reduce((s, r) => s + parseInt(r['Compliance %']), 0) / rows.length) : 0
    if (fmt_ === 'csv') downloadCSV(rows, `Compliance_${startDate}`)
    else if (fmt_ === 'excel') downloadExcel([{ name: 'Compliance', rows }], `Compliance_${startDate}`)
    else printPDF('Compliance Session Report', tableHTML(rows, { Date: `AVG ${avg}%`, Status: '', 'Tasks Completed': '', 'Compliance %': avg + '%', Duration: '', Result: avg >= 90 ? 'PASS' : 'PARTIAL' }), dateLabel)
  }

  async function temperatureReport(fmt_: 'csv' | 'excel' | 'pdf') {
    const { data } = await supabase.from('temperature_logs').select('logged_at,equipment_name,temperature,min_temp,max_temp,is_compliant,notes,logged_by').eq('store_id', STORE_ID).gte('logged_at', startDate).lte('logged_at', endDate + 'T23:59:59').order('logged_at')
    const rows = (data || []).map(r => ({ 'Date/Time': r.logged_at?.replace('T', ' ').slice(0, 16) || '', Equipment: r.equipment_name || '', 'Temp (°C)': r.temperature, 'Min (°C)': r.min_temp || '', 'Max (°C)': r.max_temp || '', Compliant: r.is_compliant ? 'Yes' : 'No', Notes: r.notes || '', 'Logged By': r.logged_by || '' }))
    const violations = rows.filter(r => r.Compliant === 'No').length
    if (fmt_ === 'csv') downloadCSV(rows, `Temperature_Log_${startDate}`)
    else if (fmt_ === 'excel') downloadExcel([{ name: 'Temperature Log', rows }], `Temperature_Log_${startDate}`)
    else printPDF(`Temperature Log (${violations} violations)`, tableHTML(rows), dateLabel)
  }

  // ── HR REPORTS ─────────────────────────────────────────────────────────────
  async function employeeListReport(fmt_: 'csv' | 'excel' | 'pdf') {
    const { data } = await supabase.from('employees').select('full_name,id_number,role,phone,email,hourly_rate,pay_frequency,is_active').eq('store_id', STORE_ID).order('full_name')
    const rows = (data || []).map(r => ({ Name: r.full_name || '', 'ID Number': r.id_number || '', Role: r.role || '', Phone: r.phone || '', Email: r.email || '', 'Hourly Rate': Number(r.hourly_rate || 0).toFixed(2), 'Pay Frequency': r.pay_frequency || '', Active: r.is_active ? 'Yes' : 'No' }))
    if (fmt_ === 'csv') downloadCSV(rows, `Employees_${today()}`)
    else if (fmt_ === 'excel') downloadExcel([{ name: 'Employees', rows }], `Employees_${today()}`)
    else printPDF('Employee List', tableHTML(rows), 'As of ' + today())
  }

  async function leaveReport(fmt_: 'csv' | 'excel' | 'pdf') {
    const { data } = await supabase.from('employee_leave').select('employee_id,leave_type,start_date,end_date,status,paid_hours_per_day,notes').gte('start_date', startDate).lte('end_date', endDate).order('start_date')
    const empIds = [...new Set((data || []).map(r => r.employee_id).filter(Boolean))]
    const { data: emps } = empIds.length ? await supabase.from('employees').select('id,full_name').in('id', empIds) : { data: [] }
    const empMap: Record<string, string> = {}; (emps || []).forEach(e => empMap[e.id] = e.full_name)
    const rows = (data || []).map(r => ({ Employee: empMap[r.employee_id] || '', 'Leave Type': r.leave_type || '', 'Start Date': r.start_date, 'End Date': r.end_date, Status: r.status || '', 'Paid Hours/Day': r.paid_hours_per_day || 0, Notes: r.notes || '' }))
    if (fmt_ === 'csv') downloadCSV(rows, `Leave_${startDate}`)
    else if (fmt_ === 'excel') downloadExcel([{ name: 'Leave', rows }], `Leave_${startDate}`)
    else printPDF('Leave Summary', tableHTML(rows), dateLabel)
  }

  // ── COMBINED ACCOUNTANT PACK ───────────────────────────────────────────────
  async function accountantPack() {
    const [salesRes, expRes, invRes, payrollRes, purchRes, wastRes] = await Promise.all([
      supabase.from('cash_ups').select('cash_up_date,cash_up_total,a_total,bank_total,eft_total,variance,signed_by_name').eq('store_id', STORE_ID).gte('cash_up_date', startDate).lte('cash_up_date', endDate).order('cash_up_date'),
      supabase.from('expenses').select('expense_date,category_name,description,amount,vat_amount,supplier,invoice_number').eq('store_id', STORE_ID).gte('expense_date', startDate).lte('expense_date', endDate).order('expense_date'),
      supabase.from('invoices').select('invoice_date,supplier,invoice_number,total_amount,total_vat,status').eq('store_id', STORE_ID).in('status', ['received', 'paid']).gte('invoice_date', startDate).lte('invoice_date', endDate).order('invoice_date'),
      supabase.from('wage_payments').select('paid_date,period,gross_pay,net_pay,uif_employee,uif_employer,employee_id').eq('store_id', STORE_ID).gte('paid_date', startDate).lte('paid_date', endDate).order('paid_date'),
      supabase.from('stock_purchases').select('purchase_date,item_name,qty_received,unit,unit_cost,total_cost,supplier').eq('store_id', STORE_ID).gte('purchase_date', startDate).lte('purchase_date', endDate).order('purchase_date'),
      supabase.from('stock_wastage').select('wastage_date,item_name,qty,unit,total_cost,reason').eq('store_id', STORE_ID).gte('wastage_date', startDate).lte('wastage_date', endDate).order('wastage_date'),
    ])
    const empIds = [...new Set((payrollRes.data || []).map(r => r.employee_id).filter(Boolean))]
    const { data: emps } = empIds.length ? await supabase.from('employees').select('id,full_name,id_number').in('id', empIds) : { data: [] }
    const empMap: Record<string, any> = {}; (emps || []).forEach(e => empMap[e.id] = e)

    const sheets = [
      { name: 'Sales', rows: (salesRes.data || []).map(r => ({ Date: r.cash_up_date, 'Sales Incl VAT': Number(r.cash_up_total || 0).toFixed(2), 'Sales Ex-VAT': (Number(r.cash_up_total || 0) / 1.15).toFixed(2), 'VAT': (Number(r.cash_up_total || 0) * 0.15 / 1.15).toFixed(2) })) },
      { name: 'Quick Expenses', rows: (expRes.data || []).map(r => ({ Date: r.expense_date, Category: r.category_name || '', Description: r.description || '', Supplier: r.supplier || '', 'Invoice #': r.invoice_number || '', 'Amount Excl': Number(r.amount || 0).toFixed(2), VAT: Number(r.vat_amount || 0).toFixed(2) })) },
      { name: 'Supplier Invoices', rows: (invRes.data || []).map(r => ({ Date: r.invoice_date, Supplier: r.supplier || '', 'Invoice #': r.invoice_number || '', Status: r.status || '', 'Total Excl': (Number(r.total_amount || 0) - Number(r.total_vat || 0)).toFixed(2), VAT: Number(r.total_vat || 0).toFixed(2), 'Total Incl': Number(r.total_amount || 0).toFixed(2) })) },
      { name: 'Payroll', rows: (payrollRes.data || []).map(r => { const e = empMap[r.employee_id] || {}; return { Period: r.period, 'Pay Date': r.paid_date, Employee: e.full_name || '', 'ID Number': e.id_number || '', 'Gross Pay': Number(r.gross_pay || 0).toFixed(2), 'UIF Employee': Number(r.uif_employee || 0).toFixed(2), 'Net Pay': Number(r.net_pay || 0).toFixed(2), 'UIF Employer': Number(r.uif_employer || 0).toFixed(2) } }) },
      { name: 'Stock Purchases', rows: (purchRes.data || []).map(r => ({ Date: r.purchase_date, Item: r.item_name || '', Supplier: r.supplier || '', Qty: Number(r.qty_received || 0).toFixed(3), Unit: r.unit || '', 'Unit Cost': Number(r.unit_cost || 0).toFixed(4), 'Total Cost': Number(r.total_cost || 0).toFixed(2) })) },
      { name: 'Wastage', rows: (wastRes.data || []).map(r => ({ Date: r.wastage_date, Item: r.item_name || '', Qty: Number(r.qty || 0).toFixed(3), Unit: r.unit || '', 'Total Cost': Number(r.total_cost || 0).toFixed(2), Reason: r.reason || '' })) },
    ]
    downloadExcel(sheets, `CompliTrack_Accountant_Pack_${startDate}`)
  }

  // ── UI ─────────────────────────────────────────────────────────────────────
  const card: React.CSSProperties = { background: '#fff', borderRadius: 16, border: '1px solid #eef2ee', padding: 20, boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }

  function ReportCharts({ data }: { data: any }) {
    if (!data) return null
    const fmtR = (n: number) => `R ${Math.round(n).toLocaleString('en-ZA')}`
    const totalSales = data.sales?.total ?? 0
    const totalCosts = data.costs?.totalCosts ?? 0
    const supplierCost = data.costs?.breakdown?.supplierInvoices ?? 0
    const wages = data.costs?.breakdown?.wages ?? 0
    const quickExp = data.costs?.breakdown?.quickExpenses ?? 0
    const otherCosts = Math.max(0, totalCosts - supplierCost - wages - quickExp)
    const wagePct = data.costs?.breakdown?.wagePct ?? 0
    const present = data.staff?.attendance?.present ?? 0
    const late = data.staff?.attendance?.late ?? 0
    const absent = data.staff?.attendance?.absent ?? 0
    const totalAtt = present + absent
    const resolved = data.compliance?.resolved ?? 0
    const openIss = data.compliance?.open ?? 0
    const totalIss = resolved + openIss
    const salesChange = data.sales?.change
    const operatingProfit = data.profitability?.operatingProfit ?? 0
    const operatingMarginPct = data.profitability?.operatingMarginPct ?? 0
    const grossMarginPct = data.profitability?.grossMarginPct ?? 0
    const customers = data.sales?.customers ?? 0
    const avgSpend = totalSales > 0 && customers > 0 ? totalSales / customers : 0

    const tile = (label: string, val: string, sub: string, accent: string) => (
      <div style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: '12px 14px', borderLeft: `4px solid ${accent}` }}>
        <div style={{ fontSize: 10, color: '#6b7280', fontWeight: 700, textTransform: 'uppercase' as const, letterSpacing: '0.05em', marginBottom: 2 }}>{label}</div>
        <div style={{ fontSize: 18, fontWeight: 800, color: '#111', lineHeight: 1.1 }}>{val}</div>
        {sub && <div style={{ fontSize: 10, color: '#6b7280', marginTop: 2 }}>{sub}</div>}
      </div>
    )

    const miniBar = (pct: number, color: string, label: string) => (
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 5 }}>
        <div style={{ fontSize: 10, color: '#6b7280', width: 90, flexShrink: 0 }}>{label}</div>
        <div style={{ flex: 1, background: '#f3f4f6', borderRadius: 4, height: 10, overflow: 'hidden' }}>
          <div style={{ width: `${Math.min(100, Math.max(0, pct))}%`, background: color, height: '100%', borderRadius: 4 }} />
        </div>
        <div style={{ fontSize: 10, color: '#374151', fontWeight: 700, width: 36, textAlign: 'right' as const }}>{pct.toFixed(0)}%</div>
      </div>
    )

    const costSegments = [
      { label: 'Supplier', val: supplierCost, color: '#3b82f6' },
      { label: 'Wages', val: wages, color: '#16a34a' },
      { label: 'Quick Exp', val: quickExp, color: '#f59e0b' },
      { label: 'Other', val: otherCosts, color: '#9ca3af' },
    ].filter(s => s.val > 0)

    return (
      <div style={{ marginBottom: 20 }}>
        {/* KPI Tiles */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8, marginBottom: 10 }}>
          {tile('Revenue', fmtR(totalSales), salesChange != null ? `${salesChange > 0 ? '+' : ''}${salesChange.toFixed(1)}% vs prev month` : '', '#1a5c38')}
          {tile('Operating Profit', fmtR(operatingProfit), `${operatingMarginPct.toFixed(1)}% margin · gross ${grossMarginPct.toFixed(1)}%`, operatingProfit >= 0 ? '#047857' : '#dc2626')}
          {tile('Labour Cost', `${wagePct.toFixed(1)}% of sales`, wagePct <= 18 ? '\u2705 Healthy for QSR' : '\u26a0\ufe0f Above 18% \u2014 review', wagePct > 20 ? '#dc2626' : '#1d4ed8')}
          {tile('Customers', customers.toLocaleString(), avgSpend > 0 ? `${fmtR(avgSpend)} avg spend` : '', '#7c3aed')}
        </div>

        {/* Cost breakdown stacked bar */}
        {totalCosts > 0 && (
          <div style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: '12px 14px', marginBottom: 10 }}>
            <div style={{ fontSize: 10, color: '#6b7280', fontWeight: 700, textTransform: 'uppercase' as const, letterSpacing: '0.05em', marginBottom: 8 }}>Cost Breakdown</div>
            <div style={{ display: 'flex', borderRadius: 6, overflow: 'hidden', height: 18, marginBottom: 8 }}>
              {costSegments.map(s => (
                <div key={s.label} style={{ width: `${(s.val / totalCosts * 100)}%`, background: s.color }} title={`${s.label}: ${fmtR(s.val)}`} />
              ))}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap' as const, gap: 10 }}>
              {costSegments.map(s => (
                <div key={s.label} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <div style={{ width: 10, height: 10, borderRadius: 2, background: s.color, flexShrink: 0 }} />
                  <span style={{ fontSize: 11, color: '#374151', fontWeight: 600 }}>{s.label}</span>
                  <span style={{ fontSize: 11, color: '#6b7280' }}>{fmtR(s.val)} · {(s.val / totalCosts * 100).toFixed(0)}%</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Attendance + Compliance side by side */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          {totalAtt > 0 && (
            <div style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: '12px 14px' }}>
              <div style={{ fontSize: 10, color: '#6b7280', fontWeight: 700, textTransform: 'uppercase' as const, letterSpacing: '0.05em', marginBottom: 8 }}>Attendance</div>
              {miniBar(totalAtt > 0 ? ((present - late) / totalAtt * 100) : 0, '#16a34a', `On time (${present - late})`)}
              {miniBar(totalAtt > 0 ? (late / totalAtt * 100) : 0, '#f59e0b', `Late (${late})`)}
              {absent > 0 && miniBar(totalAtt > 0 ? (absent / totalAtt * 100) : 0, '#ef4444', `Absent (${absent})`)}
            </div>
          )}
          {totalIss > 0 && (
            <div style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: '12px 14px' }}>
              <div style={{ fontSize: 10, color: '#6b7280', fontWeight: 700, textTransform: 'uppercase' as const, letterSpacing: '0.05em', marginBottom: 8 }}>Compliance Issues</div>
              {miniBar(totalIss > 0 ? (resolved / totalIss * 100) : 100, '#16a34a', `Resolved (${resolved})`)}
              {miniBar(totalIss > 0 ? (openIss / totalIss * 100) : 0, '#ef4444', `Open (${openIss})`)}
            </div>
          )}
        </div>
      </div>
    )
  }

  function ReportCard({ icon, title, description, reportKey, onCSV, onExcel, onPDF }: { icon: string; title: string; description: string; reportKey: string; onCSV: () => Promise<void>; onExcel: () => Promise<void>; onPDF: () => Promise<void> }) {
    const [fmt, setFmt] = React.useState('excel')
    const isActive = loading === reportKey + fmt
    const generate = () => {
      if (fmt === 'csv') run(reportKey + 'csv', onCSV)
      else if (fmt === 'excel') run(reportKey + 'excel', onExcel)
      else run(reportKey + 'pdf', onPDF)
    }
    return (
      <div style={{ ...card, display: 'flex', alignItems: 'center', gap: 12, padding: '14px 16px' }}>
        <span style={{ fontSize: 24, flexShrink: 0 }}>{icon}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 13, color: '#111', marginBottom: 2 }}>{title}</div>
          <div style={{ fontSize: 11, color: '#9ca3af', lineHeight: 1.4 }}>{description}</div>
        </div>
        <select value={fmt} onChange={e => setFmt(e.target.value)} disabled={loading !== null}
          style={{ fontSize: 12, border: '1px solid #e5e7eb', borderRadius: 6, padding: '5px 8px', cursor: 'pointer', background: '#f9fafb', flexShrink: 0 }}>
          <option value="excel">Excel</option>
          <option value="csv">CSV</option>
          <option value="pdf">PDF</option>
        </select>
        <button onClick={() => run(reportKey + 'pdf-view', onPDF)} disabled={loading !== null}
          style={{ padding: '8px 12px', background: loading !== null ? '#e5e7eb' : '#f9fafb', color: loading !== null ? '#9ca3af' : PRIMARY, border: `1px solid ${loading !== null ? '#e5e7eb' : '#d1fae5'}`, borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: loading !== null ? 'not-allowed' : 'pointer', whiteSpace: 'nowrap' as const, flexShrink: 0 }}>
          {loading === reportKey + 'pdf-view' ? '⏳' : '👁'} View
        </button>
        <button onClick={generate} disabled={loading !== null}
          style={{ padding: '8px 14px', background: loading !== null ? '#e5e7eb' : PRIMARY, color: loading !== null ? '#9ca3af' : '#fff', border: 'none', borderRadius: 8, fontSize: 12, fontWeight: 700, cursor: loading !== null ? 'not-allowed' : 'pointer', whiteSpace: 'nowrap' as const, flexShrink: 0 }}>
          {isActive ? '⏳' : '⬇'} Download
        </button>
      </div>
    )
  }

  function SectionHeader({ title, icon }: { title: string; icon: string }) {
    return <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12, marginTop: 8 }}>
      <span style={{ fontSize: 20 }}>{icon}</span>
      <div style={{ fontSize: 15, fontWeight: 800, color: '#111' }}>{title}</div>
      <div style={{ flex: 1, height: 1, background: '#e5e7eb' }} />
    </div>
  }

  return (
    <div style={{ minHeight: '100vh', background: '#f0f4f0', fontFamily: 'system-ui,sans-serif' }}>
      {/* Header */}
      <div style={{ background: `linear-gradient(135deg,${DARK},${PRIMARY})`, padding: '20px 32px', display: 'flex', alignItems: 'center', gap: 16 }}>
        <button onClick={() => router.push('/dashboard')} style={{ background: 'rgba(255,255,255,0.15)', color: '#fff', border: 'none', borderRadius: 8, padding: '6px 14px', cursor: 'pointer', fontSize: 13 }}>← Back</button>
        <div style={{ flex: 1 }}>
          <div style={{ color: '#fff', fontWeight: 800, fontSize: 22 }}>📋 Reports</div>
          <div style={{ color: 'rgba(255,255,255,0.65)', fontSize: 13 }}>Financial · Labour · Stock · Compliance · HR — download as CSV, Excel or PDF</div>
        </div>
        {/* Date picker — single or range */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'rgba(255,255,255,0.1)', borderRadius: 10, padding: '8px 14px' }}>
            {singleDate ? (
              <>
                <span style={{ color: 'rgba(255,255,255,0.7)', fontSize: 12, fontWeight: 600 }}>DATE</span>
                <input type="date" value={startDate} onChange={e => handleStartDate(e.target.value)} style={{ background: 'transparent', border: 'none', color: '#fff', fontSize: 13, cursor: 'pointer', outline: 'none' }} />
              </>
            ) : (
              <>
                <span style={{ color: 'rgba(255,255,255,0.7)', fontSize: 12, fontWeight: 600 }}>FROM</span>
                <input type="date" value={startDate} onChange={e => handleStartDate(e.target.value)} style={{ background: 'transparent', border: 'none', color: '#fff', fontSize: 13, cursor: 'pointer', outline: 'none' }} />
                <span style={{ color: 'rgba(255,255,255,0.5)', fontSize: 12 }}>—</span>
                <span style={{ color: 'rgba(255,255,255,0.7)', fontSize: 12, fontWeight: 600 }}>TO</span>
                <input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} style={{ background: 'transparent', border: 'none', color: '#fff', fontSize: 13, cursor: 'pointer', outline: 'none' }} />
              </>
            )}
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', color: 'rgba(255,255,255,0.65)', fontSize: 11 }}>
            <input type="checkbox" checked={singleDate} onChange={e => handleSingleDate(e.target.checked)} style={{ cursor: 'pointer' }} />
            Single date
          </label>
        </div>
      </div>

      <div style={{ padding: '24px 32px', maxWidth: 1400, margin: '0 auto' }}>
        {/* ── AI MONTHLY REPORT ────────────────────────────────────────────── */}
        <div style={{ background: '#fff', borderRadius: 16, border: '2px solid #1a5c38', marginBottom: 28, overflow: 'hidden' }}>
          {/* Title bar */}
          <div style={{ background: 'linear-gradient(135deg,#0a1f12,#1a5c38)', padding: '18px 24px', display: 'flex', alignItems: 'center', gap: 14 }}>
            <div style={{ fontSize: 32 }}>🤖</div>
            <div style={{ flex: 1 }}>
              <div style={{ color: '#fff', fontWeight: 800, fontSize: 17 }}>AI Monthly Business Report</div>
              <div style={{ color: 'rgba(255,255,255,0.65)', fontSize: 12 }}>Powered by Claude · Full narrative with P&L, compliance, HR, stock and recommendations</div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {(['generate', 'history'] as const).map(t => (
                <button key={t} onClick={() => setAiTab(t)}
                  style={{ padding: '7px 16px', background: aiTab === t ? '#fff' : 'rgba(255,255,255,0.15)', color: aiTab === t ? '#1a5c38' : '#fff', border: 'none', borderRadius: 8, fontWeight: 700, fontSize: 12, cursor: 'pointer' }}>
                  {t === 'generate' ? '✨ Generate' : `📂 History (${savedReports.length})`}
                </button>
              ))}
            </div>
          </div>

          {aiTab === 'generate' && (
            <div style={{ padding: '20px 24px' }}>
              {/* Month/Year picker */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
                <div style={{ fontWeight: 700, fontSize: 13, color: '#374151' }}>Report for:</div>
                <select value={aiMonth} onChange={e => setAiMonth(Number(e.target.value))}
                  style={{ padding: '8px 12px', borderRadius: 8, border: '1.5px solid #d1d5db', fontSize: 13, fontWeight: 600, background: '#f9fafb', cursor: 'pointer' }}>
                  {['January','February','March','April','May','June','July','August','September','October','November','December'].map((m, i) => (
                    <option key={i+1} value={i+1}>{m}</option>
                  ))}
                </select>
                <select value={aiYear} onChange={e => setAiYear(Number(e.target.value))}
                  style={{ padding: '8px 12px', borderRadius: 8, border: '1.5px solid #d1d5db', fontSize: 13, fontWeight: 600, background: '#f9fafb', cursor: 'pointer' }}>
                  {[new Date().getFullYear() - 2, new Date().getFullYear() - 1, new Date().getFullYear()].map(y => (
                    <option key={y} value={y}>{y}</option>
                  ))}
                </select>
                <button onClick={generateAIReport} disabled={aiLoading}
                  style={{ padding: '9px 22px', background: aiLoading ? '#9ca3af' : '#1a5c38', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 800, fontSize: 13, cursor: aiLoading ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', gap: 8 }}>
                  {aiLoading ? (
                    <><span style={{ display: 'inline-block', width: 14, height: 14, border: '2px solid rgba(255,255,255,0.4)', borderTopColor: '#fff', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />Generating…</>
                  ) : '✨ Generate Report'}
                </button>
                {aiLoading && <div style={{ fontSize: 12, color: '#6b7280' }}>Analysing all data for the month… this takes ~15 seconds</div>}
              </div>

              {aiError && (
                <div style={{ background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 10, padding: '12px 16px', marginBottom: 16, color: '#dc2626', fontSize: 13, fontWeight: 600 }}>
                  ⚠️ {aiError}
                </div>
              )}

              {aiReport && (
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: '#16a34a' }}>✅ Report ready</div>
                    <button onClick={() => {
                      const blob = new Blob([aiReport], { type: 'text/plain;charset=utf-8' })
                      const a = document.createElement('a'); a.href = URL.createObjectURL(blob)
                      a.download = `CompliTrack-Report-${['January','February','March','April','May','June','July','August','September','October','November','December'][aiMonth-1]}-${aiYear}.txt`
                      a.click()
                    }} style={{ padding: '5px 12px', background: '#f0fdf4', color: '#16a34a', border: '1px solid #bbf7d0', borderRadius: 7, fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
                      ⬇️ Save as text
                    </button>
                    <button onClick={() => {
                      const win = window.open('', '_blank')!
                      const escaped = aiReport.replace(/</g, '&lt;').replace(/>/g, '&gt;')
                      const withBreaks = escaped.replace(/\n/g, '<br/>').replace(/^(#{1,3} .+)$/gm, '<b style="font-size:1.1em">$1</b>').replace(/^\*\*(.+)\*\*$/gm, '<b>$1</b>').replace(/^(- .+)$/gm, '&nbsp;&nbsp;• $1')
                      win.document.write('<!DOCTYPE html><html><head><title>Business Report</title><style>body{font-family:Georgia,serif;max-width:800px;margin:40px auto;line-height:1.7;color:#111;font-size:14px}@media print{body{margin:20px}}</style></head><body>' + withBreaks + '<script>window.onload=()=>window.print()<\/script></body></html>')
                      win.document.close()
                    }} style={{ padding: '5px 12px', background: '#eff6ff', color: '#1d4ed8', border: '1px solid #bfdbfe', borderRadius: 7, fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>
                      🖨️ Print PDF
                    </button>
                  </div>
                  <ReportCharts data={reportData} />
                  <div style={{ background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: 12, padding: '20px 24px', maxHeight: 600, overflowY: 'auto', whiteSpace: 'pre-wrap', fontFamily: 'Georgia,serif', fontSize: 13.5, lineHeight: 1.75, color: '#111' }}>
                    {aiReport}
                  </div>
                </div>
              )}

              {!aiReport && !aiLoading && !aiError && (
                <div style={{ textAlign: 'center', padding: '32px 0', color: '#9ca3af' }}>
                  <div style={{ fontSize: 40, marginBottom: 8 }}>📊</div>
                  <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>Select a month and click Generate</div>
                  <div style={{ fontSize: 12 }}>Claude will analyse all your sales, costs, compliance, stock and HR data for the month and write a full business review</div>
                </div>
              )}
            </div>
          )}

          {aiTab === 'history' && (
            <div style={{ padding: '20px 24px' }}>
              {savedReports.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '32px 0', color: '#9ca3af', fontSize: 13 }}>
                  No reports generated yet. Generate your first one above.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {savedReports.map((r: any) => {
                    const d = new Date(r.report_month + 'T12:00:00')
                    const label = d.toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' })
                    const snap = r.data_snapshot
                    return (
                      <div key={r.id} style={{ background: '#f9fafb', borderRadius: 10, border: '1px solid #e5e7eb', padding: '14px 18px', cursor: 'pointer' }}
                        onClick={() => { setAiReport(r.report_text); setReportData(r.data_snapshot ?? null); setAiTab('generate') }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
                          <div style={{ fontWeight: 800, fontSize: 14, color: '#111' }}>📅 {label}</div>
                          <div style={{ fontSize: 11, color: '#9ca3af' }}>Generated {new Date(r.generated_at).toLocaleDateString('en-ZA')}</div>
                          <div style={{ marginLeft: 'auto', fontSize: 11, color: '#6b7280', fontWeight: 600 }}>Click to view →</div>
                        </div>
                        {snap?.sales && (
                          <div style={{ display: 'flex', gap: 16, fontSize: 12, color: '#6b7280' }}>
                            <span>Sales: <strong style={{ color: '#111' }}>R {Number(snap.sales.total).toLocaleString('en-ZA', { minimumFractionDigits: 0 })}</strong></span>
                            <span>Customers: <strong style={{ color: '#111' }}>{Number(snap.sales.customers).toLocaleString()}</strong></span>
                            {snap.profitability && <span>Op. Profit: <strong style={{ color: snap.profitability.operatingProfit >= 0 ? '#16a34a' : '#dc2626' }}>R {Number(snap.profitability.operatingProfit).toLocaleString('en-ZA', { minimumFractionDigits: 0 })}</strong></span>}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Accountant Pack — prominent CTA */}
        <div style={{ ...card, background: `linear-gradient(135deg,${DARK},${PRIMARY})`, marginBottom: 28, display: 'flex', alignItems: 'center', gap: 20 }}>
          <div style={{ flex: 1 }}>
            <div style={{ color: '#fff', fontWeight: 800, fontSize: 17, marginBottom: 4 }}>🗂️ Accountant Pack — All Reports in One Excel File</div>
            <div style={{ color: 'rgba(255,255,255,0.7)', fontSize: 13 }}>6 sheets: Sales · Expenses · Supplier Invoices · Payroll · Stock Purchases · Wastage — one click for your accountant</div>
          </div>
          <button onClick={() => run('accountant', accountantPack)} disabled={loading !== null} style={{ padding: '12px 24px', background: '#fff', color: PRIMARY, border: 'none', borderRadius: 10, fontWeight: 800, fontSize: 14, cursor: loading !== null ? 'not-allowed' : 'pointer', whiteSpace: 'nowrap' as const }}>
            {loading === 'accountant' ? '⏳ Generating…' : '⬇️ Download Excel Pack'}
          </button>
        </div>

        {/* FINANCIAL */}
        {!isHROnly && <SectionHeader title="Financial Reports" icon="💰" />}
        <div style={{ display: 'flex', flexDirection: 'column' as const, gap: 8, marginBottom: 28 }}>
          <ReportCard icon="🧾" title="VAT Return (VAT 201)" description="Output VAT from sales vs Input VAT from purchases — shows the net amount payable to SARS or refundable."
            onPDF={() => run('vat-return', vatReturn)} />
          <ReportCard icon="📊" title="Income &amp; Expenses Statement" description="Full P&amp;L — Sales, COGS, wages and expenses with net profit. Share with Head Office or your accountant."
            onPDF={() => run('income-statement', incomeStatement)} />
          <ReportCard icon="🏦" title="Cash-Up Sales Report" description="Daily sales totals with incl/excl VAT split, payment methods, cashier names." reportKey="sales" onCSV={() => salesReport('csv')} onExcel={() => salesReport('excel')} onPDF={() => salesReport('pdf')} />
          <ReportCard icon="📄" title="Expenses Report" description="Quick expenses + supplier invoices combined, grouped by date with VAT detail." reportKey="expenses" onCSV={() => expensesReport('csv')} onExcel={() => expensesReport('excel')} onPDF={() => expensesReport('pdf')} />
          <ReportCard icon="🧾" title="Supplier Invoice Report" description="All received/paid supplier bills with invoice numbers, amounts and VAT." reportKey="invoices" onCSV={() => invoiceReport('csv')} onExcel={() => invoiceReport('excel')} onPDF={() => invoiceReport('pdf')} />
          <ReportCard icon="⚠️" title="Outstanding Bills" description="All unpaid supplier invoices, ordered by due date with overdue days." reportKey="outstanding" onCSV={() => outstandingBillsReport('csv')} onExcel={() => outstandingBillsReport('excel')} onPDF={() => outstandingBillsReport('pdf')} />
        </div>

        {/* LABOUR */}
        <SectionHeader title="Labour & Payroll" icon="👥" />
        <div style={{ display: 'flex', flexDirection: 'column' as const, gap: 8, marginBottom: 28 }}>
          <ReportCard icon="💵" title="Monthly Payroll Report" description="Gross pay, UIF deductions, net pay per employee. Suitable for labour broker." reportKey="payroll" onCSV={() => payrollReport('csv')} onExcel={() => payrollReport('excel')} onPDF={() => payrollReport('pdf')} />
          <ReportCard icon="🕐" title="Attendance Register" description="Full clock-in/clock-out register with hours worked and late flags per employee." reportKey="attendance" onCSV={() => attendanceReport('csv')} onExcel={() => attendanceReport('excel')} onPDF={() => attendanceReport('pdf')} />
          <ReportCard icon="🏛️" title="UIF Schedule (SARS)" description="Employee + employer UIF contributions per employee — formatted for SARS submission." reportKey="uif" onCSV={() => uifReport('csv')} onExcel={() => uifReport('excel')} onPDF={() => uifReport('pdf')} />
          <ReportCard icon="🌴" title="Leave Summary" description="All approved/pending leave records by employee within the period." reportKey="leave" onCSV={() => leaveReport('csv')} onExcel={() => leaveReport('excel')} onPDF={() => leaveReport('pdf')} />
        </div>

        {/* STOCK */}
        {!isHROnly && <SectionHeader title="Stock Reports" icon="📦" />}
        <div style={{ display: 'flex', flexDirection: 'column' as const, gap: 8, marginBottom: 28 }}>
          <ReportCard icon="📊" title="Stock Valuation" description="Current on-hand quantities × cost price for all active stock items. Point-in-time." reportKey="stockval" onCSV={() => stockValuationReport('csv')} onExcel={() => stockValuationReport('excel')} onPDF={() => stockValuationReport('pdf')} />
          <ReportCard icon="🚚" title="Purchases / GRV Report" description="All goods received with quantities, unit costs and supplier per line." reportKey="purchases" onCSV={() => purchasesReport('csv')} onExcel={() => purchasesReport('excel')} onPDF={() => purchasesReport('pdf')} />
          <ReportCard icon="🗑️" title="Wastage Report" description="All stock written off with quantities, costs and reasons recorded." reportKey="wastage" onCSV={() => wastageReport('csv')} onExcel={() => wastageReport('excel')} onPDF={() => wastageReport('pdf')} />
          <ReportCard icon="🔄" title="Stock Movement Report" description="Complete IN/OUT log — purchases, issues and wastage on one combined timeline. Excel has 4 sheets." reportKey="movement" onCSV={() => stockMovementReport('csv')} onExcel={() => stockMovementReport('excel')} onPDF={() => stockMovementReport('pdf')} />
        </div>

        {/* COMPLIANCE */}
        {!isHROnly && <SectionHeader title="Compliance Reports" icon="✅" />}
        <div style={{ display: 'flex', flexDirection: 'column' as const, gap: 8, marginBottom: 28 }}>
          <ReportCard icon="📋" title="Compliance Session History" description="Daily compliance scores, pass/fail status and session duration for every session." reportKey="compliance" onCSV={() => complianceReport('csv')} onExcel={() => complianceReport('excel')} onPDF={() => complianceReport('pdf')} />
          <ReportCard icon="🌡️" title="Temperature Log" description="Full equipment temperature records with compliance flags and violations highlighted." reportKey="temp" onCSV={() => temperatureReport('csv')} onExcel={() => temperatureReport('excel')} onPDF={() => temperatureReport('pdf')} />
        </div>

        {/* HR */}
        <SectionHeader title="HR Reports" icon="👤" />
        <div style={{ display: 'flex', flexDirection: 'column' as const, gap: 8, marginBottom: 28 }}>
          <ReportCard icon="👥" title="Employee List" description="Full employee register with ID numbers, roles, contact details and pay rates." reportKey="employees" onCSV={() => employeeListReport('csv')} onExcel={() => employeeListReport('excel')} onPDF={() => employeeListReport('pdf')} />
        </div>

        <div style={{ textAlign: 'center', color: '#9ca3af', fontSize: 12, padding: '16px 0' }}>
          CompliTrack Reports · Date range: <strong>{startDate}</strong> to <strong>{endDate}</strong>
        </div>
      </div>
    </div>
  )
}
