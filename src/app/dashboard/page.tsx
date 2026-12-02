'use client'
import { useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { Suspense } from 'react'

interface Store { id: string; name: string; city: string }
interface DailySession { id: string; session_date: string; status: string; signed_off_at: string | null }
interface Profile { full_name: string; role: string; organisation_id: string }

function DashboardContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const storeParam = searchParams.get('store')

  const [profile, setProfile] = useState<Profile | null>(null)
  const [stores, setStores] = useState<Store[]>([])
  const [selectedStore, setSelectedStore] = useState<Store | null>(null)
  const [todaySession, setTodaySession] = useState<DailySession | null>(null)
  const [completedTasks, setCompletedTasks] = useState(0)
  const [totalTasks, setTotalTasks] = useState(0)
  const [loading, setLoading] = useState(true)
  const [accountStatus, setAccountStatus] = useState<string | null>(null)
  const [unreadMessages, setUnreadMessages] = useState(0)
  const [viewingAsStore, setViewingAsStore] = useState<Store | null>(null)
  const [openIssuesCount, setOpenIssuesCount] = useState(0)

  useEffect(() => { loadDashboard() }, [])
  useEffect(() => { if (selectedStore) loadStoreData(selectedStore.id) }, [selectedStore])

  async function loadDashboard() {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { router.push('/login'); return }

    const { data: profileData } = await supabase
      .from('profiles').select('full_name, role, organisation_id').eq('id', user.id).single()

    if (!profileData) { setLoading(false); return }
    setProfile(profileData)

    // Check payment status — skip for platform admin
    // HR admin goes directly to People/Attendance — not the full dashboard
    if (profileData.role === 'hr_admin') { router.push('/hr'); return }

    if (profileData.role !== 'platform_admin' && profileData.organisation_id) {
      const { data: clientData } = await supabase
        .from('platform_clients')
        .select('payment_status, client_name')
        .eq('organisation_id', profileData.organisation_id)
        .maybeSingle()
      if (clientData?.payment_status === 'suspended' || clientData?.payment_status === 'cancelled') {
        setAccountStatus(clientData.payment_status)
        setLoading(false)
        return
      }
      if (clientData?.payment_status === 'overdue') {
        setAccountStatus('overdue')
      }
    }

    const isFranchisor = profileData.role === 'franchisor_admin' || profileData.role === 'platform_admin'
    const isFranchiseeOwner = profileData.role === 'franchisee_owner'

    if (storeParam && (isFranchisor || isFranchiseeOwner)) {
      // Franchisor viewing a specific store — try to load store details
      const { data: storeData } = await supabase
        .from('stores').select('id, name, city').eq('id', storeParam).maybeSingle()
      // If RLS blocks the query, fall back to using storeParam directly
      const store = storeData || { id: storeParam, name: 'Store', city: '' }
      setViewingAsStore(store)
      setStores([store])
      setSelectedStore(store)
    } else {
      // Normal user — load their own stores
      const { data: storesData } = await supabase
        .from('stores').select('id, name, city')
        .eq('organisation_id', profileData.organisation_id)
        .eq('is_active', true).order('name')
      if (storesData?.length) { setStores(storesData); setSelectedStore(storesData[0]) }
    }

    const { count } = await supabase
      .from('chat_messages').select('*', { count: 'exact', head: true })
      .eq('recipient_id', user.id).is('read_at', null)
    setUnreadMessages(count || 0)
    setLoading(false)

    // Realtime subscription for live unread badge — works even when not in chat window
    const channel = supabase.channel('dashboard-chat-live')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `recipient_id=eq.${user.id}` }, async (payload: any) => {
        // New message for me — increment badge + play a gentle sound
        setUnreadMessages(n => n + 1)
        try {
          const ctx = new (window.AudioContext || (window as any).webkitAudioContext)()
          const osc = ctx.createOscillator()
          const gain = ctx.createGain()
          osc.connect(gain); gain.connect(ctx.destination)
          osc.frequency.setValueAtTime(880, ctx.currentTime)
          osc.frequency.exponentialRampToValueAtTime(660, ctx.currentTime + 0.1)
          gain.gain.setValueAtTime(0.12, ctx.currentTime)
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.3)
          osc.start(); osc.stop(ctx.currentTime + 0.3)
        } catch {}
        // Browser notification if tab not focused
        if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
          const msg = payload.new?.message
          new Notification('CompliTrack — New message', {
            body: msg?.startsWith('[PHOTO]:') ? '📷 Shared a compliance photo' : msg ?? 'You have a new message',
            icon: '/favicon.ico',
          })
        }
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'chat_messages', filter: `recipient_id=eq.${user.id}` }, async () => {
        // Message was read somewhere — re-fetch accurate count
        const { count: newCount } = await supabase.from('chat_messages').select('*', { count: 'exact', head: true }).eq('recipient_id', user.id).is('read_at', null)
        setUnreadMessages(newCount || 0)
      })
      .subscribe()
    // Request browser notification permission
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission()
    }
    return () => { supabase.removeChannel(channel) }
  }

  async function loadStoreData(storeId: string) {
    const today = new Date().toISOString().split('T')[0]
    const { data: session } = await supabase
      .from('daily_sessions').select('*')
      .eq('store_id', storeId).eq('session_date', today).eq('session_type', 'daily').maybeSingle()
    setTodaySession(session)
    if (session) {
      const { data: items } = await supabase
        .from('checklist_items').select('completed').eq('session_id', session.id)
      if (items) { setTotalTasks(items.length); setCompletedTasks(items.filter(i => i.completed).length) }
    } else {
      setTodaySession(null)
      setTotalTasks(0)
      setCompletedTasks(0)
    }
    const { count: issueCount } = await supabase
      .from('compliance_issues')
      .select('*', { count: 'exact', head: true })
      .eq('store_id', storeId)
      .in('status', ['open', 'in_progress'])
    setOpenIssuesCount(issueCount || 0)
  }

  const handleSignOut = async () => { await supabase.auth.signOut(); router.push('/login') }

  const greeting = () => {
    const h = new Date().getHours()
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
  }

  // Account suspended or cancelled
  if (accountStatus === 'suspended' || accountStatus === 'cancelled') {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8faf8', fontFamily: 'system-ui, sans-serif' }}>
        <div style={{ textAlign: 'center', maxWidth: 440, padding: 32 }}>
          <div style={{ fontSize: 64, marginBottom: 20 }}>🚫</div>
          <div style={{ fontSize: 24, fontWeight: 800, color: '#111', marginBottom: 12 }}>
            {accountStatus === 'cancelled' ? 'Account Cancelled' : 'Account Suspended'}
          </div>
          <div style={{ fontSize: 15, color: '#6b7280', lineHeight: 1.6, marginBottom: 32 }}>
            {accountStatus === 'cancelled'
              ? 'Your CompliTrack account has been cancelled. Please contact us to reactivate.'
              : 'Your account has been suspended due to an outstanding payment. Please contact us to restore access.'}
          </div>
          <a href="https://wa.me/27824900489" target="_blank"
            style={{ display: 'inline-block', background: '#25D366', color: '#fff', borderRadius: 14, padding: '14px 28px', fontWeight: 700, fontSize: 15, textDecoration: 'none' }}>
            📱 Contact us on WhatsApp
          </a>
          <div style={{ marginTop: 16 }}>
            <span onClick={() => supabase.auth.signOut().then(() => router.push('/login'))}
              style={{ fontSize: 13, color: '#9ca3af', cursor: 'pointer' }}>Sign out</span>
          </div>
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f0f4f0' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ width: '56px', height: '56px', borderRadius: '16px', background: 'linear-gradient(135deg, #1a5c38, #2d8653)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px' }}>
            <svg width="26" height="26" viewBox="0 0 26 26" fill="none">
              <path d="M5 13L10.5 18.5L21 8" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </div>
          <p style={{ color: '#9ca3af', fontSize: '14px' }}>Loading dashboard...</p>
        </div>
      </div>
    )
  }

  const isSignedOff = todaySession?.status === 'signed_off'
  const hasSession = !!todaySession
  const completionPercent = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0
  const isFranchisor = profile?.role === 'franchisor_admin' || profile?.role === 'platform_admin'
  const isFranchiseeOwner = profile?.role === 'franchisee_owner'

  const portalBackLabel = isFranchisor ? '← Franchisor Portal' : '← Franchisee Portal'
  const portalBackAction = () => {
    if (viewingAsStore) {
      window.close()
    } else if (isFranchisor) {
      router.push('/franchisor')
    } else if (isFranchiseeOwner) {
      router.push('/org')
    }
  }

  const cards = [
    {
      icon: (
        <svg width="26" height="26" viewBox="0 0 26 26" fill="none">
          <path d="M5 13L10.5 18.5L21 8" stroke="#1a5c38" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      ),
      iconBg: '#e8f5ee',
      title: 'Compliance',
      subtitle: 'Daily checklist and sign-off',
      href: '/compliance',
      badge: isSignedOff ? 'Complete' : hasSession ? 'In Progress' : 'Not Started',
      badgeColor: isSignedOff ? '#166534' : hasSession ? '#92400e' : '#6b7280',
      badgeBg: isSignedOff ? '#dcfce7' : hasSession ? '#fef3c7' : '#f3f4f6',
      extra: (
        <>
          {hasSession && (
            <div style={{ marginTop: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: '#6b7280', marginBottom: '8px' }}>
                <span>Tasks complete</span>
                <span style={{ fontWeight: '700', color: '#111' }}>{completedTasks}/{totalTasks}</span>
              </div>
              <div style={{ height: '6px', background: '#f0f0f0', borderRadius: '100px', overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${completionPercent}%`, background: 'linear-gradient(90deg, #1a5c38, #2d8653)', borderRadius: '100px' }}/>
              </div>
            </div>
          )}
          {openIssuesCount > 0 && (
            <div onClick={(e) => { e.stopPropagation(); router.push('/compliance/issues') }}
              style={{ marginTop: hasSession ? 10 : 16, background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: 10, padding: '8px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 14 }}>🚩</span>
                <span style={{ fontSize: 13, fontWeight: 700, color: '#c2410c' }}>{openIssuesCount} open {openIssuesCount === 1 ? 'issue' : 'issues'}</span>
              </div>
              <span style={{ fontSize: 11, color: '#ea580c', fontWeight: 600 }}>View →</span>
            </div>
          )}
        </>
      )
    },
    { icon: <span style={{ fontSize: '26px' }}>💰</span>, iconBg: '#eff6ff', title: 'Cash Up', subtitle: 'Daily cash reconciliation', href: '/cashup' },
    {
      icon: <span style={{ fontSize: '26px' }}>🔮</span>,
      iconBg: '#f0fdf4',
      title: 'Sales Forecast',
      subtitle: 'AI-powered daily & weekly sales predictions',
      href: '/predictions',
      badge: 'AI',
      badgeColor: '#166534',
      badgeBg: '#dcfce7',
    },
    { icon: <span style={{ fontSize: '26px' }}>📊</span>, iconBg: '#f5f3ff', title: 'Analytics', subtitle: 'P&L, breakeven, food cost, daily tracker, compliance trend', href: '/analytics' },
    { icon: <span style={{ fontSize: '26px' }}>📋</span>, iconBg: '#fef3c7', title: 'Reports', subtitle: 'Download Financial, Labour, Stock, Compliance & HR reports — CSV, Excel, PDF', href: '/reports' },
    { icon: <span style={{ fontSize: '26px' }}>📈</span>, iconBg: '#ecfdf5', title: 'Income & Expenses', subtitle: 'Financial tracking and food cost', href: '/finances' },
    { icon: <span style={{ fontSize: '26px' }}>📋</span>, iconBg: '#fef3c7', title: 'Clipboard', subtitle: 'Unpaid bills and unsubmitted drafts', href: '/clipboard' },
    { icon: <span style={{ fontSize: '26px' }}>🌡️</span>, iconBg: '#fff1f2', title: 'Temperature Logs', subtitle: 'Equipment temperature monitoring', href: '/temperatures' },
    { icon: <span style={{ fontSize: '26px' }}>📦</span>, iconBg: '#faf5ff', title: 'Stock', subtitle: 'Stock counts and orders', href: '/stock' },
    { icon: <span style={{ fontSize: '26px' }}>🍔</span>, iconBg: '#f0fdf4', title: 'Menu Items', subtitle: 'Recipes, BOM and ingredient links', href: '/menu-items' },
    { icon: <span style={{ fontSize: '26px' }}>📥</span>, iconBg: '#eff6ff', title: 'PMix Import', subtitle: 'Import Micros sales mix and deduct stock', href: '/pmix' },
    { icon: <span style={{ fontSize: '26px' }}>👥</span>, iconBg: '#f0fdf4', title: 'People', subtitle: 'Employee profiles, leave and documents', href: '/people' },
    { icon: <span style={{ fontSize: '26px' }}>🕐</span>, iconBg: '#eff6ff', title: 'Time & Attendance', subtitle: 'Clock in/out, shifts and history', href: '/attendance' },
    { icon: <span style={{ fontSize: '26px' }}>📱</span>, iconBg: '#faf5ff', title: 'Linked Devices', subtitle: 'Link devices and assign roles', href: '/devices' }, 
    { icon: <span style={{ fontSize: '26px' }}>📁</span>, iconBg: '#eff6ff', title: 'Store Documents', subtitle: 'COC, certs, licenses & more', href: '/documents' },
    { icon: <span style={{ fontSize: '26px' }}>💰</span>, iconBg: '#f0fdf4', title: 'Wages & Payroll', subtitle: 'Hours, advances and wage slips', href: '/wages' },
    { icon: <span style={{ fontSize: '26px' }}>🔧</span>, iconBg: '#fff7ed', title: 'Equipment', subtitle: 'Service schedules and alerts', href: '/equipment' },
    {
      icon: (
        <div style={{ position: 'relative' }}>
          <span style={{ fontSize: '26px' }}>💬</span>
          {unreadMessages > 0 && (
            <span style={{ position: 'absolute', top: -6, right: -6, background: '#ef4444', color: '#fff', borderRadius: '50%', width: 18, height: 18, fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{unreadMessages}</span>
          )}
        </div>
      ),
      iconBg: '#eff6ff',
      title: 'Messages',
      subtitle: 'Chat with your team and franchisor',
      href: '/chat',
      badge: unreadMessages > 0 ? `${unreadMessages} unread` : undefined,
      badgeColor: '#ef4444',
      badgeBg: '#fdecea',
    },
    { icon: <span style={{ fontSize: '26px' }}>⚙️</span>, iconBg: '#f8fafc', title: 'Settings', subtitle: 'Company, stores and checklist', href: '/settings' },
    { icon: <span style={{ fontSize: '26px' }}>🏆</span>, iconBg: '#fefce8', title: 'Performance', subtitle: 'Store and staff performance overview', href: '/performance' },
  ]

  return (
    <div style={{ minHeight: '100vh', background: '#f0f4f0' }}>

      {/* Viewing store banner — shows for both franchisor and franchisee owner */}
      {viewingAsStore && (
        <div style={{ background: '#0a1f12', padding: '10px 40px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 18 }}>👁️</span>
            <span style={{ color: '#fff', fontSize: 13, fontWeight: 600 }}>
              Viewing: <strong>{viewingAsStore.name}</strong>
              {isFranchisor && <span style={{ color: 'rgba(255,255,255,0.5)', marginLeft: 8 }}>— Franchisor view</span>}
              {isFranchiseeOwner && <span style={{ color: 'rgba(255,255,255,0.5)', marginLeft: 8 }}>— Franchisee owner view</span>}
            </span>
          </div>
          <button
            onClick={() => window.close()}
            style={{ background: 'rgba(255,255,255,0.15)', border: '1px solid rgba(255,255,255,0.3)', color: '#fff', borderRadius: 8, padding: '6px 14px', cursor: 'pointer', fontSize: 13, fontWeight: 600 }}
          >
            ← Close Store View
          </button>
        </div>
      )}

      <header style={{ background: 'linear-gradient(135deg, #0a1f12 0%, #1a5c38 100%)', position: 'sticky', top: 0, zIndex: 10, padding: '0 40px' }}>
        <div style={{ maxWidth: '1200px', margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: '72px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{ width: '40px', height: '40px', borderRadius: '12px', background: 'rgba(255,255,255,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                <path d="M3 10L8 15L17 6" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </div>
            <div>
              <div style={{ fontWeight: '800', fontSize: '16px', color: 'white', letterSpacing: '-0.3px' }}>CompliTrack</div>
              <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.55)' }}>{profile?.full_name}</div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            {/* Show portal back button for franchisor or franchisee owner */}
            {(isFranchisor || (isFranchiseeOwner && viewingAsStore)) && (
              <button
                onClick={portalBackAction}
                style={{ padding: '8px 16px', border: '1.5px solid rgba(255,255,255,0.4)', borderRadius: '10px', fontSize: '13px', fontWeight: '700', color: 'white', background: 'rgba(255,255,255,0.15)', cursor: 'pointer' }}
              >
                {portalBackLabel}
              </button>
            )}
            {/* Also show for franchisee owner when NOT viewing a specific store */}
            {isFranchiseeOwner && !viewingAsStore && stores.length > 1 && (
              <button
                onClick={() => router.push('/org')}
                style={{ padding: '8px 16px', border: '1.5px solid rgba(255,255,255,0.4)', borderRadius: '10px', fontSize: '13px', fontWeight: '700', color: 'white', background: 'rgba(255,255,255,0.15)', cursor: 'pointer' }}
              >
                ← All Stores
              </button>
            )}
            {unreadMessages > 0 && (
              <button onClick={() => router.push('/chat')} style={{ position: 'relative', background: 'rgba(255,255,255,0.1)', border: '1.5px solid rgba(255,255,255,0.2)', borderRadius: '10px', padding: '8px 14px', color: '#fff', cursor: 'pointer', fontSize: '13px', fontWeight: 600 }}>
                💬 {unreadMessages} unread
              </button>
            )}
            {stores.length > 1 && !viewingAsStore && (
              <select
                value={selectedStore?.id}
                onChange={(e) => setSelectedStore(stores.find(s => s.id === e.target.value) || null)}
                style={{ padding: '8px 12px', border: '1.5px solid rgba(255,255,255,0.2)', borderRadius: '10px', fontSize: '13px', color: 'white', outline: 'none', background: 'rgba(255,255,255,0.1)', cursor: 'pointer' }}
              >
                {stores.map(s => <option key={s.id} value={s.id} style={{ color: '#111', background: 'white' }}>{s.name}</option>)}
              </select>
            )}
            <button onClick={handleSignOut} style={{ padding: '8px 16px', border: '1.5px solid rgba(255,255,255,0.25)', borderRadius: '10px', fontSize: '13px', fontWeight: '600', color: 'white', background: 'rgba(255,255,255,0.1)', cursor: 'pointer' }}>Sign out</button>
          </div>
        </div>
      </header>

      <div style={{ background: 'linear-gradient(135deg, #0a1f12 0%, #1a5c38 100%)', padding: '40px 40px 100px' }}>
        <div style={{ maxWidth: '1200px', margin: '0 auto' }}>
          <h1 style={{ fontSize: '32px', fontWeight: '800', color: 'white', margin: '0 0 6px', letterSpacing: '-0.5px' }}>
            {greeting()}, {viewingAsStore ? viewingAsStore.name : profile?.full_name?.split(' ')[0]} 👋
          </h1>
          <p style={{ fontSize: '15px', color: 'rgba(255,255,255,0.6)', margin: 0 }}>
            {selectedStore?.name} • {new Date().toLocaleDateString('en-ZA', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}
          </p>
        </div>
      </div>

      <main style={{ maxWidth: '1200px', margin: '-60px auto 0', padding: '0 40px 60px', position: 'relative', zIndex: 1 }}>
        {accountStatus === 'overdue' && (
          <div style={{ background: '#fffbeb', border: '1.5px solid #fde68a', borderRadius: 16, padding: '14px 20px', marginBottom: 20, display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ fontSize: 24 }}>⚠️</span>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 700, color: '#92400e', fontSize: 15 }}>Payment overdue</div>
              <div style={{ fontSize: 13, color: '#b45309' }}>Your account has an outstanding payment. Please contact us to avoid suspension.</div>
            </div>
            <a href="https://wa.me/27824900489" target="_blank"
              style={{ background: '#d97706', color: '#fff', borderRadius: 10, padding: '8px 16px', fontWeight: 700, fontSize: 13, textDecoration: 'none' }}>
              Contact us
            </a>
          </div>
        )}

        {isSignedOff && (
          <div style={{ background: 'white', border: '1.5px solid #bbf7d0', borderRadius: '16px', padding: '18px 24px', display: 'flex', alignItems: 'center', gap: '14px', marginBottom: '24px', boxShadow: '0 4px 20px rgba(0,0,0,0.06)' }}>
            <div style={{ width: '38px', height: '38px', borderRadius: '10px', background: '#dcfce7', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
                <path d="M3 9L7 13L15 5" stroke="#166534" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
              </svg>
            </div>
            <div>
              <p style={{ fontWeight: '700', color: '#166534', margin: '0 0 2px', fontSize: '14px' }}>Today&apos;s session is complete</p>
              <p style={{ fontSize: '12px', color: '#16a34a', margin: 0 }}>Signed off at {todaySession?.signed_off_at ? new Date(todaySession.signed_off_at).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' }) : ''}</p>
            </div>
          </div>
        )}

        {!hasSession && (
          <div style={{ background: 'white', border: '1.5px solid #fde68a', borderRadius: '16px', padding: '18px 24px', display: 'flex', alignItems: 'center', gap: '14px', marginBottom: '24px', boxShadow: '0 4px 20px rgba(0,0,0,0.06)' }}>
            <div style={{ width: '38px', height: '38px', borderRadius: '10px', background: '#fef3c7', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontSize: '18px' }}>⚠️</div>
            <div>
              <p style={{ fontWeight: '700', color: '#92400e', margin: '0 0 2px', fontSize: '14px' }}>No session started today</p>
              <p style={{ fontSize: '12px', color: '#b45309', margin: 0 }}>Open the CompliTrack app to start today&apos;s compliance session</p>
            </div>
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '16px' }}>
          {cards.map((card, i) => (
            <div
              key={i}
              onClick={() => router.push(card.href)}
              style={{ background: 'white', borderRadius: '20px', border: '1.5px solid #eef2ee', padding: '28px', cursor: 'pointer', transition: 'all 0.2s', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}
              onMouseEnter={(e) => { e.currentTarget.style.boxShadow = '0 8px 32px rgba(26,92,56,0.12)'; e.currentTarget.style.transform = 'translateY(-3px)'; e.currentTarget.style.borderColor = '#bbf7d0' }}
              onMouseLeave={(e) => { e.currentTarget.style.boxShadow = '0 2px 8px rgba(0,0,0,0.04)'; e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.borderColor = '#eef2ee' }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: '20px' }}>
                <div style={{ width: '52px', height: '52px', borderRadius: '14px', background: card.iconBg, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  {card.icon}
                </div>
                {card.badge && (
                  <span style={{ fontSize: '11px', fontWeight: '700', padding: '4px 10px', borderRadius: '100px', color: card.badgeColor, background: card.badgeBg }}>
                    {card.badge}
                  </span>
                )}
              </div>
              <h3 style={{ fontSize: '16px', fontWeight: '800', color: '#111', margin: '0 0 6px' }}>{card.title}</h3>
              <p style={{ fontSize: '13px', color: '#9ca3af', margin: 0, lineHeight: '1.5' }}>{card.subtitle}</p>
              {card.extra}
            </div>
          ))}
        </div>

        <div style={{ marginTop: '48px', textAlign: 'center' }}>
          <p style={{ fontSize: '12px', color: '#9ca3af' }}>CompliTrack © 2026 • Store Management Platform • South Africa 🇿🇦</p>
        </div>
      </main>
    </div>
  )
}

export default function DashboardPage() {
  return (
    <Suspense fallback={
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f0f4f0' }}>
        <p style={{ color: '#9ca3af' }}>Loading...</p>
      </div>
    }>
      <DashboardContent />
    </Suspense>
  )
}
