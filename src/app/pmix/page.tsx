'use client'
import { useStoreContext } from '@/lib/store-context'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'

const PRIMARY = '#1a5c38'
const DARK = '#0a1f12'

type ParsedLine = { name: string; qty: number; gross: number; avgPrice: number }
type MenuItem = { id: string; name: string; micros_name: string | null; category: string | null }
type MatchedLine = ParsedLine & { menuItem: MenuItem | null; matched: boolean }
type ImportRecord = { id: string; import_date: string; total_lines: number; matched_lines: number; status: string; created_at: string }

const SKIP_PATTERNS = ['Cond Grp', 'No Garnish', 'Extra Mochachos Sauce', 'Food Prep']

function parseCSVLine(line: string): string[] | null {
  const result: string[] = []
  let inQuote = false
  let current = ''
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      inQuote = !inQuote
    } else if (ch === ',' && !inQuote) {
      result.push(current)
      current = ''
    } else {
      current += ch
    }
  }
  result.push(current)
  return result.length >= 3 ? result : null
}

function normalizeMicrosText(text: string): string {
  // When users copy Micros CSV from browser, newlines may become spaces.
  // Detect unquoted space-before-" boundaries (record separators) and convert to newlines.
  let result = ''
  let inQuote = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '"') {
      inQuote = !inQuote
      result += ch
    } else if (!inQuote && ch === ' ' && i + 1 < text.length && text[i + 1] === '"') {
      result += '\n'
    } else {
      result += ch
    }
  }
  return result
}

function parseFamilyGroupCSV(text: string): ParsedLine[] {
  const normalized = normalizeMicrosText(text)
  const lines = normalized.trim().split(/\r?\n/)
  const rawItems: ParsedLine[] = []

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue

    const cols = parseCSVLine(trimmed)
    if (!cols) continue

    const firstName = cols[0].trim()

    if (firstName === 'Sales Mix by Family Group') continue
    if (firstName === 'Item Group') continue
    if (firstName === 'Top Selling Items') continue
    if (firstName === 'Top 20') continue
    if (firstName === '') continue

    if (SKIP_PATTERNS.some(p => firstName.startsWith(p))) continue

    // Family Group format: 13 cols, qty at index 11, gross at index 7, avg at 12
    // Sales Mix Net summary: 12 cols, qty at index 9
    let qtyIdx = 11
    let grossIdx = 7
    let priceIdx = 12

    if (cols.length <= 12) {
      qtyIdx = 9
      priceIdx = 11
      grossIdx = 6
    }

    const rawQty = cols[qtyIdx] ?? ''
    const qty = parseInt(rawQty.replace(/[^0-9-]/g, ''))
    const gross = parseFloat((cols[grossIdx] ?? '0').replace(/[^0-9.-]/g, '')) || 0
    const avgPrice = parseFloat((cols[priceIdx] ?? '0').replace(/[^0-9.-]/g, '')) || 0

    if (isNaN(qty) || qty <= 0) continue
    if (!firstName) continue

    rawItems.push({ name: firstName, qty, gross, avgPrice })
  }

  const map = new Map<string, ParsedLine>()
  for (const item of rawItems) {
    const key = item.name.toLowerCase().trim()
    const existing = map.get(key)
    if (existing) {
      existing.qty += item.qty
      existing.gross += item.gross
    } else {
      map.set(key, { ...item })
    }
  }

  return Array.from(map.values()).sort((a, b) => b.qty - a.qty)
}

function matchItems(parsed: ParsedLine[], menuItems: MenuItem[]): MatchedLine[] {
  return parsed.map(p => {
    const pLower = p.name.toLowerCase().trim()
    // 1. Exact micros_name match
    let mi = menuItems.find(m => m.micros_name && m.micros_name.trim().toLowerCase() === pLower)
    // 2. Exact name match
    if (!mi) mi = menuItems.find(m => m.name.toLowerCase().trim() === pLower)
    // 3. Partial match — Micros name starts with menu item name (truncation)
    if (!mi) mi = menuItems.find(m => pLower.startsWith(m.name.toLowerCase().trim().substring(0, 20)))
    return { ...p, menuItem: mi ?? null, matched: !!mi }
  })
}

export default function PmixPage() {
  const { storeId: STORE_ID, ready: ctxReady } = useStoreContext()
  const router = useRouter()
  const [pasteText, setPasteText] = useState('')
  const [importDate, setImportDate] = useState(() => new Date().toISOString().split('T')[0])
  const [parsed, setParsed] = useState<MatchedLine[] | null>(null)
  const [menuItems, setMenuItems] = useState<MenuItem[]>([])
  const [importing, setImporting] = useState(false)
  const [history, setHistory] = useState<ImportRecord[]>([])
  const [historyLoading, setHistoryLoading] = useState(false)
  const [tab, setTab] = useState<'import' | 'history'>('import')
  const [parseError, setParseError] = useState('')
  const [importDone, setImportDone] = useState(false)
  const [importSummary, setImportSummary] = useState<{ total: number; matched: number } | null>(null)
  const [creatingMissing, setCreatingMissing] = useState(false)

  useEffect(() => { if (ctxReady && STORE_ID) { loadMenuItems(); loadHistory() } }, [ctxReady, STORE_ID])

  async function loadMenuItems() {
    const { data } = await supabase.from('menu_items').select('id,name,micros_name,category').eq('store_id', STORE_ID).eq('is_active', true)
    setMenuItems(data ?? [])
  }

  async function loadHistory() {
    setHistoryLoading(true)
    const { data } = await supabase.from('pmix_imports').select('*').eq('store_id', STORE_ID).order('import_date', { ascending: false }).limit(30)
    setHistory(data ?? [])
    setHistoryLoading(false)
  }

  function handleParse() {
    setParseError('')
    setImportDone(false)
    setImportSummary(null)
    if (!pasteText.trim()) { setParseError('Paste the Micros CSV data first.'); return }
    const lines = parseFamilyGroupCSV(pasteText)
    if (lines.length === 0) { setParseError('No items found. Make sure you copied from a Family Group or Sales Mix report.'); return }
    const matched = matchItems(lines, menuItems)
    setParsed(matched)
  }

  async function handleCreateMissing() {
    if (!parsed) return
    const unmatched = parsed.filter(p => !p.matched)
    if (unmatched.length === 0) return
    setCreatingMissing(true)
    await supabase.from('menu_items').insert(
      unmatched.map(p => ({ store_id: STORE_ID, name: p.name, micros_name: p.name, is_active: true }))
    )
    // Reload menu items and re-match
    const { data } = await supabase.from('menu_items').select('id,name,micros_name,category').eq('store_id', STORE_ID).eq('is_active', true)
    const updated = data ?? []
    setMenuItems(updated)
    setParsed(matchItems(parsed.map(p => ({ name: p.name, qty: p.qty, gross: p.gross, avgPrice: p.avgPrice })), updated))
    setCreatingMissing(false)
  }

  async function handleConfirm() {
    if (!parsed || parsed.length === 0) return
    setImporting(true)
    const { data: importRow, error } = await supabase.from('pmix_imports').insert({
      store_id: STORE_ID,
      import_date: importDate,
      total_lines: parsed.length,
      matched_lines: parsed.filter(p => p.matched).length,
      status: 'confirmed',
      confirmed_at: new Date().toISOString(),
    }).select().single()

    if (error || !importRow) { setImporting(false); alert('Import failed: ' + error?.message); return }

    const lines = parsed.map(p => ({
      import_id: importRow.id,
      micros_name: p.name,
      menu_item_id: p.menuItem?.id ?? null,
      qty_sold: p.qty,
      gross_sales: p.gross,
      avg_price: p.avgPrice,
      matched: p.matched,
    }))

    await supabase.from('pmix_import_lines').insert(lines)
    setImporting(false)
    setImportDone(true)
    setImportSummary({ total: parsed.length, matched: parsed.filter(p => p.matched).length })
    setParsed(null)
    setPasteText('')
    loadHistory()
  }

  const matchedCount = parsed ? parsed.filter(p => p.matched).length : 0
  const unmatchedCount = parsed ? parsed.filter(p => !p.matched).length : 0
  const totalQty = parsed ? parsed.reduce((s, p) => s + p.qty, 0) : 0
  const totalGross = parsed ? parsed.reduce((s, p) => s + p.gross, 0) : 0

  if (!ctxReady) return <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><div style={{ color: PRIMARY, fontWeight: 700 }}>Loading…</div></div>

  return (
    <div style={{ minHeight: '100vh', background: '#f7f8fa', fontFamily: 'Inter, sans-serif' }}>
      <div style={{ background: DARK, padding: '0 20px', display: 'flex', alignItems: 'center', gap: 16, height: 56 }}>
        <button onClick={() => router.back()} style={{ background: 'none', border: 'none', color: '#fff', fontSize: 22, cursor: 'pointer' }}>‹</button>
        <span style={{ color: '#fff', fontWeight: 700, fontSize: 17 }}>PMix Import</span>
        <span style={{ flex: 1 }} />
        <button onClick={() => router.push('/menu-items')} style={{ background: 'rgba(255,255,255,0.15)', border: 'none', borderRadius: 10, padding: '7px 14px', color: '#fff', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>
          Menu Items
        </button>
      </div>

      <div style={{ display: 'flex', borderBottom: '2px solid #e8e8e8', background: '#fff' }}>
        {(['import', 'history'] as const).map(t => (
          <button key={t} onClick={() => setTab(t)}
            style={{ flex: 1, padding: '14px 0', border: 'none', background: 'none', fontWeight: 700, fontSize: 14, cursor: 'pointer', color: tab === t ? PRIMARY : '#888', borderBottom: `3px solid ${tab === t ? PRIMARY : 'transparent'}`, transition: 'all 0.15s' }}>
            {t === 'import' ? '📥 Import' : '📋 History'}
          </button>
        ))}
      </div>

      <div style={{ maxWidth: 700, margin: '0 auto', padding: '20px 16px' }}>

        {tab === 'import' && (
          <>
            {importDone && importSummary && (
              <div style={{ background: '#e8f5e9', border: '1.5px solid #a5d6a7', borderRadius: 14, padding: 16, marginBottom: 16, display: 'flex', gap: 12, alignItems: 'center' }}>
                <span style={{ fontSize: 24 }}>✅</span>
                <div>
                  <div style={{ fontWeight: 700, color: PRIMARY }}>Import Saved!</div>
                  <div style={{ fontSize: 13, color: '#555' }}>{importSummary.total} items imported · {importSummary.matched} matched · {importSummary.total - importSummary.matched} unmatched</div>
                </div>
              </div>
            )}

            {!parsed && (
              <div style={{ background: '#fff', borderRadius: 14, padding: 16, marginBottom: 16, border: '1px solid #e0e0e0' }}>
                <div style={{ fontWeight: 700, fontSize: 14, color: DARK, marginBottom: 8 }}>How to import from Micros</div>
                <ol style={{ margin: 0, padding: '0 0 0 20px', fontSize: 13, color: '#555', lineHeight: 1.9 }}>
                  <li>In Micros: <strong>Sales Mix → Family Grp Sales Mix</strong></li>
                  <li>Select date and category → <strong>Run Report</strong></li>
                  <li>Click the <strong>CSV export icon</strong> (opens in browser as raw text)</li>
                  <li>Click inside the page → <strong>Ctrl+A</strong> → <strong>Ctrl+C</strong></li>
                  <li>Paste below — repeat for each category, paste all together</li>
                </ol>
              </div>
            )}

            {!parsed && (
              <div style={{ background: '#fff', borderRadius: 14, padding: 20, marginBottom: 16 }}>
                <div style={{ marginBottom: 12 }}>
                  <label style={{ fontSize: 12, color: '#666', fontWeight: 600 }}>Import Date</label>
                  <input type="date" value={importDate} onChange={e => setImportDate(e.target.value)}
                    style={{ display: 'block', marginTop: 4, padding: '10px 12px', borderRadius: 10, border: '1.5px solid #e0e0e0', fontSize: 14, width: '100%', boxSizing: 'border-box' }} />
                </div>
                <div>
                  <label style={{ fontSize: 12, color: '#666', fontWeight: 600 }}>Paste Micros CSV Data</label>
                  <textarea
                    value={pasteText}
                    onChange={e => { setPasteText(e.target.value); setParseError('') }}
                    placeholder={'Paste the raw CSV text from Micros here.\nYou can paste multiple category blocks together.'}
                    style={{ display: 'block', marginTop: 4, width: '100%', height: 200, padding: '12px', borderRadius: 10, border: '1.5px solid #e0e0e0', fontSize: 13, fontFamily: 'monospace', boxSizing: 'border-box', resize: 'vertical' }}
                  />
                </div>
                {parseError && <div style={{ marginTop: 8, color: '#c62828', fontSize: 13 }}>⚠️ {parseError}</div>}
                <button onClick={handleParse}
                  style={{ marginTop: 14, width: '100%', padding: '13px', borderRadius: 12, border: 'none', background: PRIMARY, color: '#fff', fontWeight: 700, fontSize: 15, cursor: 'pointer' }}>
                  🔍 Parse & Preview
                </button>
              </div>
            )}

            {parsed && (
              <>
                <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
                  {[
                    { label: 'Items', value: parsed.length, color: DARK },
                    { label: 'Units Sold', value: totalQty, color: '#1565c0' },
                    { label: `R${totalGross.toLocaleString('en-ZA', { maximumFractionDigits: 0 })}`, value: null, color: PRIMARY, sub: 'Revenue' },
                    { label: 'Matched', value: matchedCount, color: matchedCount > 0 ? PRIMARY : '#f57f17' },
                    { label: 'Unmatched', value: unmatchedCount, color: unmatchedCount > 0 ? '#c62828' : '#aaa' },
                  ].map((tile, i) => (
                    <div key={i} style={{ flex: 1, minWidth: 80, background: '#fff', borderRadius: 12, padding: '12px 10px', textAlign: 'center' }}>
                      <div style={{ fontWeight: 800, fontSize: tile.value !== null ? 22 : 16, color: tile.color }}>{tile.value !== null ? tile.value : tile.label}</div>
                      <div style={{ fontSize: 11, color: '#888' }}>{tile.value !== null ? tile.label : (tile.sub ?? '')}</div>
                    </div>
                  ))}
                </div>

                {unmatchedCount > 0 && (
                  <div style={{ background: '#fff8e1', border: '1px solid #ffe082', borderRadius: 12, padding: 12, marginBottom: 12, fontSize: 13, color: '#795548' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <span style={{ flex: 1 }}>⚠️ {unmatchedCount} item{unmatchedCount !== 1 ? 's' : ''} not matched to any menu item.</span>
                      <button onClick={handleCreateMissing} disabled={creatingMissing}
                        style={{ background: '#f57f17', border: 'none', borderRadius: 8, padding: '6px 12px', color: '#fff', fontWeight: 700, fontSize: 12, cursor: creatingMissing ? 'not-allowed' : 'pointer', whiteSpace: 'nowrap' }}>
                        {creatingMissing ? 'Creating…' : `➕ Create ${unmatchedCount} as menu items`}
                      </button>
                    </div>
                    <div style={{ marginTop: 6, fontSize: 12, color: '#a0522d' }}>New items will be created with no category — edit them in Menu Items afterwards.</div>
                  </div>
                )}

                <div style={{ background: '#fff', borderRadius: 14, overflow: 'hidden', marginBottom: 16 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 60px 90px 90px', padding: '10px 16px', background: '#f5f5f5', fontSize: 11, fontWeight: 700, color: '#888', gap: 8 }}>
                    <div>ITEM</div>
                    <div style={{ textAlign: 'right' }}>QTY</div>
                    <div style={{ textAlign: 'right' }}>REVENUE</div>
                    <div style={{ textAlign: 'center' }}>STATUS</div>
                  </div>
                  {parsed.map((item, i) => (
                    <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr 60px 90px 90px', padding: '11px 16px', borderTop: '1px solid #f5f5f5', gap: 8, alignItems: 'center' }}>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 600, color: '#111' }}>{item.name}</div>
                        {item.matched && item.menuItem && (
                          <div style={{ fontSize: 11, color: '#888', marginTop: 1 }}>→ {item.menuItem.name}</div>
                        )}
                      </div>
                      <div style={{ textAlign: 'right', fontWeight: 700, fontSize: 14, color: DARK }}>{item.qty}</div>
                      <div style={{ textAlign: 'right', fontSize: 12, color: '#555' }}>
                        R{item.gross.toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </div>
                      <div style={{ textAlign: 'center' }}>
                        <span style={{
                          fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 20,
                          background: item.matched ? '#e8f5e9' : '#fff8e1',
                          color: item.matched ? PRIMARY : '#f57f17'
                        }}>
                          {item.matched ? '✓ Matched' : '? No match'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                <div style={{ display: 'flex', gap: 10 }}>
                  <button onClick={() => { setParsed(null); setParseError('') }}
                    style={{ flex: 1, padding: '13px', borderRadius: 12, border: '1.5px solid #e0e0e0', background: '#fff', color: '#555', fontWeight: 700, fontSize: 15, cursor: 'pointer' }}>
                    ← Back
                  </button>
                  <button onClick={handleConfirm} disabled={importing}
                    style={{ flex: 2, padding: '13px', borderRadius: 12, border: 'none', background: importing ? '#ccc' : PRIMARY, color: '#fff', fontWeight: 700, fontSize: 15, cursor: importing ? 'not-allowed' : 'pointer' }}>
                    {importing ? 'Saving…' : `✅ Confirm Import (${parsed.length} items)`}
                  </button>
                </div>
              </>
            )}
          </>
        )}

        {tab === 'history' && (
          <>
            {historyLoading ? (
              <div style={{ textAlign: 'center', color: '#888', padding: 40 }}>Loading…</div>
            ) : history.length === 0 ? (
              <div style={{ background: '#fff', borderRadius: 14, padding: 40, textAlign: 'center', color: '#aaa' }}>
                No imports yet. Use the Import tab to bring in your first PMix report.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {history.map(h => (
                  <div key={h.id} style={{ background: '#fff', borderRadius: 14, padding: '14px 18px', display: 'flex', alignItems: 'center', gap: 12 }}>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 15, color: DARK }}>
                        {new Date(h.import_date + 'T12:00:00').toLocaleDateString('en-ZA', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}
                      </div>
                      <div style={{ fontSize: 12, color: '#888', marginTop: 2 }}>
                        {h.total_lines} items · {h.matched_lines} matched
                        {' · '}<span style={{ color: h.status === 'confirmed' ? PRIMARY : '#888' }}>{h.status}</span>
                      </div>
                    </div>
                    <div style={{ fontSize: 11, color: '#aaa' }}>
                      {new Date(h.created_at).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
