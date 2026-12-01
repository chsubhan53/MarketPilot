import { useMemo, useRef, useState } from 'react'
import { CONDITIONS, MAX_IMAGES, MAX_IMAGE_BYTES, currency } from './constants.js'
import { downloadFile, parseCSV, toCSV } from './csv.js'
import { Notice } from './components.jsx'

const EMPTY_FORM = { productId: '', name: '', price: '', condition: 'New', location: '', notes: '' }

const PRODUCT_COLUMNS = [
  { key: 'productId', label: 'productId' },
  { key: 'name', label: 'name' },
  { key: 'price', label: 'price' },
  { key: 'condition', label: 'condition' },
  { key: 'location', label: 'location' },
  { key: 'notes', label: 'notes' },
]

function readImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve({ name: file.name, type: file.type, data: reader.result })
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

export default function ProductsPage({ products, onSave, onDelete, onImport, onCreateListing, log }) {
  const [search, setSearch] = useState('')
  const [conditionFilter, setConditionFilter] = useState('All')
  const [form, setForm] = useState(EMPTY_FORM)
  const [editingId, setEditingId] = useState(null)
  const [images, setImages] = useState([])
  const [dragging, setDragging] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState(null)
  const fileInput = useRef(null)
  const csvInput = useRef(null)
  const formRef = useRef(null)

  const filteredProducts = useMemo(() => {
    const term = search.trim().toLowerCase()
    return products.filter((product) => {
      if (conditionFilter !== 'All' && product.condition !== conditionFilter) return false
      if (!term) return true
      return [product.productId, product.name, product.location].some((value) =>
        String(value || '').toLowerCase().includes(term)
      )
    })
  }, [products, search, conditionFilter])

  function updateField(event) {
    const { name, value } = event.target
    setForm((previous) => ({ ...previous, [name]: value }))
  }

  async function addFiles(fileList) {
    const files = Array.from(fileList || [])
    if (fileInput.current) fileInput.current.value = ''
    if (files.length === 0) return

    const onlyImages = files.filter((file) => file.type.startsWith('image/'))
    const withinSize = onlyImages.filter((file) => file.size <= MAX_IMAGE_BYTES)
    const room = Math.max(MAX_IMAGES - images.length, 0)
    const accepted = withinSize.slice(0, room)

    const problems = []
    if (files.length > onlyImages.length) {
      problems.push(`${files.length - onlyImages.length} file(s) skipped: only images are allowed`)
    }
    if (onlyImages.length > withinSize.length) {
      problems.push(`${onlyImages.length - withinSize.length} image(s) skipped: larger than 5 MB`)
    }
    if (withinSize.length > accepted.length) {
      problems.push(`maximum of ${MAX_IMAGES} images per product`)
    }

    try {
      const loaded = await Promise.all(accepted.map(readImageFile))
      setImages((previous) => [...previous, ...loaded])
      setNotice(problems.length ? { tone: 'error', text: `${problems.join('; ')}.` } : null)
    } catch {
      setNotice({ tone: 'error', text: 'An image could not be read. Please try a different file.' })
    }
  }

  function resetForm() {
    setForm(EMPTY_FORM)
    setImages([])
    setEditingId(null)
  }

  function startEdit(product) {
    setForm({
      productId: product.productId,
      name: product.name,
      price: String(product.price),
      condition: product.condition,
      location: product.location || '',
      notes: product.notes || '',
    })
    setImages(product.images || [])
    setEditingId(product.productId)
    setNotice(null)
    formRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  }

  async function submit(event) {
    event.preventDefault()
    if (saving) return

    const productId = form.productId.trim()
    const name = form.name.trim()
    const location = form.location.trim()
    const price = Number(form.price)

    if (!productId || !name || !location) {
      setNotice({ tone: 'error', text: 'Product ID, name and location are required.' })
      return
    }
    if (form.price.trim() === '' || !Number.isFinite(price) || price < 0) {
      setNotice({ tone: 'error', text: 'Enter a valid price of 0 or more.' })
      return
    }

    const existing = editingId ? products.find((p) => p.productId === editingId) : null
    const now = new Date().toISOString()
    const product = {
      productId,
      name,
      price,
      condition: form.condition,
      location,
      notes: form.notes.trim(),
      images,
      createdAt: existing?.createdAt || now,
      ...(existing ? { updatedAt: now } : {}),
    }

    setSaving(true)
    setNotice(null)
    const result = await onSave(product, Boolean(editingId))
    setSaving(false)

    if (result.ok) {
      setNotice({
        tone: 'success',
        text: editingId ? `“${name}” was updated.` : `“${name}” was added to your products.`,
      })
      resetForm()
    } else {
      setNotice({
        tone: 'error',
        text:
          result.error === 'duplicate'
            ? `A product with ID ${productId} already exists. Use a different ID.`
            : 'The product could not be saved. Please try again.',
      })
    }
  }

  async function remove(product) {
    const confirmed = window.confirm(`Delete “${product.name}”? This action cannot be undone.`)
    if (!confirmed) return
    const ok = await onDelete(product)
    if (ok) {
      if (editingId === product.productId) resetForm()
      setNotice({ tone: 'success', text: `“${product.name}” was deleted.` })
    } else {
      setNotice({ tone: 'error', text: 'The product could not be deleted. Please try again.' })
    }
  }

  function exportCSV() {
    if (products.length === 0) {
      setNotice({ tone: 'error', text: 'There are no products to export.' })
      return
    }
    downloadFile('marketpilot-products.csv', toCSV(products, PRODUCT_COLUMNS))
    log('Products exported', `${products.length} product(s) exported to CSV`)
    setNotice({ tone: 'success', text: `${products.length} product(s) exported. Images are not included in CSV files.` })
  }

  async function importCSV(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    try {
      const rows = parseCSV(await file.text())
      if (rows.length === 0 || !('productid' in rows[0]) || !('name' in rows[0])) {
        setNotice({
          tone: 'error',
          text: 'This CSV has no data or is missing the “productId” and “name” columns.',
        })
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
        text: `Imported ${result.added} product(s).${skippedText}`,
      })
    } catch {
      setNotice({ tone: 'error', text: 'The CSV file could not be read.' })
    }
  }

  const openFilePicker = () => fileInput.current?.click()

  return (
    <section className="products-page">
      <form className="panel product-form" onSubmit={submit} ref={formRef}>
        <div className="panel-heading">
          <div>
            <h2>{editingId ? `Edit product ${editingId}` : 'Add a product'}</h2>
            <p>Enter the product details and upload its photos.</p>
          </div>
          <span className="limit-label">{products.length} SAVED</span>
        </div>

        <div className="product-fields">
          <label>
            <span>Product ID <i aria-hidden="true">*</i></span>
            <input
              name="productId"
              value={form.productId}
              onChange={updateField}
              placeholder="MP-001"
              autoComplete="off"
              disabled={Boolean(editingId)}
              required
            />
          </label>

          <label>
            <span>Product name <i aria-hidden="true">*</i></span>
            <input name="name" value={form.name} onChange={updateField} placeholder="e.g. Oak bookshelf" required />
          </label>

          <label>
            <span>Price (£) <i aria-hidden="true">*</i></span>
            <input
              name="price"
              type="number"
              min="0"
              step="0.01"
              value={form.price}
              onChange={updateField}
              placeholder="25.00"
              required
            />
          </label>

          <label>
            <span>Condition <i aria-hidden="true">*</i></span>
            <select name="condition" value={form.condition} onChange={updateField}>
              {CONDITIONS.map((option) => (
                <option key={option}>{option}</option>
              ))}
            </select>
          </label>

          <label className="product-field-wide">
            <span>Location <i aria-hidden="true">*</i></span>
            <input name="location" value={form.location} onChange={updateField} placeholder="London, UK" required />
          </label>

          <label className="product-field-wide">
            Notes
            <textarea
              name="notes"
              value={form.notes}
              onChange={updateField}
              placeholder="Size, brand, defects or anything a buyer should know"
              rows="3"
            />
          </label>
        </div>

        <div className="upload-heading">
          <strong>Product images</strong>
          <span>{images.length} / {MAX_IMAGES} selected</span>
        </div>

        <div
          className={dragging ? 'product-dropzone dragging' : 'product-dropzone'}
          role="button"
          tabIndex={0}
          aria-label="Upload product images"
          onClick={openFilePicker}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              openFilePicker()
            }
          }}
          onDragEnter={(event) => {
            event.preventDefault()
            setDragging(true)
          }}
          onDragOver={(event) => event.preventDefault()}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false)
          }}
          onDrop={(event) => {
            event.preventDefault()
            setDragging(false)
            addFiles(event.dataTransfer.files)
          }}
        >
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            multiple
            hidden
            data-testid="image-input"
            onChange={(event) => addFiles(event.target.files)}
            onClick={(event) => event.stopPropagation()}
          />
          <span className="upload-symbol" aria-hidden="true">↑</span>
          <strong>Drag and drop images here</strong>
          <span>or click to choose files from your computer</span>
          <span className="browse-files">Browse files</span>
          <small>Up to {MAX_IMAGES} images, 5 MB each</small>
        </div>

        {images.length > 0 && (
          <ul className="product-image-previews">
            {images.map((image, index) => (
              <li className="product-image-preview" key={`${image.name}-${index}`}>
                <img src={image.data} alt={image.name} />
                <button
                  type="button"
                  aria-label={`Remove ${image.name}`}
                  onClick={() => setImages((previous) => previous.filter((_, i) => i !== index))}
                >
                  ×
                </button>
                <small>{image.name}</small>
              </li>
            ))}
          </ul>
        )}

        <Notice notice={notice} />

        <div className="mp-form-actions">
          <button className="product-submit" type="submit" disabled={saving}>
            {saving ? 'Saving…' : editingId ? 'Save changes' : 'Add product'}
          </button>
          {editingId && (
            <button type="button" className="mp-btn" onClick={() => { resetForm(); setNotice(null) }}>
              Cancel edit
            </button>
          )}
        </div>
      </form>

      <div className="panel product-list-panel">
        <div className="panel-heading">
          <div>
            <h2>All products</h2>
            <p>{products.length} saved on this computer</p>
          </div>
          <div className="mp-toolbar-buttons">
            <button type="button" className="mp-btn" onClick={() => csvInput.current?.click()}>
              Import CSV
            </button>
            <button type="button" className="mp-btn" onClick={exportCSV}>
              Export CSV
            </button>
            <input ref={csvInput} type="file" accept=".csv,text/csv" hidden data-testid="products-csv-input" onChange={importCSV} />
          </div>
        </div>

        <div className="mp-toolbar">
          <input
            className="search-input"
            type="search"
            placeholder="Search by name, ID or location…"
            aria-label="Search products"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <select
            className="mp-select"
            aria-label="Filter by condition"
            value={conditionFilter}
            onChange={(event) => setConditionFilter(event.target.value)}
          >
            <option>All</option>
            {CONDITIONS.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        </div>

        <div className="product-list">
          {filteredProducts.map((product) => (
            <article className="product-row" key={product.productId}>
              <div className="product-row-image">
                {product.images?.[0]?.data ? (
                  <img src={product.images[0].data} alt={product.name} />
                ) : (
                  <span aria-hidden="true">▧</span>
                )}
              </div>

              <div className="product-row-info">
                <strong>{product.name}</strong>
                <small>
                  {product.productId} · {product.condition} · {product.location}
                </small>
                <small>
                  {product.images?.length || 0} image(s)
                  {product.createdAt && ` · Added ${new Date(product.createdAt).toLocaleDateString('en-GB')}`}
                </small>
              </div>

              <b className="product-price">{currency.format(Number(product.price) || 0)}</b>

              <div className="mp-row-actions">
                <button className="mp-btn" type="button" aria-label={`Create listing for ${product.name}`} onClick={() => onCreateListing(product)}>
                  Create listing
                </button>
                <button className="mp-btn" type="button" aria-label={`Edit ${product.name}`} onClick={() => startEdit(product)}>
                  Edit
                </button>
                <button className="product-delete" type="button" aria-label={`Delete ${product.name}`} onClick={() => remove(product)}>
                  Delete
                </button>
              </div>
            </article>
          ))}

          {filteredProducts.length === 0 && (
            <p className="product-empty">
              {products.length
                ? 'No products match your search or filter.'
                : 'No products yet. Add your first product using the form above.'}
            </p>
          )}
        </div>
      </div>
    </section>
  )
}
