import { useEffect, useRef, useState } from 'react'
import { Download, ImagePlus, RotateCcw } from 'lucide-react'
import { drawCoverCard, naturalFrame, portraitImage, readImage, type Framing, type Portrait } from './coverCard'
import { downloadCard } from './titleCard'
import type { Project } from './types'

type Library = { cover: File | null; photos: File[]; active?: number[]; version?: string }
type Settings = { pose: number; version?: string; frame: Framing; theme: number }
const emptyLibrary: Library = { cover: null, photos: [] }
const defaultSettings: Settings = { pose: -1, frame: naturalFrame, theme: -1 }
const maxPhotos = 24
const accept = 'image/jpeg,image/png,image/webp'

// Store files once per book on this device. They never enter the project API or JSON exports.
function library(key: string, value?: Library): Promise<Library> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('streamcraft-artwork', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('library')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('library', value ? 'readwrite' : 'readonly')
      const store = tx.objectStore('library')
      const operation = value ? store.put(value, key) : store.get(key)
      tx.oncomplete = () => { db.close(); resolve(value ?? operation.result ?? emptyLibrary) }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  })
}

function getSettings(id: string): Settings {
  try {
    return JSON.parse(localStorage.getItem('art:' + id) || 'null') ?? defaultSettings
  } catch { return defaultSettings }
}

function PortraitPreview({ file }: { file: File }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let current = true
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      if (current && ref.current) {
        const canvas = ref.current
        const size = Math.min(img.width, img.height)
        canvas.width = canvas.height = 160
        canvas.getContext('2d')?.drawImage(img, (img.width - size) / 2, (img.height - size) / 2, size, size, 0, 0, 160, 160)
      }
      URL.revokeObjectURL(url)
    }
    img.onerror = () => URL.revokeObjectURL(url)
    img.src = url
    return () => { current = false; URL.revokeObjectURL(url) }
  }, [file])
  return <canvas ref={ref} role="img" aria-label={file.name} />
}

export function CoverStudio({ project, edit = false }: { project: Project; edit?: boolean }) {
  const key = project.seriesParentId || project.id
  const title = project.content.selectedTitle.trim() || project.brief.topic.trim() || project.name
  const chapter = Number(project.name.match(/^chapter\s+(\d+)/i)?.[1] || 0)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [files, setFiles] = useState<Library | null>(null)
  const [portrait, setPortrait] = useState<{ source: File; value: Portrait } | null>(null)
  const [saving, setSaving] = useState(false)
  const [cover, setCover] = useState<HTMLImageElement | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [settings, setSettings] = useState(() => getSettings(project.id))
  const { frame, theme } = settings
  const pose = settings.pose >= 0 && settings.version !== files?.version ? -1 : settings.pose
  const photos = files?.photos ?? []
  const indices = photos.map((_, i) => i)
  const rotation = files?.active ?? indices
  const automatic = pose === -1 || pose >= photos.length
  const active = automatic && rotation.length ? rotation[chapter % rotation.length] : pose
  const sourcePhoto = photos[active]
  const selected = portrait && portrait.source === sourcePhoto ? portrait.value : null
  const ready = !loading && (!sourcePhoto || selected !== null) && Boolean(cover || selected)
  const palette = theme < 0 ? (chapter + 2) % 3 : theme

  useEffect(() => {
    let current = true
    library(key).then(saved => {
      if (current) setFiles(saved)
    }).catch(() => {
      if (!current) return
      setFiles(emptyLibrary)
      setError('Browser storage is blocked. Files will only be available in this view.')
    })
    return () => { current = false }
  }, [key])

  const source = !files ? undefined : files.cover ?? (project.seriesParentId ? '/api/projects/' + project.seriesParentId + '/series/cover' : null)
  useEffect(() => {
    if (source === undefined) return
    let current = true
    const book = source ? readImage(source).catch(() => null) : Promise.resolve(null)
    book.then(image => {
      if (!current) return
      setCover(image)
      setLoading(false)
    })
    return () => { current = false }
  }, [source])

  // Only the selected portrait needs a full-resolution decode for the canvas.
  useEffect(() => {
    if (!sourcePhoto) return
    let current = true
    readImage(sourcePhoto).then(image => {
      if (current) setPortrait({ source: sourcePhoto, value: portraitImage(image) })
    }).catch(() => {
      if (current) setError('Could not load this portrait. Choose another image.')
    })
    return () => { current = false }
  }, [sourcePhoto])

  useEffect(() => {
    if (canvas.current && ready) drawCoverCard(canvas.current, title, cover, selected, frame, palette)
  }, [ready, title, cover, selected, frame, palette])

  function adjust(changes: Partial<Settings>) {
    const next = { ...settings, pose, version: files?.version, ...changes }
    setSettings(next)
    try { localStorage.setItem('art:' + project.id, JSON.stringify(next)) }
    catch { setError('Browser storage is blocked. Your adjustments will only last for this view.') }
  }

  async function saveFiles(next: Library) {
    setSaving(true)
    if (files?.cover !== next.cover) setLoading(true)
    setFiles(next)
    try { await library(key, next) }
    catch { setError('Could not save these files in your browser. Download the thumbnail before leaving.') }
    finally { setSaving(false) }
  }

  async function changeFiles(kind: 'photos' | 'cover', input: File[], append = false) {
    if (!files || saving) return
    const existing = append ? photos : []
    if (input.length + existing.length > maxPhotos || input.some(file => !accept.split(',').includes(file.type) || file.size > 12 * 1024 * 1024)) {
      setError('Choose up to ' + maxPhotos + ' portraits in total. Use PNG, JPEG or WebP under 12 MB each.')
      return
    }
    setError('')
    setSaving(true)
    try {
      for (const file of input) {
        const image = await readImage(file)
        if (image.width * image.height > 25000000) throw new Error()
      }
    } catch {
      setSaving(false)
      setError('Choose readable images up to 25 megapixels each.')
      return
    }
    if (kind === 'cover') return saveFiles({ ...files, cover: input[0] ?? null })
    if (!append) adjust({ pose: -1, frame: naturalFrame })
    await saveFiles({
      ...files, photos: [...existing, ...input],
      active: append ? files.active : undefined,
      version: append ? files.version : crypto.randomUUID(),
    })
  }

  function chooseActive(next: number[]) {
    if (!files || saving) return
    void saveFiles({ ...files, active: next.length === photos.length ? undefined : next })
  }

  async function download(format: 'png' | 'jpeg') {
    if (!canvas.current || !ready) return
    try { await downloadCard(canvas.current, title, format) }
    catch { setError('Could not download the thumbnail. Try another browser.') }
  }

  const input = (kind: 'photos' | 'cover', label: string, append = false) => <label className="button button-secondary image-input">
    <ImagePlus size={15} />{label}
    <input type="file" aria-label={label} multiple={kind === 'photos'} accept={accept} disabled={!files || saving}
      onChange={event => {
        const images = Array.from(event.target.files ?? [])
        event.target.value = ''
        if (images.length) void changeFiles(kind, images, append)
      }} />
  </label>

  return <div className={edit ? 'thumbnail-workspace photo-workspace' : ''}>
    <div className="thumbnail-main-column">
      {ready ? <canvas className="livestream-card" ref={canvas} width={1280} height={720} role="img" aria-label={'Thumbnail for ' + title} /> :
        <div className="photo-placeholder" role="status">{loading || sourcePhoto ? 'Preparing your thumbnail…' : photos.length ? 'Check a photo in Thumbnail studio to use it in Auto.' : 'Add a cover or portrait in Thumbnail studio to get started.'}</div>}
      <div className="export-download-actions">
        <button className="button button-secondary" disabled={!ready} onClick={() => void download('png')}><Download size={15} />Download PNG</button>
        <button className="button button-secondary" disabled={!ready} onClick={() => void download('jpeg')}><Download size={15} />Download JPEG</button>
      </div>
      {!loading && !cover && project.seriesParentId && <p className="art-note">Couldn’t read the cover. Choose an image in Thumbnail studio.</p>}
      {error && <p className="art-error" role="alert">{error}</p>}
    </div>
    {edit && <aside className="art-controls">
      <div className="eyebrow">PORTRAITS · {photos.length} / {maxPhotos}</div>
      {photos.length < maxPhotos && input('photos', 'Add portraits', true)}
      {photos.length > 0 && <>
        <div className="art-actions photo-mode">
          <button className="text-button" aria-pressed={automatic} onClick={() => adjust({ pose: -1, frame: naturalFrame })}>Auto</button>
          {cover && <button className="text-button" aria-pressed={pose === -2} onClick={() => adjust({ pose: -2 })}>Cover only</button>}
        </div>
        <div className="pose-details" aria-live="polite">
          {sourcePhoto && <strong>{automatic ? 'Using ' : 'Pinned to this stream · '}{sourcePhoto.name.replace(/\.[^.]+$/, '')}</strong>}
          {automatic && !rotation.length && 'No active photos. Check a photo below to add it to Auto.'}
        </div>
        <div className="art-actions pool-header">
          <strong aria-live="polite">Active photos · {rotation.length}/{photos.length}</strong>
          <button className="text-button" disabled={saving || rotation.length === photos.length} onClick={() => chooseActive(indices)}>Select all</button>
          <button className="text-button" disabled={saving || !rotation.length} onClick={() => chooseActive([])}>Clear</button>
        </div>
        <p>Auto uses checked photos{project.seriesParentId ? ' across this series' : ''}. Click a face to pin it to this stream.</p>
        <div className="pose-grid" role="group" aria-label="Active photos">
          {photos.map((photo, index) => <div className="pose-tile" key={index}>
            <button type="button" aria-pressed={!automatic && pose === index} title={'Pin ' + photo.name} aria-label={'Pin ' + photo.name}
              onClick={() => adjust({ pose: index, frame: naturalFrame })}>
              <PortraitPreview file={photo} />
            </button>
            <label title="Use in Auto">
              <input type="checkbox" aria-label={'Use ' + photo.name + ' in Auto'} disabled={saving}
                checked={rotation.includes(index)} onChange={event => chooseActive(event.target.checked
                  ? indices.filter(i => i === index || rotation.includes(i)) : rotation.filter(i => i !== index))} />
            </label>
          </div>)}
        </div>
        <details className="photo-manager"><summary>Manage portraits</summary>
          {input('photos', 'Replace all portraits')}
          <button className="text-button" disabled={saving} onClick={() => { if (window.confirm('Remove saved portraits from this browser for this book or project?')) void changeFiles('photos', []) }}>Remove all portraits</button>
        </details>
        {selected && <>
          {(['zoom', 'x', 'y'] as const).map(k => <label className="art-slider" key={k}>
            {k === 'zoom' ? 'Size' : k === 'x' ? 'Horizontal' : 'Vertical'}
            <input type="range" min={k === 'zoom' ? 1 : k === 'y' && selected.cutout ? 0 : -150} max={k === 'zoom' ? 1.8 : k === 'y' && selected.cutout ? Math.floor(704 * (frame.zoom - 1)) : 150} step={k === 'zoom' ? .01 : 1}
              value={frame[k]} onChange={e => adjust({ frame: { ...frame, [k]: Number(e.target.value), ...(k === 'zoom' && selected.cutout ? { y: 0 } : {}) } })}/>
          </label>)}
          <button className="text-button" onClick={() => adjust({ frame: naturalFrame })}><RotateCcw size={12}/> Reset framing</button>
        </>}
      </>}
      <div className="eyebrow">COLOR</div>
      <div className="art-actions">
        {['Auto', 'Gold', 'Peach', 'Lime'].map((name, index) => <button key={name} className="text-button" aria-pressed={theme === index - 1} onClick={() => adjust({ theme: index - 1 })}>{name}</button>)}
      </div>
      <div className="eyebrow">BOOK COVER</div>
      {input('cover', cover ? 'Change cover' : 'Choose cover')}
      {files?.cover && <button className="text-button" onClick={() => void changeFiles('cover', [])}>{project.seriesParentId ? 'Restore original cover' : 'Remove cover'}</button>}
      <p>Photos and custom covers stay in this browser{project.seriesParentId ? ' and apply to the whole series' : ''}. Layout and framing apply to this stream.</p>
    </aside>}
  </div>
}
