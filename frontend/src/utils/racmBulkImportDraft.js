const DATABASE_NAME = 'ifc-racm-bulk-import'
const STORE_NAME = 'drafts'
const DRAFT_KEY = 'current'

function openDraftDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function runDraftTransaction(mode, action) {
  const database = await openDraftDatabase()
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, mode)
      const request = action(transaction.objectStore(STORE_NAME))
      let result
      request.onsuccess = () => { result = request.result }
      transaction.oncomplete = () => resolve(result)
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    database.close()
  }
}

export function saveRacmBulkImportDraft(payload) {
  return runDraftTransaction('readwrite', (store) => store.put(payload, DRAFT_KEY))
}

export function loadRacmBulkImportDraft() {
  return runDraftTransaction('readonly', (store) => store.get(DRAFT_KEY))
}

export function clearRacmBulkImportDraft() {
  return runDraftTransaction('readwrite', (store) => store.delete(DRAFT_KEY))
}
