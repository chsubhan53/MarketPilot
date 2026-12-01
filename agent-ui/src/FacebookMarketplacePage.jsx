import { toolFetch } from './v3Api';
import React, { useState } from 'react'

const CATEGORIES = {
  'Home & Garden': ['Tools', 'Furniture', 'Household', 'Garden', 'Appliances'],
  'Entertainment': ['Video Games', 'Books, Movies & Music'],
  'Clothing & Accessories': ['Bags & Luggage', "Women's Clothing & Shoes", "Men's Clothing & Shoes", 'Jewelry & Accessories'],
  'Family': ['Health & Beauty', 'Pet Supplies', 'Baby & Kids', 'Toys & Games'],
  'Electronics': ['Electronics & Computers', 'Mobile Phones'],
  'Hobbies': ['Bicycles', 'Arts & Crafts', 'Sports & Outdoors', 'Auto Parts', 'Musical Instruments', 'Antiques & Collectibles'],
  'Classifieds': ['Garage Sale', 'Miscellaneous'],
}
const CONDITIONS = ['New', 'Used - Like New', 'Used - Good', 'Used - Fair']
const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']

function readImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve({ name: file.name, type: file.type, data: reader.result })
    reader.onerror = () => reject(reader.error || new Error('Could not read image'))
    reader.readAsDataURL(file)
  })
}

const fieldStyle = {
  width: '100%', boxSizing: 'border-box', padding: '12px 14px',
  borderRadius: 9, border: '1px solid var(--border, #30364b)',
  background: 'var(--surface-2, #131827)', color: 'var(--text, #eef0fb)',
  fontSize: 14, outline: 'none',
}
const labelStyle = { display: 'block', marginBottom: 7, fontSize: 13, fontWeight: 600, color: 'var(--text, #eef0fb)' }
const fieldBox = { display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 }

export default function FacebookMarketplacePage() {
  const [title, setTitle] = useState('')
  const [price, setPrice] = useState('')
  const [parent, setParent] = useState('Home & Garden')
  const [category, setCategory] = useState('Tools')
  const [condition, setCondition] = useState('New')
  const [description, setDescription] = useState('')
  const [files, setFiles] = useState([])
  const [quantity, setQuantity] = useState(1)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState(false)

  function changeParent(value) {
    setParent(value)
    setCategory(CATEGORIES[value][0])
  }

  function chooseFiles(event) {
    const selected = Array.from(event.target.files || [])
    if (selected.length > 10) {
      setError(true)
      setMessage('Maximum 10 photos allowed.')
      event.target.value = ''
      return
    }
    const invalid = selected.find(file => !ACCEPTED.includes(file.type) || file.size > 5 * 1024 * 1024)
    if (invalid) {
      setError(true)
      setMessage('Har photo JPEG, PNG, WEBP ya GIF ho aur 5MB se chhoti ho.')
      event.target.value = ''
      return
    }
    setFiles(selected)
    setMessage('')
    setError(false)
  }

  async function submitDraft(event) {
    event.preventDefault()
    if (busy) return
    if (!title.trim() || !price || !description.trim() || !files.length) {
      setError(true)
      setMessage('Title, price, description aur kam az kam 1 photo zaroori hai.')
      return
    }
    setBusy(true)
    setError(false)
    setMessage('Facebook Marketplace draft submit ho raha hai...')
    try {
      const photos = await Promise.all(files.map(readImageFile))
      const response = await toolFetch({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: quantity === 1 ? 'marketplace_save_draft' : 'marketplace_save_drafts_batch',
          arguments: quantity === 1
            ? { title: title.trim(), price, description: description.trim(), category, condition, photos }
            : { title: title.trim(), price, description: description.trim(), category, condition, photos, quantity },
        }),
      })
      const payload = await response.json()
      const result = payload.result || payload
      const text = (result.content || []).filter(item => item.type === 'text').map(item => item.text).join('\n')
      if (!response.ok || payload.error || result.isError) {
        throw new Error(text || payload.error?.message || 'Draft request failed.')
      }
      setMessage((text || 'Save Draft action completed.').trim() + '\nFacebook ke Drafts section mein khud verify karein.')
      setError(false)
    } catch (err) {
      setError(true)
      setMessage(err.message || 'Request failed. Backend connection check karein.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ maxWidth: 900, display: 'grid', gap: 20 }}>
      <section style={{ padding: 22, border: '1px solid var(--border, #232940)', borderRadius: 14, background: 'var(--surface-1, #0e121d)' }}>
        <h2 style={{ margin: '0 0 7px', fontSize: 20 }}>Create Facebook Marketplace Draft</h2>
        <p style={{ margin: 0, color: 'var(--text-muted, #a3abc4)', fontSize: 13, lineHeight: 1.6 }}>
          Listing details enter karein. Submit karne par Facebook ka Save Draft action use hoga; Publish nahi hoga.
        </p>
      </section>

      <form onSubmit={submitDraft} style={{ padding: 22, border: '1px solid var(--border, #232940)', borderRadius: 14, background: 'var(--surface-1, #0e121d)', display: 'grid', gap: 18 }}>
        <div style={fieldBox}>
          <label style={labelStyle}>Listing Title *</label>
          <input style={fieldStyle} value={title} onChange={e => setTitle(e.target.value)} maxLength={100} placeholder="Product ka naam" />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 16 }}>
          <div style={fieldBox}>
            <label style={labelStyle}>Price *</label>
            <input style={fieldStyle} type="number" min="0" step="0.01" value={price} onChange={e => setPrice(e.target.value)} placeholder="Price" />
          </div>
          <div style={fieldBox}>
            <label style={labelStyle}>Condition *</label>
            <select style={fieldStyle} value={condition} onChange={e => setCondition(e.target.value)}>
              {CONDITIONS.map(item => <option key={item} value={item}>{item}</option>)}
            </select>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 16 }}>
          <div style={fieldBox}>
            <label style={labelStyle}>Main Category *</label>
            <select style={fieldStyle} value={parent} onChange={e => changeParent(e.target.value)}>
              {Object.keys(CATEGORIES).map(item => <option key={item} value={item}>{item}</option>)}
            </select>
          </div>
          <div style={fieldBox}>
            <label style={labelStyle}>Subcategory *</label>
            <select style={fieldStyle} value={category} onChange={e => setCategory(e.target.value)}>
              {CATEGORIES[parent].map(item => <option key={item} value={item}>{item}</option>)}
            </select>
          </div>
        </div>

        <div style={fieldBox}>
          <label style={labelStyle}>Description *</label>
          <textarea style={{ ...fieldStyle, minHeight: 130, resize: 'vertical' }} value={description} onChange={e => setDescription(e.target.value)} maxLength={5000} placeholder="Product ki details likhein..." />
        </div>

        <div style={fieldBox}>

          <label style={labelStyle}>Number of Drafts (1–100)</label>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>

            <input style={fieldStyle} type="number" min="1" max="100" value={quantity} onChange={e => setQuantity(Math.max(1, Math.min(100, Number(e.target.value) || 1)))} />

            <select style={fieldStyle} value={[5, 10, 15, 20, 25, 30, 50, 100].includes(quantity) ? String(quantity) : 'custom'} onChange={e => { if (e.target.value !== 'custom') setQuantity(Number(e.target.value)) }}>

              <option value="custom">Custom quantity</option>

              {[5, 10, 15, 20, 25, 30, 50, 100].map(n => <option key={n} value={n}>{n} drafts</option>)}

            </select>

          </div>

          <p style={{ margin: '5px 0 0', color: 'var(--text-muted, #a3abc4)', fontSize: 12 }}>

            Quantity 1 par single tab; 2 ya zyada par maximum 4 worker tabs use honge.

          </p>

        </div>

        <div style={fieldBox}>
          <label style={labelStyle}>Product Photos * (Maximum 10, 5MB each)</label>
          <input style={fieldStyle} type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple onChange={chooseFiles} />
          {files.length > 0 && (
            <p style={{ margin: '5px 0 0', color: 'var(--text-muted, #a3abc4)', fontSize: 13 }}>
              {files.length} photo(s) selected: {files.map(file => file.name).join(', ')}
            </p>
          )}
        </div>

        <div style={{ padding: 13, borderRadius: 9, background: 'var(--surface-2, #131827)', color: 'var(--text-muted, #a3abc4)', fontSize: 12, lineHeight: 1.6 }}>
          Note: Location field abhi include nahi hai; Facebook location automation abhi connect nahi hui. Pehle Save Draft flow verify karenge.
        </div>

        {message && (
          <div role="status" style={{ whiteSpace: 'pre-wrap', padding: 12, borderRadius: 9, background: error ? 'rgba(220,60,60,.12)' : 'rgba(50,160,100,.12)', color: error ? '#ff9999' : 'var(--text, #eef0fb)', fontSize: 13 }}>
            {message}
          </div>
        )}

        <button type="submit" disabled={busy} style={{ padding: '13px 18px', border: 0, borderRadius: 9, background: busy ? '#555' : 'var(--brand, #8b6bff)', color: '#fff', fontWeight: 700, cursor: busy ? 'wait' : 'pointer', opacity: busy ? .7 : 1 }}>
          {busy ? 'Saving Draft...' : 'Create Listing - Save Draft'}
        </button>
      </form>
    </div>
  )
}


