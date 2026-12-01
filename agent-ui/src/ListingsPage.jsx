import { useEffect, useMemo, useRef, useState } from 'react'
import { LISTING_LIMIT, STATUS, STATUS_LIST, generateDraft, nextListingId } from './constants.js'
import { downloadFile, parseCSV, toCSV } from './csv.js'
import { ListingTable, Notice } from './components.jsx'

const EMPTY_FORM = { productId: '', title: '', description: '', price: '', status: STATUS.DRAFT }

const LISTING_COLUMNS = [
  { key: 'id', label: 'id' },
  { key: 'productId', label: 'productId' },
  { key: 'title', label: 'title' },
  { key: 'description', label: 'description' },
  { key: 'price', label: 'price' },
  { key: 'status', label: 'status' },
  { key: 'createdAt', label: 'createdAt' },
]

export default function ListingsPage({
  listings,
  products,
  seedProductId,
  onSeedUsed,
  onSave,
  onDelete,
  onStatus,
  onImport,
  log,
}) {
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('All')
  const [form, setForm] = useState(EMPTY_FORM)
  const [editingId, setEditingId] = useState(null)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState(null)
  const csvInput = useRef(null)
  const formRef = useRef(null)

  const atLimit = listings.length >= LISTING_LIMIT

  useEffect(() => {
    if (!seedProductId) return
    const product = products.find((p) => p.productId === seedProductId)
    if (product) {
      const draft = generateDraft(product)
      setEditingId(null)
      setForm({
        productId: product.productId,
        title: draft.title,
        description: draft.description,
        price: String(product.price),
        status: STATUS.DRAFT,
      })
      setNotice(null)
      formRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
    }
    onSeedUsed()
  }, [seedProductId, products, onSeedUsed])

  const filteredListings = useMemo(() => {
    const term = search.trim().toLowerCase()
    return listings.filter((item) => {
      if (statusFilter !== 'All' && item.status !== statusFilter) return false
      if (!term) return true
      return [item.id, item.title, item.productId].some((value) =>
        String(value || '').toLowerCase().includes(term)
      )
    })
  }, [listings, search, statusFilter])

  function applyDraft(productId) {
    const product = products.find((p) => p.productId === productId)
    if (!product) return
    const draft = generateDraft(product)
    setForm((previous) => ({
      ...previous,
      productId,
      title: draft.title,
      description: draft.description,
      price: String(product.price),
    }))
  }

  function updateField(event) {
    const { name, value } = event.target
    if (name === 'productId' && !editingId && !form.title && !form.description && value) {
      applyDraft(value)
      return
    }
    setForm((previous) => ({ ...previous, [name]: value }))
  }

  function startEdit(item) {
    setEditingId(item.id)
    setForm({
      productId: item.productId || '',
      title: item.title,
      description: item.description || '',
      price: String(item.price),
      status: item.status,
    })
    setNotice(null)
    formRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  }

  function resetForm() {
    setForm(EMPTY_FORM)
    setEditingId(null)
  }

  async function submit(event) {
    event.preventDefault()
    if (saving) return

    const title = form.title.trim()
    const price = Number(form.price)
    if (!title) {
      setNotice({ tone: 'error', text: 'A listing title is required.' })
      return
    }
    if (form.price.trim() === '' || !Number.isFinite(price) || price < 0) {
      setNotice({ tone: 'error', text: 'Enter a valid price of 0 or more.' })
      return
    }
    if (!editingId && atLimit) {
      setNotice({ tone: 'error', text: `Listing limit reached: you can have at most ${LISTING_LIMIT} listings. Delete one to add another.` })
      return
    }

    const now = new Date().toISOString()
    const existing = editingId ? listings.find((l) => l.id === editingId) : null
    const listing = existing
      ? { ...existing, productId: form.productId, title, description: form.description.trim(), price, status: form.status, updatedAt: now }
      : {
          id: nextListingId(listings),
          productId: form.productId,
          title,
          description: form.description.trim(),
          price,
          status: form.status,
          createdAt: now,
        }

    setSaving(true)
    setNotice(null)
    const result = await onSave(listing, !existing)
    setSaving(false)

    if (result.ok) {
      setNotice({ tone: 'success', text: existing ? `Listing ${listing.id} was updated.` : `Listing ${listing.id} was created.` })
      resetForm()
    } else {
      setNotice({
        tone: 'error',
        text:
          result.error === 'limit'
            ? `Listing limit reached: you can have at most ${LISTING_LIMIT} listings. Delete one to add another.`
            : result.error === 'duplicate'
              ? 'A listing with this ID already exists. Please try again.'
              : 'The listing could not be saved. Please try again.',
      })
    }
  }

  async function remove(item) {
    if (!window.confirm(`Delete listing “${item.title}”? This action cannot be undone.`)) return
    const ok = await onDelete(item)
    if (ok) {
      if (editingId === item.id) resetForm()
      setNotice({ tone: 'success', text: `Listing ${item.id} was deleted.` })
    } else {
      setNotice({ tone: 'error', text: 'The listing could not be deleted. Please try again.' })
    }
  }

  function exportCSV() {
    if (listings.length === 0) {
      setNotice({ tone: 'error', text: 'There are no listings to export.' })
      return
    }
    downloadFile('marketpilot-listings.csv', toCSV(listings, LISTING_COLUMNS))
    log('Listings exported', `${listings.length} listing(s) exported to CSV`)
    setNotice({ tone: 'success', text: `${listings.length} listing(s) exported.` })
  }

  async function importCSV(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const rows = parseCSV(await file.text())
      if (rows.length === 0 || !('id' in rows[0]) || !('title' in rows[0])) {
        setNotice({ tone: 'error', text: 'This CSV has no data or is missing the “id” and “title” columns.' })
        return
      }
      const result = await onImport(rows)
      if (result.error) {
        setNotice({ tone: 'error', text: 'The CSV could not be imported. Please try again.' })
        return
      }
      const skippedText = result.skipped.length
        ? ` Skipped ${result.skipped.length}: ${result.skipped.slice(0, 5).join('; ')}${result.skipped.length > 5 ? '…' : ''}.`
        : ''
      setNotice({
        tone: result.added ? 'success' : 'error',
        text: `Imported ${result.added} listing(s).${skippedText}`,
      })
    } catch {
      setNotice({ tone: 'error', text: 'The CSV file could not be read.' })
    }
  }

  return (
    <section className="products-page">
      <form className="panel product-form" onSubmit={submit} ref={formRef}>
        <div className="panel-heading">
          <div>
            <h2>{editingId ? `Edit listing ${editingId}` : 'Create a listing'}</h2>
            <p>Pick a product to fill in a draft, then adjust it.</p>
          </div>
          <span className="limit-label">{listings.length} / {LISTING_LIMIT} USED</span>
        </div>

        <div className="product-fields">
          <label className="product-field-wide">
            Product
            <select name="productId" value={form.productId} onChange={updateField}>
              <option value="">— No linked product —</option>
              {products.map((product) => (
                <option key={product.productId} value={product.productId}>
                  {product.productId} · {product.name}
                </option>
              ))}
            </select>
          </label>

          <label className="product-field-wide">
            <span>Title <i aria-hidden="true">*</i></span>
            <input name="title" value={form.title} onChange={updateField} maxLength={100} placeholder="Listing title" required />
          </label>

          <label>
            <span>Price (£) <i aria-hidden="true">*</i></span>
            <input name="price" type="number" min="0" step="0.01" value={form.price} onChange={updateField} placeholder="25.00" required />
          </label>

          <label>
            Status
            <select name="status" value={form.status} onChange={updateField}>
              {STATUS_LIST.map((option) => (
                <option key={option}>{option}</option>
              ))}
            </select>
          </label>

          <label className="product-field-wide">
            Description
            <textarea name="description" value={form.description} onChange={updateField} rows="5" placeholder="Describe the item for buyers" />
          </label>
        </div>

        {!editingId && atLimit && (
          <p className="product-message error" role="status">
            Listing limit reached ({LISTING_LIMIT} / {LISTING_LIMIT}). Delete a listing to create a new one.
          </p>
        )}
        <Notice notice={notice} />

        <div className="mp-form-actions">
          <button className="product-submit" type="submit" disabled={saving || (!editingId && atLimit)}>
            {saving ? 'Saving…' : editingId ? 'Save changes' : 'Create listing'}
          </button>
          <button type="button" className="mp-btn" disabled={!form.productId} onClick={() => applyDraft(form.productId)}>
            Auto-fill from product
          </button>
          {editingId && (
            <button type="button" className="mp-btn" onClick={() => { resetForm(); setNotice(null) }}>
              Cancel edit
            </button>
          )}
        </div>
      </form>

      <section className="panel full-panel">
        <div className="panel-heading">
          <div>
            <h2>All Listings</h2>
            <p>Manage your listing records</p>
          </div>
          <div className="mp-toolbar-buttons">
            <button type="button" className="mp-btn" onClick={() => csvInput.current?.click()}>
              Import CSV
            </button>
            <button type="button" className="mp-btn" onClick={exportCSV}>
              Export CSV
            </button>
            <input ref={csvInput} type="file" accept=".csv,text/csv" hidden data-testid="listings-csv-input" onChange={importCSV} />
          </div>
        </div>

        <div className="mp-toolbar">
          <input
            className="search-input"
            type="search"
            placeholder="Search by title, ID or product…"
            aria-label="Search listings"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <select className="mp-select" aria-label="Filter by status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
            <option>All</option>
            {STATUS_LIST.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        </div>

        <ListingTable
          listings={filteredListings}
          emptyText={listings.length ? 'No listings match your search or filter.' : 'No listings yet. Create your first listing above.'}
          actions={(item) => (
            <>
              <select
                className="mp-select mp-select-sm"
                aria-label={`Status for ${item.id}`}
                value={item.status}
                onChange={(event) => onStatus(item, event.target.value)}
              >
                {STATUS_LIST.map((option) => (
                  <option key={option}>{option}</option>
                ))}
              </select>
              <button type="button" className="mp-btn" aria-label={`Edit listing ${item.id}`} onClick={() => startEdit(item)}>
                Edit
              </button>
              <button type="button" className="product-delete" aria-label={`Delete listing ${item.id}`} onClick={() => remove(item)}>
                Delete
              </button>
            </>
          )}
        />
      </section>
    </section>
  )
}
