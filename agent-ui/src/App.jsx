import { toolFetch } from './v3Api';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './App.css'
import './extra.css'
import AppIcon from './Icon.jsx'
import {
  APP_VERSION,
  CONDITIONS,
  LISTING_LIMIT,
  MAX_LOGS,
  STATUS,
  STATUS_LIST,
  nextListingId,
} from './constants.js'
import { addRecord, bulkAdd, clearStore, deleteRecord, getAll, putRecord } from './db.js'
import { cleanCell } from './csv.js'
import { ListingTable, StatCard } from './components.jsx'
import ProductsPage from './ProductsPage.jsx'
import ListingsPage from './ListingsPage.jsx'
import FacebookMarketplacePage from './FacebookMarketplacePage.jsx'
import { AIAgentPage, FacebookConnection, ImagesPage, LogsPage, SettingsPage } from './OtherPages.jsx'

/* ---------- Navigation ---------- */

const MENU = [
  { name: 'Overview', icon: 'overview' },
  { name: 'Products', icon: 'products' },
  { name: 'Listings', icon: 'listings' },
  { name: 'Facebook Marketplace', icon: 'facebook' },
  { name: 'AI Agent', icon: 'ai' },
  { name: 'Images', icon: 'images' },
  { name: 'Activity Logs', icon: 'logs' },
  { name: 'Settings', icon: 'settings' },
]

const QUICK_ACTIONS = [
  { label: 'Import Products', hint: 'Add products to your workspace', icon: 'plus', tone: '', target: 'Products' },
  { label: 'Open AI Agent', hint: 'Prepare listing content', icon: 'sparkles', tone: 'purple', target: 'AI Agent' },
  { label: 'Review Listings', hint: 'Check your saved drafts', icon: 'check', tone: 'green', target: 'Listings' },
]

const SUBTITLES = {
  Overview: 'Manage your Facebook Marketplace listing workflow.',
  Products: 'Add, edit and organise the products you want to sell.',
  Listings: `Create and review listings. You can keep up to ${LISTING_LIMIT}.`,
  'Facebook Marketplace': 'Create and save Facebook Marketplace drafts.',
  'AI Agent': 'Prepare listing drafts from your products.',
  Images: 'Browse every product photo in one place.',
  'Activity Logs': 'See what has happened in your workspace.',
  Settings: 'Workspace information and data controls.',
}

const byNewest = (a, b) => String(b.createdAt).localeCompare(String(a.createdAt))

/* ---------- App ---------- */

function App() {
  const [active, setActive] = useState('Overview')
  const [products, setProducts] = useState([])
  const [listings, setListings] = useState([])
  const [logs, setLogs] = useState([])
  const [loadState, setLoadState] = useState('loading') // loading | ready | error
  const [seedProductId, setSeedProductId] = useState(null)
  const logsRef = useRef([])
  const [facebookStats, setFacebookStats] = useState(null)
  const [facebookLoading, setFacebookLoading] = useState(false)
  const [facebookError, setFacebookError] = useState('')

  const refreshFacebookStats = useCallback(async () => {
    setFacebookLoading(true)
    setFacebookError('')
    try {
      const response = await toolFetch({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'facebook_seller_hub_stats', arguments: {} }),
      })
      const result = await response.json()
      if (!response.ok || result.isError) throw new Error(result.error || 'Facebook data unavailable')
      const raw = result.content?.find((item) => item.type === 'text')?.text
      if (!raw) throw new Error('Facebook returned no statistics')
      setFacebookStats(JSON.parse(raw))
    } catch (error) {
      setFacebookError(error.message || 'Unable to load Facebook statistics')
    } finally {
      setFacebookLoading(false)
    }
  }, [])



  useEffect(() => {
    let cancelled = false
    Promise.all([getAll('products'), getAll('listings'), getAll('logs')])
      .then(([savedProducts, savedListings, savedLogs]) => {
        if (cancelled) return
        const sortedLogs = [...savedLogs].sort((a, b) => b.id - a.id)
        logsRef.current = sortedLogs
        setProducts([...savedProducts].sort(byNewest))
        setListings([...savedListings].sort(byNewest))
        setLogs(sortedLogs)
        setLoadState('ready')
      })
      .catch(() => !cancelled && setLoadState('error'))
    return () => {
      cancelled = true
    }
  }, [])

  /* ----- activity log ----- */

  const logActivity = useCallback(async (action, detail = '') => {
    const entry = { time: new Date().toISOString(), action, detail }
    try {
      entry.id = await addRecord('logs', entry)
      const next = [entry, ...logsRef.current]
      const overflow = next.slice(MAX_LOGS)
      logsRef.current = next.slice(0, MAX_LOGS)
      setLogs(logsRef.current)
      overflow.forEach((old) => deleteRecord('logs', old.id).catch(() => {}))
    } catch {
      /* logging must never break the action that triggered it */
    }
  }, [])

  async function clearLogs() {
    try {
      await clearStore('logs')
      logsRef.current = []
      setLogs([])
      logActivity('Activity log cleared')
    } catch {
      /* ignore */
    }
  }

  /* ----- products ----- */

  async function saveProduct(product, isEdit) {
    try {
      if (isEdit) await putRecord('products', product)
      else await addRecord('products', product)
      setProducts((previous) =>
        isEdit
          ? previous.map((p) => (p.productId === product.productId ? product : p))
          : [product, ...previous]
      )
      logActivity(isEdit ? 'Product updated' : 'Product added', `${product.name} (${product.productId})`)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: error?.name === 'ConstraintError' ? 'duplicate' : 'failed' }
    }
  }

  async function removeProduct(product) {
    try {
      await deleteRecord('products', product.productId)
      setProducts((previous) => previous.filter((p) => p.productId !== product.productId))
      logActivity('Product deleted', `${product.name} (${product.productId})`)
      return true
    } catch {
      return false
    }
  }

  async function importProducts(rows) {
    try {
      const existing = new Set((await getAll('products')).map((p) => p.productId))
      const toAdd = []
      const skipped = []
      const base = Date.now()

      rows.forEach((row, index) => {
        const line = index + 2
        const productId = cleanCell(row.productid)
        const name = cleanCell(row.name)
        const rawPrice = cleanCell(row.price)
        const price = Number(rawPrice)
        if (!productId || !name) return skipped.push(`row ${line}: missing product ID or name`)
        if (rawPrice === '' || !Number.isFinite(price) || price < 0) return skipped.push(`row ${line}: invalid price`)
        if (existing.has(productId)) return skipped.push(`row ${line}: ${productId} already exists`)
        existing.add(productId)
        const condition =
          CONDITIONS.find((c) => c.toLowerCase() === cleanCell(row.condition).toLowerCase()) || 'Used'
        toAdd.push({
          productId,
          name,
          price,
          condition,
          location: cleanCell(row.location),
          notes: cleanCell(row.notes),
          images: [],
          createdAt: new Date(base + index).toISOString(),
        })
      })

      if (toAdd.length) {
        await bulkAdd('products', toAdd)
        setProducts((previous) => [...toAdd.reverse(), ...previous])
      }
      logActivity('Products imported', `${toAdd.length} imported, ${skipped.length} skipped`)
      return { added: toAdd.length, skipped }
    } catch {
      return { error: true }
    }
  }

  /* ----- listings (the 20-listing limit is checked against the database) ----- */

  async function saveListing(listing, isNew) {
    try {
      if (isNew) {
        const current = await getAll('listings')
        if (current.length >= LISTING_LIMIT) return { ok: false, error: 'limit' }
        if (current.some((l) => l.id === listing.id)) return { ok: false, error: 'duplicate' }
        await addRecord('listings', listing)
        setListings((previous) => [listing, ...previous])
      } else {
        await putRecord('listings', listing)
        setListings((previous) => previous.map((l) => (l.id === listing.id ? listing : l)))
      }
      logActivity(isNew ? 'Listing created' : 'Listing updated', `${listing.title} (${listing.id})`)
      return { ok: true, id: listing.id }
    } catch {
      return { ok: false, error: 'failed' }
    }
  }

  async function removeListing(listing) {
    try {
      await deleteRecord('listings', listing.id)
      setListings((previous) => previous.filter((l) => l.id !== listing.id))
      logActivity('Listing deleted', `${listing.title} (${listing.id})`)
      return true
    } catch {
      return false
    }
  }

  async function changeStatus(listing, status) {
    const updated = { ...listing, status, updatedAt: new Date().toISOString() }
    try {
      await putRecord('listings', updated)
      setListings((previous) => previous.map((l) => (l.id === listing.id ? updated : l)))
      logActivity('Listing status changed', `${listing.id}: ${listing.status} → ${status}`)
    } catch {
      /* the select snaps back because state was not changed */
    }
  }

  async function createDraftListing(product, draft) {
    const current = await getAll('listings')
    return saveListing(
      {
        id: nextListingId(current),
        productId: product.productId,
        title: draft.title,
        description: draft.description,
        price: Number(product.price) || 0,
        status: STATUS.DRAFT,
        createdAt: new Date().toISOString(),
      },
      true
    )
  }

  async function importListings(rows) {
    try {
      const current = await getAll('listings')
      const ids = new Set(current.map((l) => l.id))
      let room = LISTING_LIMIT - current.length
      const toAdd = []
      const skipped = []
      const base = Date.now()

      rows.forEach((row, index) => {
        const line = index + 2
        const id = cleanCell(row.id)
        const title = cleanCell(row.title)
        const rawPrice = cleanCell(row.price)
        const price = Number(rawPrice)
        if (!id || !title) return skipped.push(`row ${line}: missing ID or title`)
        if (rawPrice === '' || !Number.isFinite(price) || price < 0) return skipped.push(`row ${line}: invalid price`)
        if (ids.has(id)) return skipped.push(`row ${line}: ${id} already exists`)
        if (room <= 0) return skipped.push(`row ${line}: listing limit of ${LISTING_LIMIT} reached`)
        ids.add(id)
        room -= 1
        const status =
          STATUS_LIST.find((s) => s.toLowerCase() === cleanCell(row.status).toLowerCase()) || STATUS.DRAFT
        toAdd.push({
          id,
          productId: cleanCell(row.productid),
          title: title.slice(0, 100),
          description: cleanCell(row.description),
          price,
          status,
          createdAt: new Date(base + index).toISOString(),
        })
      })

      if (toAdd.length) {
        await bulkAdd('listings', toAdd)
        setListings((previous) => [...toAdd.reverse(), ...previous])
      }
      logActivity('Listings imported', `${toAdd.length} imported, ${skipped.length} skipped`)
      return { added: toAdd.length, skipped }
    } catch {
      return { error: true }
    }
  }

  async function clearAllData() {
    try {
      await Promise.all([clearStore('products'), clearStore('listings'), clearStore('logs')])
      logsRef.current = []
      setProducts([])
      setListings([])
      setLogs([])
      logActivity('All data deleted')
      return true
    } catch {
      return false
    }
  }

  /* ----- derived ----- */

  const totalListings = listings.length
  const usagePercent = Math.min((totalListings / LISTING_LIMIT) * 100, 100)
  const countByStatus = useMemo(
    () =>
      listings.reduce((acc, item) => {
        acc[item.status] = (acc[item.status] || 0) + 1
        return acc
      }, {}),
    [listings]
  )

  const clearSeed = useCallback(() => setSeedProductId(null), [])

  function startListingFor(product) {
    setSeedProductId(product.productId)
    setActive('Listings')
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon" aria-hidden="true">
  <svg viewBox="0 0 48 48" width="32" height="32" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M9 36V12L24 27L39 12V36" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M17 36V23" stroke="currentColor" strokeWidth="4" strokeLinecap="round"/>
    <path d="M31 36V23" stroke="currentColor" strokeWidth="4" strokeLinecap="round"/>
  </svg>
</div>
          <div>
            <h2>MARKETPILOT</h2>
            <span>AI LISTING ASSISTANT</span>
          </div>
        </div>

        <div className="workspace-label">WORKSPACE</div>

        <nav className="navigation" aria-label="Main navigation">
          {MENU.map((item) => (
            <button
              key={item.name}
              type="button"
              className={active === item.name ? 'nav-item active' : 'nav-item'}
              aria-current={active === item.name ? 'page' : undefined}
              onClick={() => setActive(item.name)}
            >
              <span className="nav-icon"><AppIcon name={item.icon} size={19} /></span>
              {item.name}
              {item.name === 'Products' && <span className="nav-count">{products.length}</span>}
              {item.name === 'Listings' && <span className="nav-count">{totalListings}</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="system-status" role="status">
            <span className="online-dot" aria-hidden="true"></span>
            <div>
              <strong>System Online</strong>
              <small>Local environment</small>
            </div>
          </div>
          <div className="version">MARKETPILOT {APP_VERSION}</div>
          <small style={{ display: 'block', marginTop: '4px', fontSize: '10px', opacity: 0.85 }}>
            Owned by Hafiz Subhan Ali | <a href="https://www.instagram.com/ch_subhan53/" target="_blank" rel="noopener noreferrer" style={{ color: '#c084fc', textDecoration: 'none' }}>@ch_subhan53</a> | <a href="https://github.com/chsubhan53" target="_blank" rel="noopener noreferrer" style={{ color: '#c084fc', textDecoration: 'none' }}>GitHub</a>
          </small>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <nav className="breadcrumb" aria-label="Breadcrumb">
            Workspace <span>/</span> {active}
          </nav>
          <div className="top-actions">
            <span className="local-badge">
              <span className="online-dot" aria-hidden="true"></span> LOCAL MODE
            </span>
            <div className="avatar" aria-label="Account: MarketPilot user">MP</div>
          </div>
        </header>

        <div className="content">
          <div className="page-heading">
            <div>
              <p className="eyebrow">YOUR WORKSPACE</p>
              <h1>{active}</h1>
              <p className="subtitle">{SUBTITLES[active]}</p>
            </div>
            <div className="date-label">MARKETPILOT {APP_VERSION}</div>
          </div>

          {loadState === 'loading' && <p className="mp-state">Loading your workspaceÃ¢â‚¬Â¦</p>}
          {loadState === 'error' && (
            <p className="product-message error" role="alert">
              Your saved data could not be loaded. Make sure the browser allows site storage
              (not a private window), then refresh the page.
            </p>
          )}

          {loadState === 'ready' && (
            <>
              {active === 'Overview' && (
                <Overview
                  listings={listings}
                  totalListings={totalListings}
                  usagePercent={usagePercent}
                  countByStatus={countByStatus}
                  onNavigate={setActive}
                  facebookStats={facebookStats}
                  facebookLoading={facebookLoading}
                  facebookError={facebookError}
                  onRefreshFacebook={refreshFacebookStats}
                />
              )}

              {active === 'Products' && (
                <ProductsPage
                  products={products}
                  onSave={saveProduct}
                  onDelete={removeProduct}
                  onImport={importProducts}
                  onCreateListing={startListingFor}
                  log={logActivity}
                />
              )}

              {active === 'Listings' && (
                <ListingsPage
                  listings={listings}
                  products={products}
                  seedProductId={seedProductId}
                  onSeedUsed={clearSeed}
                  onSave={saveListing}
                  onDelete={removeListing}
                  onStatus={changeStatus}
                  onImport={importListings}
                  log={logActivity}
                />
              )}

              {active === 'Facebook Marketplace' && <FacebookMarketplacePage />}

              {active === 'AI Agent' && (
                <AIAgentPage products={products} listings={listings} onCreate={createDraftListing} />
              )}
              {active === 'Images' && <ImagesPage products={products} />}
              {active === 'Activity Logs' && <LogsPage logs={logs} onClear={clearLogs} />}
              {active === 'Settings' && (
                <>
                  <FacebookConnection />
                  <SettingsPage products={products} listings={listings} logs={logs} onClearAll={clearAllData} />
                </>
              )}
            </>
          )}

          <footer>
            <span>© {new Date().getFullYear()} MARKETPILOT</span>
            <span>Built for your Marketplace workflow</span>
          </footer>
        </div>
      </main>
    </div>
  )
}

/* ---------- Overview ---------- */

function Overview({ listings, totalListings, usagePercent, countByStatus, onNavigate, facebookStats, facebookLoading, facebookError, onRefreshFacebook }) {
  return (
    <>
      <section className="welcome-card">
        <div>
          <span className="welcome-tag">✦ YOUR AI WORKSPACE</span>
          <h2>Welcome to MarketPilot</h2>
          <p>Prepare, review and manage your Facebook Marketplace listings from one place.</p>
          <button type="button" className="primary-btn" onClick={() => onNavigate('Products')}>
            Explore Products <span aria-hidden="true">→</span>
          </button>
        </div>
        <div className="welcome-art" aria-hidden="true">✦</div>
      </section>

      <div className="section-heading">
        <div>
          <h2>Workspace Overview</h2>
          <p>Your listing progress at a glance.</p>
        </div>
        <span className="limit-label">LIMIT: {LISTING_LIMIT} TOTAL LISTINGS</span>
      </div>

      <section className="stats-grid">
        <StatCard title="Total Listings" icon="layers" caption="Overall listing capacity used">
          <h3>
            {totalListings}
            <small> / {LISTING_LIMIT}</small>
          </h3>
          <div
            className="progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={LISTING_LIMIT}
            aria-valuenow={totalListings}
            aria-label="Listing capacity used"
          >
            <div style={{ width: `${usagePercent}%` }} />
          </div>
        </StatCard>

        <StatCard title="Draft Ready" icon="sparkles" tone="purple" caption="AI-prepared drafts">
          <h3>{countByStatus[STATUS.DRAFT] || 0}</h3>
        </StatCard>

        <StatCard title="Needs Review" icon="alert" tone="orange" caption="Waiting for your review">
          <h3>{countByStatus[STATUS.REVIEW] || 0}</h3>
        </StatCard>

        <StatCard title="Approved" icon="check" tone="green" caption="Approved by you">
          <h3>{countByStatus[STATUS.APPROVED] || 0}</h3>
        </StatCard>
      </section>

      <div className="section-heading">
        <div>
          <h2>Facebook Account Overview</h2>
          <p>Live figures from your Facebook Marketplace Seller Dashboard. A dash means data has not synced yet.</p>
        </div>
        <button type="button" className="text-btn" onClick={onRefreshFacebook} disabled={facebookLoading}>
          {facebookLoading ? 'Refreshing...' : 'Refresh Facebook'}
        </button>
      </div>

      {facebookError && <div className="panel"><p>{facebookError}</p></div>}

      <section className="stats-grid">
        <StatCard title="Needs Attention" icon="alert" tone="orange"
          caption={facebookStats ? `All-listings scan: ${facebookStats.inspectedCounts?.needsAttention ?? 0}${facebookStats.exactCounts?.needsAttention ? '' : ' (partial)'}` : 'Facebook Seller Hub'}>
          <h3>{facebookStats?.counts?.needsAttention ?? '—'}</h3>
        </StatCard>
        <StatCard title="Active & Pending" icon="package" tone="green"
          caption={facebookStats ? `Inspected: ${facebookStats.inspectedCounts?.activePending ?? 0}${facebookStats.exactCounts?.activePending ? '' : ' (partial)'}` : 'Facebook Seller Hub'}>
          <h3>{facebookStats?.counts?.activePending ?? '—'}</h3>
        </StatCard>
        <StatCard title="Sold & Out of Stock" icon="check"
          caption={facebookStats ? `Inspected: ${facebookStats.inspectedCounts?.soldOutOfStock ?? 0}${facebookStats.exactCounts?.soldOutOfStock ? '' : ' (partial)'}` : 'Facebook Seller Hub'}>
          <h3>{facebookStats?.counts?.soldOutOfStock ?? '—'}</h3>
        </StatCard>
        <StatCard title="Facebook Drafts" icon="listings" tone="purple"
          caption={facebookStats ? `Inspected: ${facebookStats.inspectedCounts?.drafts ?? 0}${facebookStats.exactCounts?.drafts ? '' : ' (partial)'}` : 'Facebook Seller Hub'}>
          <h3>{facebookStats?.counts?.drafts ?? '—'}</h3>
        </StatCard>
      </section>

      <div className="section-heading">
        <div>
          <h2>Marketplace Insights</h2>
          <p>Facebook performance · Last 7 days</p>
        </div>
        <span className="limit-label">
          {facebookStats?.fetchedAt
            ? `SYNCED: ${new Date(facebookStats.fetchedAt).toLocaleString()}`
            : 'NOT SYNCED'}
        </span>
      </div>

      <section className="stats-grid">
        <StatCard title="Listing Clicks" icon="clicks" caption="Last 7 days">
          <h3>{facebookStats?.insights?.clicks ?? '—'}</h3>
        </StatCard>
        <StatCard title="Listing Saves" icon="bookmark" caption="Last 7 days">
          <h3>{facebookStats?.insights?.saves ?? '—'}</h3>
        </StatCard>
        <StatCard title="Listing Shares" icon="share" caption="Last 7 days">
          <h3>{facebookStats?.insights?.shares ?? '—'}</h3>
        </StatCard>
        <StatCard title="Marketplace Followers" icon="users" caption="Last 7 days">
          <h3>{facebookStats?.insights?.followers ?? '—'}</h3>
        </StatCard>
      </section>
      <section className="bottom-grid">
        <div className="panel">
          <div className="panel-heading">
            <div>
              <h2>Recent Listings</h2>
              <p>Your latest listing records</p>
            </div>
            <button type="button" className="text-btn" onClick={() => onNavigate('Listings')}>
              View all <span aria-hidden="true">→</span>
            </button>
          </div>
          <ListingTable listings={listings.slice(0, 3)} emptyText="No listings yet. Create one from the Listings page." />
        </div>

        <div className="panel quick-panel">
          <div className="panel-heading">
            <div>
              <h2>Quick Actions</h2>
              <p>Choose your next task</p>
            </div>
          </div>
          {QUICK_ACTIONS.map((action) => (
            <button key={action.label} type="button" className="quick-action" onClick={() => onNavigate(action.target)}>
              <span className={`quick-icon ${action.tone}`.trim()}><AppIcon name={action.icon} size={20} /></span>
              <span>
                <strong>{action.label}</strong>
                <small>{action.hint}</small>
              </span>
              <b aria-hidden="true">→</b>
            </button>
          ))}
        </div>
      </section>
    </>
  )
}

export default App









