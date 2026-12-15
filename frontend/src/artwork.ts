import type { Design } from './composition'
import { useEffect, useRef, useState } from 'react'
import { naturalFrame, readImage, type Framing } from './coverCard'
import type { Project } from './types'

type Photo = { id: string; name: string; preview: string }
type Settings = { background?: string | null; design?: Design; pose: number; photoId?: string | null; frame: Framing; theme: number; layout?: 'cover' | 'cards' }
type Library = {
  revision: number; photos: Photo[]; cover: Photo | null; active?: number[] | null
  streams: Record<string, Settings>
}
type Workspace = { library: Library; episodes: string[]; authenticated: boolean }
type Legacy = { photos: File[]; cover: File | null; active?: number[]; version?: string }
const defaults: Settings = { pose: -1, frame: naturalFrame, theme: -1 }
export const maxPhotos = 24
export const accept = 'image/jpeg,image/png,image/webp'

// Only used to offer a one-time, explicit import from the previous version.
async function legacyFiles(key: string): Promise<Legacy | undefined> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('streamcraft-artwork', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('library')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('library')
      const read = tx.objectStore('library').get(key)
      tx.oncomplete = () => { db.close(); resolve(read.result) }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  })
}

function legacySettings(ids: string[], files: Legacy) {
  const streams: Record<string, Settings> = {}
  for (const id of ids) {
    try {
      const layout = localStorage.getItem('layout:' + id)
      const saved = JSON.parse(localStorage.getItem('art:' + id) || 'null')
      if (!saved && !layout) continue
      const { pose, theme, frame } = saved || defaults
      const pinned = saved?.version === files.version && pose < files.photos.length
      streams[id] = { pose: pinned ? pose : -1, theme, frame, layout: layout === 'cards' || layout === 'cover' ? layout : undefined }
    } catch { /* Ignore a corrupt legacy preference. */ }
  }
  return streams
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: 'no-store' })
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new Error(body.error || 'Could not sync artwork. Check your connection and try again.')
  }
  return response.json()
}

async function upload(url: string, file: File): Promise<Photo> {
  const image = await readImage(file)
  if (image.width * image.height > 25_000_000) throw new Error('Choose images up to 25 megapixels.')
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  let body: Blob = file
  if (file.type === 'image/webp') {
    canvas.width = image.width
    canvas.height = image.height
    ctx.drawImage(image, 0, 0)
    body = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('Could not convert WebP.')), 'image/png'))
  }
  if (body.size > 12 * 1024 * 1024) throw new Error('Choose images under 12 MB after PNG conversion.')
  // The picker only needs a small preview. Load the full file for the selected face.
  canvas.width = canvas.height = 112
  ctx.fillStyle = '#242a2b'
  ctx.fillRect(0, 0, 112, 112)
  const size = Math.min(image.width, image.height)
  ctx.drawImage(image, (image.width - size) / 2, (image.height - size) / 2, size, size, 0, 0, 112, 112)
  const preview = canvas.toDataURL('image/jpeg', .76)
  const id = await request<string>(url + '/files', {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body,
  })
  return { id, name: file.name, preview }
}

// Navigation between the editor and export must wait for the most recent write.
// Coalesce rapid slider changes while a previous revision is in flight.
const writes = new Map<string, Promise<void>>()

const accountKey = '00000000-0000-0000-0000-000000000000'
const poolUrl = '/api/artwork/' + accountKey

export function useArtwork(project: Project | null, enabled: boolean) {
  const key = project?.seriesParentId || project?.id || accountKey
  const streamId = project?.id || accountKey
  const [account, setAccount] = useState<Library>()
  const url = '/api/artwork/' + key
  const [workspace, setWorkspace] = useState<Workspace>()
  const [legacy, setLegacy] = useState<Legacy>()
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [progress, setProgress] = useState('')
  const [attempt, setAttempt] = useState(0)
  const pending = useRef<Library | null>(null)
  const revision = useRef(0)
  const savedPhotos = useRef(new Set<string>())
  const files = workspace?.library
  const stored = files?.streams[streamId] ?? defaults
  const poseId = stored.photoId ?? files?.photos[stored.pose]?.id
  const settings = account && stored.pose >= 0 ? {
    ...stored, pose: account.photos.findIndex(photo => photo.id === poseId),
  } : stored
  const useCover = settings.layout ? settings.layout === 'cover' : Boolean(project?.video || (project?.seriesEpisodeId && !project.selectedConceptId))

  useEffect(() => {
    if (!enabled) return
    let current = true
    async function load() {
      await writes.get(url)
      await writes.get(poolUrl)
      const [result, pool] = await Promise.all([
        request<Workspace>(url),
        key === accountKey ? undefined : request<Workspace>(poolUrl),
      ])
      if (!current) return
      revision.current = result.library.revision
      savedPhotos.current = new Set([...result.library.photos, result.library.cover].map(photo => photo?.id ?? ''))
      setAccount(pool?.library.revision ? pool.library : undefined)
      setWorkspace(result)
      setError('')
      if (key !== accountKey && !pool?.library.revision && !result.library.revision) {
        const local = await legacyFiles(key).catch(() => undefined)
        const old = local ?? { photos: [], cover: null }
        if (current && (old.photos.length || old.cover || Object.keys(legacySettings([key, ...result.episodes], old)).length)) setLegacy(old)
      }
    }
    void load().catch(e => { if (current) setError(e.message) })
    return () => { current = false }
  }, [enabled, key, url, attempt])

  useEffect(() => {
    if (!saving && !progress) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [saving, progress])

  function save(next: Library) {
    if (!workspace) return
    setWorkspace({ ...workspace, library: next })
    pending.current = next
    if (writes.has(url)) return
    setSaving(true)
    const run = async () => {
      while (pending.current) {
        const data = pending.current
        pending.current = null
        const serialize = (photo: Photo) => savedPhotos.current.has(photo.id) ? { ...photo, preview: '' } : photo
        revision.current = await request<number>(url, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...data, revision: revision.current, photos: data.photos.map(serialize), cover: data.cover && serialize(data.cover) }),
        })
        savedPhotos.current = new Set([...data.photos, data.cover].map(photo => photo?.id ?? ''))
      }
      setWorkspace(current => current && ({ ...current, library: { ...current.library, revision: revision.current } }))
      setLegacy(undefined)
    }
    const write = run().catch(e => {
      pending.current = null
      setError('Changes not saved. ' + e.message)
    }).finally(() => {
      writes.delete(url)
      setSaving(false)
    })
    writes.set(url, write)
  }

  function adjust(changes: Partial<Settings>) {
    if (!files || progress) return
    const next = { ...settings, ...changes }
    next.photoId = (account ?? files).photos[next.pose]?.id ?? null
    save({ ...files, streams: { ...files.streams, [streamId]: next } })
  }

  async function changeFiles(kind: 'photos' | 'cover' | 'background' | 'import', input: File[], append = false) {
    if (!workspace || !files || progress || saving) return
    const existing = append ? files.photos : []
    const imported = kind === 'import' ? legacy : undefined
    const batch = imported ? [...imported.photos, ...(imported.cover ? [imported.cover] : [])] : input
    if ((imported?.photos.length ?? input.length) + existing.length > maxPhotos ||
      batch.some(file => !accept.split(',').includes(file.type) || file.size > 12 * 1024 * 1024)) {
      setError('Choose up to 24 portraits in total. Use PNG, JPEG or WebP under 12 MB each.')
      return
    }
    try {
      const uploaded: Photo[] = []
      for (const file of batch) {
        setProgress('Uploading photo ' + (uploaded.length + 1) + ' of ' + batch.length + '…')
        uploaded.push(await upload(url, file))
      }
      const combined = [...existing, ...uploaded]
      if (new Set(combined.map(file => file.id)).size !== combined.length) {
        throw new Error('One of these photos is already included. Choose distinct images.')
      }
      if (imported) {
        const cover = imported.cover ? uploaded.pop()! : null
        save({ ...files, photos: uploaded, cover, active: imported.active, streams: legacySettings([key, ...workspace.episodes], imported) })
      } else if (kind === 'background') {
        adjust({ background: uploaded[0]?.id ?? null })
      } else if (kind === 'cover') {
        save({ ...files, cover: uploaded[0] ?? null })
      } else {
        const streams = { ...files.streams }
        if (!append) for (const [id, stream] of Object.entries(streams)) {
          streams[id] = { ...stream, pose: -1, frame: naturalFrame }
        }
        save({ ...files, streams, photos: [...existing, ...uploaded], active: append ? files.active : null })
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not upload photos.')
    } finally { setProgress('') }
  }

  return {
    files: files && account ? { ...files, photos: account.photos, active: account.active } : files,
    backgroundUrl: settings.background ? url + "/files/" + settings.background : null,
    shared: Boolean(account), settings, useCover, adjust, save, changeFiles, saving, progress, error, legacy,
    authenticated: workspace?.authenticated,
    photoUrl: (photo: Photo) => (account && photo !== files?.cover ? poolUrl : url) + '/files/' + photo.id,
    reload() { setWorkspace(undefined); setLegacy(undefined); setError(''); setAttempt(n => n + 1) },
  }
}
export type Artwork = ReturnType<typeof useArtwork>
