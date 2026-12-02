'use client'
import { useStoreContext } from '@/lib/store-context'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'

const PRIMARY = '#1a5c38'
const DARK = '#0a1f12'

const CATEGORIES = [
  'MOC Combos','MOC Family Meals','MOC Burgers','MOC Sharing Meals',
  'MOC Mexican Meals','MOC Light Meals','MOC Schwarmas','MOC Sides',
  'MOC Salads','Beverages','Other',
]

type StockItem = { id: string; description: string; unit: string; current_qty: number }
type Ingredient = { id: string; stock_item_id: string; quantity: number; stock_items?: { description: string; unit: string } }
type MenuItem = {
  id: string; store_id: string; name: string; micros_name: string | null
  category: string | null; price: number | null; is_active: boolean
  ingredients?: Ingredient[]
}

function ModalWrap({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 2000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, overflowY: 'auto' }}>
      <div style={{ background: '#fff', borderRadius: 20, padding: 28, width: '100%', maxWidth: 560, maxHeight: '90vh', overflowY: 'auto' }}>
        {children}
      </div>
    </div>
  )
}

export default function MenuItemsPage() {
  const { storeId: STORE_ID, ready: ctxReady } = useStoreContext()
  const router = useRouter()
  const [items, setItems] = useState<MenuItem[]>([])
  const [stockItems, setStockItems] = useState<StockItem[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [catFilter, setCatFilter] = useState('all')
  const [showModal, setShowModal] = useState(false)
  const [editItem, setEditItem] = useState<MenuItem | null>(null)
  const [form, setForm] = useState({ name: '', micros_name: '', category: '', price: '' })
  const [saving, setSaving] = useState(false)
  const [ingredients, setIngredients] = useState<Ingredient[]>([])
  const [ingSearch, setIngSearch] = useState('')
  const [ingQty, setIngQty] = useState('1')
  const [ingSelectedId, setIngSelectedId] = useState('')
  const [savingIng, setSavingIng] = useState(false)
  const [deletingIng, setDeletingIng] = useState<string | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [expandedIngs, setExpandedIngs] = useState<Ingredient[]>([])
  const [loadingExpanded, setLoadingExpanded] = useState(false)

  useEffect(() => { if (ctxReady && STORE_ID) load() }, [ctxReady, STORE_ID])

  async function load() {
    setLoading(true)
    const [itemsRes, stockRes] = await Promise.all([
      supabase.from('menu_items').select('*').eq('store_id', STORE_ID).eq('is_active', true).order('category').order('name'),
      supabase.from('stock_items').select('id,description,unit,current_qty').eq('store_id', STORE_ID).eq('is_active', true).order('description'),
    ])
    setItems(itemsRes.data ?? [])
    setStockItems(stockRes.data ?? [])
    setLoading(false)
  }

  async function openEdit(item: MenuItem) {
    setEditItem(item)
    setForm({ name: item.name, micros_name: item.micros_name ?? '', category: item.category ?? '', price: item.price?.toString() ?? '' })
    const { data } = await supabase.from('menu_item_ingredients')
      .select('*, stock_items(description, unit)')
      .eq('menu_item_id', item.id)
    setIngredients(data ?? [])
    setShowModal(true)
  }

  function openAdd() {
    setEditItem(null)
    setForm({ name: '', micros_name: '', category: '', price: '' })
    setIngredients([])
    setShowModal(true)
  }

  async function saveItem() {
    if (!form.name.trim()) return
    setSaving(true)
    const payload = {
      store_id: STORE_ID,
      name: form.name.trim(),
      micros_name: form.micros_name.trim() || null,
      category: form.category || null,
      price: form.price ? parseFloat(form.price) : null,
      is_active: true,
      updated_at: new Date().toISOString(),
    }
    if (editItem) {
      await supabase.from('menu_items').update(payload).eq('id', editItem.id)
    } else {
      await supabase.from('menu_items').insert(payload)
    }
    setSaving(false)
    setShowModal(false)
    load()
  }

  async function addIngredient() {
    if (!ingSelectedId || !editItem?.id || !ingQty) return
    setSavingIng(true)
    await supabase.from('menu_item_ingredients').upsert({
      menu_item_id: editItem.id,
      stock_item_id: ingSelectedId,
      quantity: parseFloat(ingQty) || 1,
    }, { onConflict: 'menu_item_id,stock_item_id' })
    const { data } = await supabase.from('menu_item_ingredients')
      .select('*, stock_items(description, unit)').eq('menu_item_id', editItem.id)
    setIngredients(data ?? [])
    setIngSelectedId('')
    setIngQty('1')
    setIngSearch('')
    setSavingIng(false)
  }

  async function removeIngredient(ingId: string) {
    setDeletingIng(ingId)
    await supabase.from('menu_item_ingredients').delete().eq('id', ingId)
    setIngredients(prev => prev.filter(i => i.id !== ingId))
    setDeletingIng(null)
  }

  async function deactivateItem(id: string) {
    if (!confirm('Remove this menu item?')) return
    await supabase.from('menu_items').update({ is_active: false }).eq('id', id)
    setItems(prev => prev.filter(i => i.id !== id))
  }

  async function toggleExpand(item: MenuItem) {
    if (expandedId === item.id) { setExpandedId(null); return }
    setExpandedId(item.id)
    setLoadingExpanded(true)
    const { data } = await supabase.from('menu_item_ingredients')
      .select('*, stock_items(description, unit)').eq('menu_item_id', item.id)
    setExpandedIngs(data ?? [])
    setLoadingExpanded(false)
  }

  const filtered = items.filter(i => {
    const matchSearch = i.name.toLowerCase().includes(search.toLowerCase())
    const matchCat = catFilter === 'all' || i.category === catFilter
    return matchSearch && matchCat
  })

  const filteredStock = stockItems.filter(s =>
    s.description.toLowerCase().includes(ingSearch.toLowerCase())
  ).slice(0, 20)

  if (!ctxReady || loading) return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f7f8fa' }}>
      <div style={{ color: PRIMARY, fontWeight: 700 }}>Loading…</div>
    </div>
  )

  return (
    <div style={{ minHeight: '100vh', background: '#f7f8fa', fontFamily: 'Inter, sans-serif' }}>
      <div style={{ background: DARK, padding: '0 20px', display: 'flex', alignItems: 'center', gap: 16, height: 56 }}>
        <button onClick={() => router.back()} style={{ background: 'none', border: 'none', color: '#fff', fontSize: 22, cursor: 'pointer', lineHeight: 1 }}>‹</button>
        <span style={{ color: '#fff', fontWeight: 700, fontSize: 17 }}>Menu Items</span>
        <span style={{ flex: 1 }} />
        <button onClick={() => router.push('/pmix')} style={{ background: PRIMARY, border: 'none', borderRadius: 10, padding: '7px 14px', color: '#fff', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>
          PMix Import
        </button>
      </div>

      <div style={{ maxWidth: 700, margin: '0 auto', padding: '20px 16px' }}>
        <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
          <input
            value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Search menu items…"
            style={{ flex: 1, minWidth: 160, padding: '10px 14px', borderRadius: 10, border: '1.5px solid #e0e0e0', fontSize: 14, outline: 'none' }}
          />
          <select
            value={catFilter} onChange={e => setCatFilter(e.target.value)}
            style={{ padding: '10px 14px', borderRadius: 10, border: '1.5px solid #e0e0e0', fontSize: 14, background: '#fff', cursor: 'pointer' }}
          >
            <option value="all">All Categories</option>
            {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>

        <div style={{ display: 'flex', gap: 10, marginBottom: 16 }}>
          <div style={{ flex: 1, background: '#fff', borderRadius: 12, padding: '12px 16px', textAlign: 'center' }}>
            <div style={{ fontWeight: 800, fontSize: 22, color: PRIMARY }}>{filtered.length}</div>
            <div style={{ fontSize: 12, color: '#666' }}>Menu Items</div>
          </div>
          <div style={{ flex: 1, background: '#fff', borderRadius: 12, padding: '12px 16px', textAlign: 'center' }}>
            <div style={{ fontWeight: 800, fontSize: 22, color: '#1565c0' }}>{stockItems.length}</div>
            <div style={{ fontSize: 12, color: '#666' }}>Stock Items</div>
          </div>
          <div style={{ flex: 1, background: '#fff', borderRadius: 12, padding: '12px 16px', textAlign: 'center' }}>
            <div style={{ fontWeight: 800, fontSize: 22, color: '#f57f17' }}>
              {items.filter(i => !i.micros_name).length}
            </div>
            <div style={{ fontSize: 12, color: '#666' }}>Missing Micros Name</div>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {filtered.length === 0 && (
            <div style={{ background: '#fff', borderRadius: 14, padding: 32, textAlign: 'center', color: '#888' }}>
              No menu items yet. Tap + to add your first item.
            </div>
          )}
          {filtered.map(item => (
            <div key={item.id} style={{ background: '#fff', borderRadius: 14, overflow: 'hidden', boxShadow: '0 1px 4px rgba(0,0,0,0.06)' }}>
              <div style={{ display: 'flex', alignItems: 'center', padding: '14px 16px', gap: 12 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, fontSize: 15, color: '#111' }}>{item.name}</div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
                    {item.category && (
                      <span style={{ fontSize: 11, background: '#e8f5e9', color: PRIMARY, borderRadius: 6, padding: '2px 8px', fontWeight: 600 }}>{item.category}</span>
                    )}
                    {item.price && (
                      <span style={{ fontSize: 11, background: '#f5f5f5', color: '#555', borderRadius: 6, padding: '2px 8px' }}>R{item.price.toFixed(2)}</span>
                    )}
                    {item.micros_name && (
                      <span style={{ fontSize: 11, background: '#fff8e1', color: '#f57f17', borderRadius: 6, padding: '2px 8px' }}>Micros: {item.micros_name}</span>
                    )}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    onClick={() => toggleExpand(item)}
                    style={{ padding: '6px 12px', borderRadius: 8, border: '1.5px solid #e0e0e0', background: '#f9f9f9', fontSize: 12, cursor: 'pointer', color: '#555' }}
                  >
                    {expandedId === item.id ? 'Hide' : 'Recipe'}
                  </button>
                  <button
                    onClick={() => openEdit(item)}
                    style={{ padding: '6px 12px', borderRadius: 8, border: 'none', background: PRIMARY, color: '#fff', fontSize: 12, cursor: 'pointer', fontWeight: 600 }}
                  >
                    Edit
                  </button>
                  <button
                    onClick={() => deactivateItem(item.id)}
                    style={{ padding: '6px 10px', borderRadius: 8, border: '1.5px solid #ffcdd2', background: '#fff', fontSize: 12, cursor: 'pointer', color: '#c62828' }}
                  >
                    ✕
                  </button>
                </div>
              </div>
              {expandedId === item.id && (
                <div style={{ borderTop: '1px solid #f0f0f0', padding: '12px 16px', background: '#fafafa' }}>
                  {loadingExpanded ? (
                    <div style={{ color: '#888', fontSize: 13 }}>Loading recipe…</div>
                  ) : expandedIngs.length === 0 ? (
                    <div style={{ color: '#aaa', fontSize: 13 }}>No recipe set up yet. Click Edit to add ingredients.</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ fontSize: 12, color: '#888', fontWeight: 600, marginBottom: 2 }}>RECIPE / BOM</div>
                      {expandedIngs.map(ing => (
                        <div key={ing.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                          <span style={{ color: '#333' }}>{(ing as any).stock_items?.description}</span>
                          <span style={{ color: PRIMARY, fontWeight: 600 }}>{ing.quantity} {(ing as any).stock_items?.unit}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <button
        onClick={openAdd}
        style={{ position: 'fixed', bottom: 28, right: 24, width: 56, height: 56, borderRadius: '50%', background: PRIMARY, border: 'none', color: '#fff', fontSize: 28, cursor: 'pointer', boxShadow: '0 4px 16px rgba(26,92,56,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}
      >+</button>

      {showModal && (
        <ModalWrap onClose={() => setShowModal(false)}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
            <span style={{ fontWeight: 800, fontSize: 17, color: DARK }}>{editItem ? 'Edit Menu Item' : 'Add Menu Item'}</span>
            <button onClick={() => setShowModal(false)} style={{ background: 'none', border: 'none', fontSize: 22, cursor: 'pointer', color: '#888' }}>✕</button>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 20 }}>
            <div>
              <label style={{ fontSize: 12, color: '#666', fontWeight: 600 }}>Item Name *</label>
              <input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                placeholder="e.g. 8 Full BBQ Wings & Side"
                style={{ width: '100%', marginTop: 4, padding: '10px 12px', borderRadius: 10, border: '1.5px solid #e0e0e0', fontSize: 14, boxSizing: 'border-box' }} />
            </div>
            <div>
              <label style={{ fontSize: 12, color: '#666', fontWeight: 600 }}>Micros Name (for auto-matching)</label>
              <input value={form.micros_name} onChange={e => setForm(f => ({ ...f, micros_name: e.target.value }))}
                placeholder="Paste exact name from Micros export (may be truncated)"
                style={{ width: '100%', marginTop: 4, padding: '10px 12px', borderRadius: 10, border: '1.5px solid #e0e0e0', fontSize: 14, boxSizing: 'border-box' }} />
              <div style={{ fontSize: 11, color: '#aaa', marginTop: 2 }}>Micros truncates names to ~25 characters</div>
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <div style={{ flex: 2 }}>
                <label style={{ fontSize: 12, color: '#666', fontWeight: 600 }}>Category</label>
                <select value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))}
                  style={{ width: '100%', marginTop: 4, padding: '10px 12px', borderRadius: 10, border: '1.5px solid #e0e0e0', fontSize: 14 }}>
                  <option value="">Select…</option>
                  {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div style={{ flex: 1 }}>
                <label style={{ fontSize: 12, color: '#666', fontWeight: 600 }}>Price (R)</label>
                <input value={form.price} onChange={e => setForm(f => ({ ...f, price: e.target.value }))}
                  placeholder="0.00" type="number" step="0.01"
                  style={{ width: '100%', marginTop: 4, padding: '10px 12px', borderRadius: 10, border: '1.5px solid #e0e0e0', fontSize: 14, boxSizing: 'border-box' }} />
              </div>
            </div>
          </div>

          <button onClick={saveItem} disabled={saving || !form.name.trim()}
            style={{ width: '100%', padding: '12px', borderRadius: 12, border: 'none', background: saving ? '#ccc' : PRIMARY, color: '#fff', fontWeight: 700, fontSize: 15, cursor: saving ? 'not-allowed' : 'pointer', marginBottom: 24 }}>
            {saving ? 'Saving…' : editItem ? 'Save Changes' : 'Add Item'}
          </button>

          {editItem && (
            <div style={{ borderTop: '1px solid #f0f0f0', paddingTop: 20 }}>
              <div style={{ fontWeight: 700, fontSize: 15, color: DARK, marginBottom: 12 }}>📋 Recipe / BOM</div>
              <div style={{ fontSize: 12, color: '#888', marginBottom: 12 }}>
                Stock deducted each time this item is sold. Leave empty for combo items — deduction happens on the components instead.
              </div>

              {ingredients.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 16 }}>
                  {ingredients.map(ing => (
                    <div key={ing.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', background: '#f7fdf9', borderRadius: 10, border: '1px solid #e8f5e9' }}>
                      <span style={{ flex: 1, fontSize: 14, color: '#333' }}>{(ing as any).stock_items?.description}</span>
                      <span style={{ fontSize: 13, color: PRIMARY, fontWeight: 700, minWidth: 60, textAlign: 'right' }}>
                        × {ing.quantity} {(ing as any).stock_items?.unit}
                      </span>
                      <button onClick={() => removeIngredient(ing.id)} disabled={deletingIng === ing.id}
                        style={{ background: 'none', border: 'none', color: '#e53935', fontSize: 16, cursor: 'pointer', padding: '0 4px' }}>
                        {deletingIng === ing.id ? '…' : '✕'}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div style={{ background: '#f9f9f9', borderRadius: 12, padding: 14 }}>
                <div style={{ fontSize: 12, color: '#888', fontWeight: 600, marginBottom: 8 }}>ADD STOCK ITEM</div>
                <input
                  value={ingSearch} onChange={e => { setIngSearch(e.target.value); setIngSelectedId('') }}
                  placeholder="Search stock items…"
                  style={{ width: '100%', padding: '9px 12px', borderRadius: 9, border: '1.5px solid #e0e0e0', fontSize: 13, boxSizing: 'border-box', marginBottom: 6 }} />
                {ingSearch && (
                  <div style={{ maxHeight: 160, overflowY: 'auto', border: '1px solid #e0e0e0', borderRadius: 9, background: '#fff', marginBottom: 8 }}>
                    {filteredStock.length === 0 && (
                      <div style={{ padding: '10px 12px', color: '#aaa', fontSize: 13 }}>No stock items found</div>
                    )}
                    {filteredStock.map(s => (
                      <div key={s.id} onClick={() => { setIngSelectedId(s.id); setIngSearch(s.description) }}
                        style={{ padding: '9px 12px', cursor: 'pointer', fontSize: 13, borderBottom: '1px solid #f5f5f5', background: ingSelectedId === s.id ? '#e8f5e9' : '#fff', color: '#333' }}>
                        {s.description} <span style={{ color: '#aaa' }}>({s.unit})</span>
                      </div>
                    ))}
                  </div>
                )}
                <div style={{ display: 'flex', gap: 8 }}>
                  <input value={ingQty} onChange={e => setIngQty(e.target.value)}
                    placeholder="Qty" type="number" step="0.001" min="0"
                    style={{ width: 90, padding: '9px 12px', borderRadius: 9, border: '1.5px solid #e0e0e0', fontSize: 13 }} />
                  <button onClick={addIngredient} disabled={!ingSelectedId || savingIng}
                    style={{ flex: 1, padding: '9px 14px', borderRadius: 9, border: 'none', background: ingSelectedId ? PRIMARY : '#ccc', color: '#fff', fontWeight: 700, fontSize: 13, cursor: ingSelectedId ? 'pointer' : 'not-allowed' }}>
                    {savingIng ? 'Adding…' : '+ Add to Recipe'}
                  </button>
                </div>
              </div>
            </div>
          )}
          {!editItem && (
            <div style={{ background: '#fffde7', borderRadius: 10, padding: 12, fontSize: 13, color: '#795548' }}>
              💡 Save the item first, then click Edit to set up its recipe (stock ingredients).
            </div>
          )}
        </ModalWrap>
      )}
    </div>
  )
}
