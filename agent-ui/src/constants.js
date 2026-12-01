export const LISTING_LIMIT = 20
export const APP_VERSION = 'V1.0'
export const MAX_LOGS = 500
export const MAX_IMAGES = 10
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024

export const STATUS = {
  DRAFT: 'Draft Ready',
  REVIEW: 'Needs Review',
  APPROVED: 'Approved',
}
export const STATUS_LIST = Object.values(STATUS)
export const CONDITIONS = ['New', 'Like New', 'Good', 'Fair', 'Used']

export const currency = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' })
export const slugify = (text) => text.toLowerCase().replace(/\s+/g, '-')

export const formatDateTime = (iso) =>
  iso ? new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : ''

/** Builds a listing title and description from a product (local template, no external AI). */
export function generateDraft(product) {
  const lines = [
    `${product.name} for sale.`,
    `Condition: ${product.condition}.`,
    product.location ? `Location: ${product.location}.` : '',
    product.notes || '',
    'Message me for more details or to arrange collection.',
  ].filter(Boolean)
  return {
    title: `${product.name} - ${product.condition}`.slice(0, 100),
    description: lines.join('\n\n'),
  }
}

export function nextListingId(listings) {
  const max = listings.reduce((highest, item) => {
    const n = parseInt(String(item.id).replace(/\D/g, ''), 10)
    return Number.isFinite(n) ? Math.max(highest, n) : highest
  }, 0)
  return `LST-${String(max + 1).padStart(3, '0')}`
}
