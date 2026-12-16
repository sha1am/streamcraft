import "@fontsource-variable/montserrat"

import { useEffect, useRef, useState } from 'react'
import { Download, ImagePlus, RotateCcw } from 'lucide-react'
import { drawCoverCard, naturalFrame, portraitImage, readImage, type Portrait } from './coverCard'
import { bookCoverUrl } from './api'
import { heading } from './publishing'
import { defaults, loadType, themeFor, themeNames } from './composition'
import { ThemePicker } from './ThemePicker'
import { DesignControls } from './DesignControls'
import { downloadCard } from './titleCard'
import type { Project } from './types'
import { accept, maxPhotos, type Artwork } from './artwork'

// Keep the shared background cached across episodes within a build.
const build = encodeURIComponent(new URL(import.meta.url).pathname)

async function loadCover(source: string | null, fallback: string | null) {
  if (!source) return { source, image: null, online: false }
  try {
    const response = await fetch(source)
    if (!response.ok) throw new Error('Cover unavailable')
    const image = await readImage(await response.blob())
    return { source, image, online: response.headers.get('x-streamcraft-cover') === 'openlibrary' }
  } catch {
    // Also handle a remote JPEG that passed header checks but failed to decode.
    const image = fallback ? await readImage(fallback).catch(() => null) : null
    return { source, image, online: false }
  }
}

export function ArtworkStatus({ art }: { art: Artwork }) {
  if (art.error) return <div className="art-error" role="alert">{art.error} <button className="text-button" onClick={art.reload}>Reload artwork</button></div>
  if (!art.files) return <p className="art-note" role="status">Loading artwork…</p>
  if (art.legacy && !art.saving && !art.progress) return <div className="art-actions">
    <span className="art-note">Found {art.legacy.photos.length} portraits and your previous choices in this browser.</span>
    <button className="button button-secondary" onClick={() => void art.changeFiles('import', [])}>Import to {art.authenticated ? 'my account' : 'local workspace'}</button>
  </div>
  return <p className="art-note" role="status">{art.progress || (art.saving ? 'Saving artwork…' : art.authenticated ? 'Synced with your account' : 'Local workspace')}</p>
}

export function CoverStudio({ project, art, edit = false, index = 0, notes = false, onReady, canGenerate = false }: { project: Project; art: Artwork; edit?: boolean; index?: number; notes?: boolean; onReady?: (ready: boolean) => void; canGenerate?: boolean }) {
  const { files, settings, adjust, changeFiles, save, saving, progress } = art
  const title = project.content.selectedTitle.trim() || project.brief.topic.trim() || project.name
  const chapter = (project.video?.number ?? index + 1) - 1
  const design = { ...defaults, ...settings.design }
  const cards = !art.useCover
  const [background, setBackground] = useState<{ source: string | null; image: HTMLImageElement | null }>()
  const canvas = useRef<HTMLCanvasElement>(null)
  const [portrait, setPortrait] = useState<{ source: string; value: Portrait } | null>(null)
  const [loaded, setLoaded] = useState<Awaited<ReturnType<typeof loadCover>>>()
  const [error, setError] = useState('')
  const { frame, theme, pose } = settings
  const photos = files?.photos ?? []
  const indices = photos.map((_, i) => i)
  const rotation = files?.active ?? indices
  const automatic = pose === -1 || pose >= photos.length
  const active = automatic && rotation.length ? rotation[chapter % rotation.length] : pose
  const sourcePhoto = cards ? undefined : photos[active]
  const portraitUrl = sourcePhoto && art.photoUrl(sourcePhoto)
  const selected = portrait && portrait.source === portraitUrl ? portrait.value : null
  const bookId = !notes && project.seriesEpisodeId ? project.seriesParentId : null
  const source = cards || design.hideBook ? null : files?.cover ? art.photoUrl(files.cover)
    : bookId ? bookCoverUrl(bookId, design.embeddedCover) : null
  const fallback = bookId && source && !files?.cover && !design.embeddedCover ? bookCoverUrl(bookId, true) : null
  const loading = loaded?.source !== source
  const cover = loaded?.image ?? null
  const palette = themeFor(design.instructions || project.video?.instructions || '', project.thumbnailTheme, theme)
  const backdrop = art.backgroundUrl || (palette === 2 ? '/studio-teal.png?v=' + build : null)
  const ready = !loading && (!sourcePhoto || selected !== null) && background?.source === backdrop
  useEffect(() => {
    let current = true
    const bitmap = backdrop ? readImage(backdrop).catch(() => null) : Promise.resolve(null)
    void Promise.all([bitmap,loadType()]).then(([image])=>{
      if (current) setBackground({ source: backdrop, image })
    })
    return () => { current = false }
  },[backdrop])

  useEffect(() => {
    let current = true
    void loadCover(source, fallback).then(result => {
      if (current) setLoaded(result)
    })
    return () => { current = false }
  }, [source, fallback])

  // Only the selected portrait needs a full-resolution decode for the canvas.
  useEffect(() => {
    if (!portraitUrl) return
    let current = true
    readImage(portraitUrl).then(image => {
      if (current) setPortrait({ source: portraitUrl, value: portraitImage(image) })
    }).catch(() => {
      if (current) setError('Could not load this portrait. Choose another image.')
    })
    return () => { current = false }
  }, [portraitUrl])

  useEffect(() => {
    if (canvas.current && ready) {
      const identity = heading(project,index)
      if (!project.video) identity.topic = title
      drawCoverCard(canvas.current, identity, cover, selected, frame, palette,
        { ...defaults, ...settings.design }, background.image)
    }
  }, [ready, title, cover, selected, frame, palette, project, index, settings.design, background])

  useEffect(() => { onReady?.(ready) }, [ready, onReady])

  function chooseActive(next: number[]) {
    if (!files || saving) return
    save({ ...files, active: next.length === photos.length ? null : next })
  }

  async function download(format: 'png' | 'jpeg') {
    if (!canvas.current || !ready) return
    try { await downloadCard(canvas.current, title, format) }
    catch { setError('Could not download the thumbnail. Try another browser.') }
  }

  const input = (kind: 'photos' | 'cover' | 'background', label: string, append = false) => <label className="button button-secondary image-input">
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
      {bookId && source && !loading && cover && !files?.cover &&
        <p className="art-note">{loaded?.online ? <>Cover from <a href="https://openlibrary.org/" target="_blank" rel="noreferrer">Open Library</a></>
          : design.embeddedCover ? 'Cover from your uploaded book' : 'Online cover unavailable. Using your uploaded book.'}</p>}
      {source && !loading && !cover && !notes && project.seriesEpisodeId && <p className="art-note">Couldn’t read the cover. Choose an image in Thumbnail studio.</p>}
      {art.backgroundUrl && ready && !background.image && <p role="alert" className="art-error">The background could not load. Showing a fallback.</p>}
      {error && <p className="art-error" role="alert">{error}</p>}
    </div>
    {edit && <fieldset className="art-controls" disabled={Boolean(progress)}>
      <DesignControls art={art} design={design} palette={palette} project={project} canGenerate={canGenerate} />
      {input('background', 'Upload background')}
      {art.backgroundUrl && <button className="text-button" onClick={()=>adjust({background:null})}>Restore built-in artwork</button>}
      {!cards && <>
      <div className="eyebrow">PORTRAITS · {photos.length} / {maxPhotos}</div>
      {!art.shared && photos.length < maxPhotos && input('photos', 'Add portraits', true)}
      {photos.length > 0 && <>
        <div className="art-actions photo-mode">
          <button className="text-button" aria-pressed={automatic} onClick={() => adjust({ pose: -1, frame: naturalFrame })}>Auto</button>
          <button className="text-button" aria-pressed={pose === -2} onClick={() => adjust({ pose: -2 })}>No portrait</button>
        </div>
        <div className="pose-details" aria-live="polite">
          {sourcePhoto && <strong>{automatic ? 'Using ' : 'Pinned to this stream · '}{sourcePhoto.name.replace(/\.[^.]+$/, '')}</strong>}
          {automatic && !rotation.length && 'No active photos. Check a photo below to add it to Auto.'}
        </div>
        <div className="art-actions pool-header">
          <strong aria-live="polite">Active photos · {rotation.length}/{photos.length}</strong>
          {!art.shared && <><button className="text-button" disabled={saving || rotation.length === photos.length} onClick={() => chooseActive(indices)}>Select all</button>
          <button className="text-button" disabled={saving || !rotation.length} onClick={() => chooseActive([])}>Clear</button></>}
        </div>
        <p>{art.shared ? 'Change the automatic selection in Settings.' : 'Auto uses checked photos.'} Click a face to pin it to this stream.</p>
        <div className="pose-grid" role="group" aria-label="Active photos">
          {photos.map((photo, index) => <div className="pose-tile" key={index}>
            <button type="button" aria-pressed={!automatic && pose === index} title={'Pin ' + photo.name} aria-label={'Pin ' + photo.name}
              onClick={() => adjust({ pose: index, frame: naturalFrame })}>
              <img src={photo.preview} alt={photo.name} />
            </button>
            {art.shared ? (rotation.includes(index) && <span className="pool-dot" title="In account rotation" />) : <label title="Use in Auto">
              <input type="checkbox" aria-label={'Use ' + photo.name + ' in Auto'} disabled={saving}
                checked={rotation.includes(index)} onChange={event => chooseActive(event.target.checked
                  ? indices.filter(i => i === index || rotation.includes(i)) : rotation.filter(i => i !== index))} />
            </label>}
          </div>)}
        </div>
        {!art.shared && <details className="photo-manager"><summary>Manage portraits</summary>
          {input('photos', 'Replace all portraits')}
          <button className="text-button" disabled={saving} onClick={() => { if (window.confirm('Remove these portraits and all their pins from this workspace on every device?')) void changeFiles('photos', []) }}>Remove all portraits</button>
        </details>}
        {selected && <>
          {(['zoom', 'x', 'y'] as const).map(k => <label className="art-slider" key={k}>
            {k === 'zoom' ? 'Size' : k === 'x' ? 'Horizontal' : 'Vertical'}
            <input type="range" min={k === 'zoom' ? .65 : -150} max={k === 'zoom' ? 1.8 : k === 'y' && selected.cutout ? Math.max(150, Math.floor(704 * (frame.zoom - 1))) : 150} step={k === 'zoom' ? .01 : 1}
              value={frame[k]} onChange={e => adjust({ frame: { ...frame, [k]: Number(e.target.value), ...(k === 'zoom' && selected.cutout ? { y: 0 } : {}) } })}/>
          </label>)}
          <button className="text-button" onClick={() => adjust({ frame: naturalFrame })}><RotateCcw size={12}/> Reset framing</button>
        </>}
      </>}
      </>}
      <ThemePicker value={themeNames[theme] ?? 'auto'} episode
        onChange={choice => adjust({ theme: themeNames.findIndex(name => name === choice) })}/>
      {art.backgroundUrl && <p>Your custom background takes priority. Restore built-in artwork to see the theme background.</p>}
      {!cards && <><div className="eyebrow">BOOK COVER / REFERENCE</div>
      {bookId && !files?.cover && <div className="art-actions">
        <button className="text-button" aria-pressed={!design.embeddedCover}
          onClick={() => adjust({ design: { ...design, embeddedCover: false } })}>Online cover</button>
        <button className="text-button" aria-pressed={design.embeddedCover}
          onClick={() => adjust({ design: { ...design, embeddedCover: true } })}>From book</button>
      </div>}
      {input('cover', cover ? 'Change cover' : 'Choose cover')}
      {files?.cover && <button className="text-button" onClick={() => void changeFiles('cover', [])}>{bookId ? 'Remove custom cover' : 'Remove cover'}</button>}
      </>}
      <p>{art.authenticated ? 'Photos and selections are private to your account.' : 'Photos are stored on this local server.'} {art.shared ? 'Auto uses your account cutouts.' : 'Active photos apply to the playlist.'} Pins, colors and framing apply to this stream.</p>
    </fieldset>}
  </div>
}
