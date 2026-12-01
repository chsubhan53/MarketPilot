export const DB_NAME = 'marketpilot-products' // same name as V0 so saved products are kept
const DB_VERSION = 2

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)

    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains('products')) {
        db.createObjectStore('products', { keyPath: 'productId' })
      }
      if (!db.objectStoreNames.contains('listings')) {
        db.createObjectStore('listings', { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains('logs')) {
        db.createObjectStore('logs', { keyPath: 'id', autoIncrement: true })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/** Runs one transaction, always closes the database, resolves with the request result. */
export async function withStore(storeName, mode, action) {
  const db = await openDB()

  return new Promise((resolve, reject) => {
    let request
    try {
      const tx = db.transaction(storeName, mode)
      request = action(tx.objectStore(storeName))
      tx.oncomplete = () => {
        db.close()
        resolve(request?.result)
      }
      tx.onerror = (event) => {
        db.close()
        reject(event.target.error || tx.error)
      }
      tx.onabort = () => {
        db.close()
        reject(tx.error)
      }
    } catch (error) {
      db.close()
      reject(error)
    }
  })
}

export const getAll = (store) => withStore(store, 'readonly', (s) => s.getAll())
export const addRecord = (store, value) => withStore(store, 'readwrite', (s) => s.add(value))
export const putRecord = (store, value) => withStore(store, 'readwrite', (s) => s.put(value))
export const deleteRecord = (store, key) => withStore(store, 'readwrite', (s) => s.delete(key))
export const clearStore = (store) => withStore(store, 'readwrite', (s) => s.clear())
export const bulkAdd = (store, values) =>
  withStore(store, 'readwrite', (s) => {
    values.forEach((value) => s.add(value))
  })
