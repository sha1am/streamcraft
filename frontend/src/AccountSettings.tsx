import { useEffect, useState } from 'react'
import { Check, FolderOpen, ImagePlus } from 'lucide-react'
import { accept, maxPhotos, useArtwork } from './artwork'
import { ArtworkStatus } from './CoverStudio'
import { canChooseFolder, destination, getFolder, linkFolder, unlinkFolder } from './folder'
import type { Playlist } from './playlists'

export function AccountSettings({ playlists }: { playlists: Playlist[] }) {
  const pool = useArtwork(null, true)
  const [source, setSource] = useState(playlists[0]?.root.id ?? '')
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState('')
  const files = pool.files
  const indices = files?.photos.map((_,i) => i) ?? []
  const active = files?.active ?? indices
  const busy = importing || Boolean(pool.progress) || pool.saving

  async function importCutouts() {
    setImporting(true)
    setError('')
    try {
      const result = await fetch('/api/artwork/' + source + '/account', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      })
      if (!result.ok) throw new Error((await result.json().catch(() => ({}))).error || 'Could not import cutouts.')
      pool.reload()
    } catch (e) { setError(e instanceof Error ? e.message : 'Import failed.') }
    finally { setImporting(false) }
  }

  function choose(ids: number[]) {
    if (files) pool.save({ ...files, active: ids.length === indices.length ? null : ids })
  }

  return <>
    <section className="account-pool settings-card">
      <div className="settings-card-main">
        <div className="settings-card-head"><h3>Account cutouts</h3><strong>{active.length} of {indices.length} active</strong></div>
        <p>Choose the faces to rotate across your playlists. Pinned episodes keep their own selection. Finalized thumbnails stay unchanged.</p>
        <ArtworkStatus art={pool}/>
        {files && <fieldset disabled={busy} className="cutout-options">
          {!files.revision && playlists.length > 0 && <div className="art-actions">
            <select aria-label="Import from playlist" value={source} onChange={e=>setSource(e.target.value)}>
              {playlists.map(p=><option key={p.root.id} value={p.root.id}>{p.root.name}</option>)}
            </select>
            <button className="button button-secondary" onClick={() => void importCutouts()}>{importing ? 'Copying cutouts…' : 'Use playlist cutouts'}</button>
          </div>}
          {error && <p role="alert" className="art-error">{error}</p>}
          <div className="art-actions">
            {indices.length < maxPhotos && <label className="button button-secondary image-input"><ImagePlus size={15}/> Add cutouts
              <input type="file" accept={accept} multiple aria-label="Add account cutouts" onChange={e => {
                const photos = Array.from(e.target.files ?? [])
                if (photos.length) void pool.changeFiles('photos', photos, true)
                e.target.value = ''
              }}/>
            </label>}
            {indices.length > 0 && <>
              <button className="text-button" onClick={() => choose(indices)}>Select all</button>
              <button className="text-button" onClick={() => choose([])}>Clear</button>
              <label className="button button-secondary image-input">Replace cutouts<input type="file" accept={accept} multiple aria-label="Replace account cutouts" onChange={e => {
                const photos = Array.from(e.target.files ?? [])
                if (photos.length && confirm('Replace the account cutouts across your playlists?')) void pool.changeFiles('photos', photos)
                e.target.value = ''
              }}/></label>
            </>}
          </div>
          <div className="cutout-grid">
            {files.photos.map((photo,i) => <button key={photo.id} aria-pressed={active.includes(i)} title={photo.name}
              onClick={()=>choose(active.includes(i) ? active.filter(n=>n!==i) : indices.filter(n=>active.includes(n)||n===i))}>
              <img src={photo.preview} alt=""/><span>{photo.name.replace(/\.[^.]+$/, '')}</span>
              {active.includes(i) && <Check size={16}/>}
            </button>)}
          </div>
        </fieldset>}
      </div>
    </section>
    <OutputFolder/>
  </>
}

function OutputFolder() {
  const [linked, setLinked] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(()=>{ void getFolder().then(dir=>setLinked(Boolean(dir))) },[])
  async function choose() {
    try { setLinked(Boolean(await linkFolder())); setMessage('') }
    catch(e) { if (e instanceof Error && e.name !== 'AbortError') setMessage(e.message) }
  }
  return <section className="settings-card">
    <div className="settings-icon storage-icon"><FolderOpen size={18}/></div>
    <div className="settings-card-main">
      <h3>Final thumbnail folder</h3><code>{destination}</code>
      <p className="art-note">{canChooseFolder ? 'Choose this folder on this Mac to save PNGs automatically when you accept a video. Browser permission is specific to each device.' : 'Download the approved PNG into this folder. To enable direct saves, open Settings in Chrome or Edge on your Mac.'}</p>
      {canChooseFolder && <div className="art-actions">
        <button className="button button-secondary" onClick={() => void choose()}>{linked ? 'Reconnect folder' : 'Connect folder'}</button>
        {linked && <button className="text-button" onClick={()=>void unlinkFolder().then(()=>setLinked(false))}>Disconnect</button>}
      </div>}
      {message && <p role="alert">{message}</p>}
    </div>
  </section>
}
