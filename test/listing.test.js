'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { generateListing, FB_TITLE_MAX } = require('../src/main/listing');

test('generates title and description from product fields', () => {
  const l = generateListing({ id: 'pr_1', name: 'Mountain Bike', brand: 'Trek', condition: 'Used - Good', price: 150, category: 'Sports & Outdoors', description: 'Aluminium frame\n- 21 speed', images: ['a.jpg'] },
    { currency: 'USD', defaultLocation: 'Abbottabad', pickupNote: 'Pickup only.' });
  assert.equal(l.title, 'Trek Mountain Bike - Used - Good');
  assert.match(l.description, /• Aluminium frame/); assert.match(l.description, /• 21 speed/);
  assert.match(l.description, /Price: USD 150/); assert.match(l.description, /Location: Abbottabad/); assert.match(l.description, /Pickup only\./);
  assert.deepEqual(l.images, ['a.jpg']); assert.equal(l.productId, 'pr_1');
});
test('title never exceeds the Facebook limit; brand not duplicated', () => {
  const l = generateListing({ name: 'x'.repeat(300), price: 1 }, {});
  assert.ok(l.title.length <= FB_TITLE_MAX);
  assert.equal(generateListing({ name: 'Trek 920', brand: 'Trek', price: 1 }, {}).title, 'Trek 920');
  assert.throws(() => generateListing({}, {}), /name/);
});
