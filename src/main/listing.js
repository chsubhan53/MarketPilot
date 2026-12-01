'use strict';
/**
 * Local, rule-based listing draft generator.
 * No cloud AI and no network access: it assembles a title and description from the
 * product fields the user entered. Output is always a DRAFT that needs human review.
 */
const CATEGORIES = [
  'Antiques & Collectibles', 'Arts & Crafts', 'Auto Parts & Accessories', 'Baby & Kids', 'Books, Movies & Music',
  'Cell Phones & Accessories', 'Clothing, Shoes & Accessories', 'Electronics & Computers', 'Furniture',
  'Garden & Outdoor', 'Health & Beauty', 'Home & Kitchen', 'Home Improvement', 'Jewelry & Watches',
  'Musical Instruments', 'Office Supplies', 'Pet Supplies', 'Sports & Outdoors', 'Tools', 'Toys & Games', 'Other'
];
const CONDITIONS = ['New', 'Used - Like New', 'Used - Good', 'Used - Fair'];

const FB_TITLE_MAX = 100;

function money(price, currency) {
  const n = Number(price);
  if (!Number.isFinite(n)) return '';
  const fixed = Number.isInteger(n) ? String(n) : n.toFixed(2);
  return `${currency || ''} ${fixed}`.trim();
}

function generateListing(product, settings = {}) {
  if (!product || !product.name) throw new Error('A product with a name is required.');
  const brand = product.brand && !product.name.toLowerCase().includes(product.brand.toLowerCase()) ? `${product.brand} ` : '';
  let title = `${brand}${product.name}`.trim();
  if (product.condition && title.length + product.condition.length + 3 <= FB_TITLE_MAX) title += ` - ${product.condition}`;
  if (title.length > FB_TITLE_MAX) title = title.slice(0, FB_TITLE_MAX - 1).trimEnd() + '…';

  const lines = [`${brand}${product.name}`];
  if (product.condition) lines.push(`Condition: ${product.condition}`);
  if (product.category) lines.push(`Category: ${product.category}`);
  if (product.quantity > 1) lines.push(`Quantity available: ${product.quantity}`);
  const details = String(product.description || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  if (details.length) { lines.push('', 'Details:'); for (const d of details) lines.push(`• ${d.replace(/^[-•*]\s*/, '')}`); }
  lines.push('', `Price: ${money(product.price, settings.currency)}`);
  const loc = product.location || settings.defaultLocation;
  if (loc) lines.push(`Location: ${loc}`);
  if (settings.pickupNote) lines.push('', settings.pickupNote);

  return {
    productId: product.id || null,
    title,
    description: lines.join('\n'),
    price: Number(product.price) || 0,
    category: product.category || '',
    condition: product.condition || '',
    location: loc || '',
    images: Array.isArray(product.images) ? product.images.slice() : []
  };
}

module.exports = { generateListing, CATEGORIES, CONDITIONS, FB_TITLE_MAX };
