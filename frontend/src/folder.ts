export const destination = 'iCloud+Hub/storeroom/streamcraft'
export const macPath = '~/Library/Mobile Documents/com~apple~CloudDocs/' + destination
type Folder = FileSystemDirectoryHandle & {
  queryPermission(options: { mode: 'readwrite' }): Promise<PermissionState>
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>
}
const picker = (window as Window & {
  showDirectoryPicker?: (options: {mode: 'readwrite'; id: string}) => Promise<Folder>
}).showDirectoryPicker
const access = { mode: 'readwrite' } as const
export const canChooseFolder = Boolean(picker)

// A folder handle is a device permission. Never send it to the server.
function folderStore(value?: Folder | null): Promise<Folder | undefined> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('streamcraft-output', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('folders')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('folders', value === undefined ? 'readonly' : 'readwrite')
      const store = tx.objectStore('folders')
      const result = value === undefined ? store.get('output') : value ? store.put(value,'output') : store.delete('output')
      tx.oncomplete = () => { db.close(); resolve(value === undefined ? result.result : value ?? undefined) }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  })
}

export async function linkFolder() {
  if (!picker) throw new Error('This browser supports PNG downloads only.')
  const handle = await picker.call(window, { id: 'streamcraft', mode: 'readwrite' })
  if (handle.name.toLowerCase() !== 'streamcraft') throw new Error('Choose the streamcraft folder inside iCloud+Hub/storeroom.')
  return folderStore(handle)
}
export const unlinkFolder = () => folderStore(null)
export const getFolder = () => folderStore().catch(() => undefined)

export async function savePng(name: string, blob: Blob) {
  const folder = await getFolder()
  if (!folder) return false
  const permission = await folder.queryPermission(access)
  if (permission !== 'granted') return false
  const file = await folder.getFileHandle(name, { create: true })
  const stream = await file.createWritable()
  try { await stream.write(blob); await stream.close() }
  catch (error) { await stream.abort().catch(() => {}); throw error }
  return (await file.getFile()).size === blob.size
}

export async function hasPng(name: string) {
  const folder = await getFolder()
  if (!folder || await folder.queryPermission(access) !== 'granted') return false
  return (await (await folder.getFileHandle(name)).getFile()).size > 0
}
