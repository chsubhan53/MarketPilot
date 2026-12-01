import { toolFetch } from './v3Api';
import { useEffect, useMemo, useState } from 'react'
import { APP_VERSION, LISTING_LIMIT, MAX_LOGS, STATUS, currency, formatDateTime, generateDraft } from './constants.js'
import { Notice } from './components.jsx'

/* ---------- AI Agent (local template drafts) ---------- */

export function AIAgentPage({ products, listings, onCreate }) {
  const [productId, setProductId] = useState('')
  const [notice, setNotice] = useState(null)
  const [busy, setBusy] = useState(false)

  const product = products.find((p) => p.productId === productId)
  const draft = product ? generateDraft(product) : null
  const atLimit = listings.length >= LISTING_LIMIT

  async function create() {
    if (!product || busy) return
    setBusy(true)
    const result = await onCreate(product, draft)
    setBusy(false)
    setNotice(
      result.ok
        ? { tone: 'success', text: `Draft listing ${result.id} was created. Review it in Listings.` }
        : {
            tone: 'error',
            text: result.error === 'limit' ? `Listing limit reached (${LISTING_LIMIT}). Delete a listing first.` : 'The draft could not be saved.',
          }
    )
  }

  return (
    <section className="panel full-panel mp-agent">
      <div className="panel-heading">
        <div>
          <h2>Draft generator</h2>
          <p>Template-based drafts created on your computer. No external AI service is connected.</p>
        </div>
        <span className="limit-label">{listings.length} / {LISTING_LIMIT} USED</span>
      </div>

      {products.length === 0 ? (
        <p className="product-empty">Add a product first, then come back to generate a draft.</p>
      ) : (
        <>
          <div className="product-fields">
            <label className="product-field-wide">
              Choose a product
              <select value={productId} onChange={(event) => { setProductId(event.target.value); setNotice(null) }}>
                <option value="">Select a productâ€¦</option>
                {products.map((p) => (
                  <option key={p.productId} value={p.productId}>
                    {p.productId} Â· {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {draft && (
            <div className="mp-draft" aria-label="Draft preview">
              <strong>{draft.title}</strong>
              <b>{currency.format(Number(product.price) || 0)}</b>
              <p>{draft.description}</p>
            </div>
          )}

          <Notice notice={notice} />
          <div className="mp-form-actions">
            <button type="button" className="product-submit" disabled={!product || atLimit || busy} onClick={create}>
              {busy ? 'Creatingâ€¦' : 'Create draft listing'}
            </button>
          </div>
        </>
      )}
    </section>
  )
}

/* ---------- Images ---------- */

export function ImagesPage({ products }) {
  const [selected, setSelected] = useState(null)

  const all = useMemo(
    () =>
      products.flatMap((product) =>
        (product.images || []).map((image, index) => ({ ...image, key: `${product.productId}-${index}`, product }))
      ),
    [products]
  )

  useEffect(() => {
    if (!selected) return
    const onKey = (event) => event.key === 'Escape' && setSelected(null)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selected])

  return (
    <section className="panel full-panel">
      <div className="panel-heading">
        <div>
          <h2>Image library</h2>
          <p>{all.length} image(s) across {products.length} product(s). Upload images from the Products page.</p>
        </div>
      </div>

      {all.length === 0 ? (
        <p className="product-empty">No images yet. Add product photos on the Products page.</p>
      ) : (
        <ul className="mp-image-grid">
          {all.map((image) => (
            <li key={image.key}>
              <button type="button" className="mp-image-tile" onClick={() => setSelected(image)} aria-label={`View ${image.name}`}>
                <img src={image.data} alt={image.name} />
              </button>
              <small>{image.product.name}</small>
            </li>
          ))}
        </ul>
      )}

      {selected && (
        <div className="mp-lightbox" role="dialog" aria-modal="true" aria-label="Image preview" onClick={() => setSelected(null)}>
          <img src={selected.data} alt={selected.name} />
          <button type="button" className="mp-btn" onClick={() => setSelected(null)}>
            Close
          </button>
        </div>
      )}
    </section>
  )
}

/* ---------- Activity logs ---------- */

export function LogsPage({ logs, onClear }) {
  const [search, setSearch] = useState('')
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    if (!term) return logs
    return logs.filter((entry) => `${entry.action} ${entry.detail}`.toLowerCase().includes(term))
  }, [logs, search])

  return (
    <section className="panel full-panel">
      <div className="panel-heading">
        <div>
          <h2>Activity history</h2>
          <p>{logs.length} recorded action(s). The latest {MAX_LOGS} are kept.</p>
        </div>
        <button
          type="button"
          className="product-delete"
          disabled={logs.length === 0}
          onClick={() => window.confirm('Clear the whole activity log?') && onClear()}
        >
          Clear log
        </button>
      </div>

      <input
        className="search-input"
        type="search"
        placeholder="Search activityâ€¦"
        aria-label="Search activity"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />

      <ul className="mp-log-list">
        {filtered.map((entry) => (
          <li key={entry.id}>
            <span className="mp-log-time">{formatDateTime(entry.time)}</span>
            <strong>{entry.action}</strong>
            <span>{entry.detail}</span>
          </li>
        ))}
        {filtered.length === 0 && (
          <li className="product-empty">{logs.length ? 'No activity matches your search.' : 'No activity yet.'}</li>
        )}
      </ul>
    </section>
  )
}

/* ---------- Settings ---------- */

export function SettingsPage({ products, listings, logs, onClearAll }) {
  const [notice, setNotice] = useState(null)
  const imageCount = products.reduce((sum, p) => sum + (p.images?.length || 0), 0)
  const approved = listings.filter((l) => l.status === STATUS.APPROVED).length

  async function clearAll() {
    const confirmed = window.confirm(
      'Delete ALL products, images, listings and activity from this computer? This cannot be undone.'
    )
    if (!confirmed) return
    const ok = await onClearAll()
    setNotice(ok ? { tone: 'success', text: 'All data was deleted.' } : { tone: 'error', text: 'The data could not be deleted.' })
  }

  return (
    <section className="panel full-panel">
      <div className="panel-heading">
        <div>
          <h2>Workspace</h2>
          <p>Everything is stored in this browser on this computer.</p>
        </div>
        <span className="limit-label">MARKETPILOT {APP_VERSION}</span>
      </div>

      <dl className="mp-settings-grid">
        <div><dt>Listing limit</dt><dd>{LISTING_LIMIT}</dd></div>
        <div><dt>Products</dt><dd>{products.length}</dd></div>
        <div><dt>Images</dt><dd>{imageCount}</dd></div>
        <div><dt>Listings</dt><dd>{listings.length}</dd></div>
        <div><dt>Approved</dt><dd>{approved}</dd></div>
        <div><dt>Log entries</dt><dd>{logs.length}</dd></div>
      </dl>

      <Notice notice={notice} />
      <div className="mp-form-actions">
        <button type="button" className="product-delete" onClick={clearAll}>
          Delete all data
        </button>
      </div>
    </section>
  )
}

/* ---------- Facebook Connection ---------- */

export function FacebookConnection({ onLog }) {
  const [status, setStatus] = useState('checking')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState(null)

  async function checkConnection() {
    setBusy(true)
    setNotice(null)
    try {
      const response = await toolFetch({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'fb_login_status', arguments: {} }),
      })
      const result = await response.json()
      if (!response.ok || result.isError) throw new Error('Connection status check failed.')
      const output = (result.content || []).map((item) => item.text || '').join('\n')
      const loggedIn = /logged_in:\s*true/i.test(output)
      setStatus(loggedIn ? 'connected' : 'disconnected')
      setNotice({ tone: loggedIn ? 'success' : 'info', text: output || 'Status checked. Review the Facebook browser result.' })
    } catch (error) {
      setStatus('error')
      setNotice({ tone: 'error', text: error.message || 'Could not reach MarketPilot backend.' })
    } finally {
      setBusy(false)
    }
  }

  async function connectFacebook() {
    setBusy(true)
    setNotice(null)
    try {
      const response = await toolFetch({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'fb_login', arguments: {} }),
      })
      const result = await response.json()
      if (!response.ok || result.isError) throw new Error('Facebook login could not be started.')
      const output = (result.content || []).map((item) => item.text || '').join('\n')
      setNotice({ tone: 'info', text: output || 'Facebook browser opened. Complete login there, then check connection.' })
      await checkConnection()
    } catch (error) {
      setStatus('error')
      setNotice({ tone: 'error', text: error.message || 'Could not start Facebook login.' })
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    checkConnection()
  }, [])

  return (
    <section className="panel full-panel">
      <div className="panel-heading">
        <div>
          <h2>Facebook Account</h2>
          <p>Connect your own Facebook account using the dedicated browser window.</p>
        </div>
        <span className="limit-label">
          {status === 'connected' ? 'CONNECTED' : status === 'checking' ? 'CHECKING' : status === 'error' ? 'ERROR' : 'NOT CONNECTED'}
        </span>
      </div>

      <p className="product-empty">
        {status === 'connected'
          ? 'Facebook login appears active in the dedicated browser.'
          : 'Your Facebook login is not currently confirmed.'}
      </p>

      <Notice notice={notice} />

      <div className="mp-form-actions">
        <button type="button" className="product-submit" disabled={busy} onClick={connectFacebook}>
          {busy ? 'Please wait...' : 'Connect Facebook'}
        </button>
        <button type="button" className="product-delete" disabled={busy} onClick={checkConnection}>
          Check connection
        </button>
      </div>
    </section>
  )
}


