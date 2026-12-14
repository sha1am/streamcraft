import { useEffect, useRef, useState } from 'react'
import { Download, ImagePlus, RotateCcw } from 'lucide-react'
import { drawCoverCard, naturalFrame, portraitImage, readImage, type Framing, type Portrait } from './coverCard'
import { downloadCard } from './titleCard'
import type { Project } from './types'

type Library = { cover: File | null; photos: File[] }
type Settings = { pose: number; frame: Framing; theme: number }
const emptyLibrary: Library = { cover: null, photos: [] }
const defaultSettings: Settings = { pose: -1, frame: naturalFrame, theme: -1 }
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

export function CoverStudio({ project, edit = false }: { project: Project; edit?: boolean }) {
  const key = project.seriesParentId || project.id
  const title = project.content.selectedTitle.trim() || project.brief.topic.trim() || project.name
  const chapter = Number(project.name.match(/^chapter\s+(\d+)/i)?.[1] || 0)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [files, setFiles] = useState<Library | null>(null)
  const [photos, setPhotos] = useState<Portrait[]>([])
  const [cover, setCover] = useState<HTMLImageElement | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [settings, setSettings] = useState(() => getSettings(project.id))
  const { pose, frame, theme } = settings
  const active = pose < 0 || pose >= photos.length ? chapter % Math.max(1, photos.length) : pose
  const selected = pose === -2 ? null : photos[active] ?? null
  const ready = !loading && Boolean(cover || selected)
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

  useEffect(() => {
    if (!files) return
    let current = true
    const source = files.cover ?? (project.seriesParentId ? '/api/projects/' + project.seriesParentId + '/series/cover' : null)
    const book = source ? readImage(source).catch(() => null) : Promise.resolve(null)
    const portraits = Promise.all(files.photos.map(async file => portraitImage(await readImage(file))))
    Promise.all([book, portraits]).then(([image, people]) => {
      if (!current) return
      setCover(image)
      setPhotos(people)
      setLoading(false)
    }).catch(() => {
      if (!current) return
      setError('Could not load the portraits. Choose JPG, PNG or WebP files.')
      setPhotos([])
      setLoading(false)
    })
    return () => { current = false }
  }, [files, project.seriesParentId])

  useEffect(() => {
    if (canvas.current && ready) drawCoverCard(canvas.current, title, cover, selected, frame, palette)
  }, [ready, title, cover, selected, frame, palette])

  function adjust(changes: Partial<Settings>) {
    const next = { ...settings, ...changes }
    setSettings(next)
    try { localStorage.setItem('art:' + project.id, JSON.stringify(next)) }
    catch { setError('Browser storage is blocked. Your adjustments will only last for this view.') }
  }

  async function changeFiles(kind: keyof Library, input: File[]) {
    if (!files) return
    if (input.length > 3 || input.some(file => !accept.split(',').includes(file.type) || file.size > 12 * 1024 * 1024)) {
      setError('Choose up to three PNG, JPEG or WebP images, each under 12 MB.')
      return
    }
    setError('')
    try {
      const images = await Promise.all(input.map(readImage))
      if (images.some(image => image.width * image.height > 25000000)) throw new Error()
    } catch {
      setError('Choose readable images up to 25 megapixels each.')
      return
    }
    const next = kind === 'cover' ? { ...files, cover: input[0] ?? null } : { ...files, photos: input }
    if (kind === 'photos') adjust({ pose: -1, frame: naturalFrame })
    setLoading(true)
    setFiles(next)
    try { await library(key, next) }
    catch { setError('Could not save these files in your browser. Download the thumbnail before leaving.') }
  }

  async function download(format: 'png' | 'jpeg') {
    if (!canvas.current || !ready) return
    try { await downloadCard(canvas.current, title, format) }
    catch { setError('Could not download the thumbnail. Try another browser.') }
  }

  const input = (kind: keyof Library, label: string) => <label className="button button-secondary image-input">
    <ImagePlus size={15} />{label}
    <input type="file" aria-label={label} multiple={kind === 'photos'} accept={accept} disabled={!files}
      onChange={event => {
        const images = Array.from(event.target.files ?? [])
        event.target.value = ''
        if (images.length) void changeFiles(kind, images)
      }} />
  </label>

  return <div className={edit ? 'thumbnail-workspace photo-workspace' : ''}>
    <div className="thumbnail-main-column">
      {ready ? <canvas className="livestream-card" ref={canvas} width={1280} height={720} role="img" aria-label={'Thumbnail for ' + title} /> :
        <div className="photo-placeholder" role="status">{loading ? 'Preparing your thumbnail…' : 'Add a cover or portrait in Thumbnail studio to get started.'}</div>}
      <div className="export-download-actions">
        <button className="button button-secondary" disabled={!ready} onClick={() => void download('png')}><Download size={15} />Download PNG</button>
        <button className="button button-secondary" disabled={!ready} onClick={() => void download('jpeg')}><Download size={15} />Download JPEG</button>
      </div>
      {!loading && !cover && project.seriesParentId && <p className="art-note">Couldn’t read the cover. Choose an image in Thumbnail studio.</p>}
      {error && <p className="art-error" role="alert">{error}</p>}
    </div>
    {edit && <aside className="art-controls">
      <div className="eyebrow">YOUR EXPRESSIONS</div>
      <p>Add up to three photos. Transparent PNGs work best. {project.seriesParentId ? 'Photos rotate by chapter.' : ''}</p>
      {input('photos', photos.length ? 'Replace photos' : 'Add portraits')}
      {photos.length > 0 && <>
        <div className="pose-grid">
          {photos.map((photo, index) => <button type="button" key={index} aria-pressed={active === index && pose !== -2} onClick={() => adjust({ pose: index, frame: naturalFrame })}>
            <span role="img" aria-label={files?.photos[index]?.name || 'Expression ' + (index + 1)} ref={node => { if (node && node.firstChild !== photo.image) node.replaceChildren(photo.image) }} />
          </button>)}
        </div>
        <div className="art-actions">
          <button className="text-button" aria-pressed={pose === -1} onClick={() => adjust({ pose: -1, frame: naturalFrame })}>Auto</button>
          {cover && <button className="text-button" aria-pressed={pose === -2} onClick={() => adjust({ pose: -2 })}>Cover only</button>}
          <button className="text-button" onClick={() => { if (window.confirm('Remove saved portraits from this browser for this book or project?')) void changeFiles('photos', []) }}>Remove photos</button>
        </div>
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
