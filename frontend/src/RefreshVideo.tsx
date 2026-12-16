import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import { useArtwork } from './artwork'
import { ArtworkStatus, CoverStudio } from './CoverStudio'
import { publishingWarning, copyReview } from './publishing'
import type { Project } from './types'

// Rust always runs on the server, but the thumbnail renderer lives in the tab.
// Check the Vite entrypoint before drawing, including in tabs left open for days.
async function latestRenderer() {
  const response = await fetch('/', { cache: 'no-store' })
  const selector = 'script[type="module"][src]'
  const html = new DOMParser().parseFromString(await response.text(), 'text/html')
  const latest = html.querySelector(selector)?.getAttribute('src')
  if (!response.ok || !latest) throw new Error('Could not check for updates. Try refreshing again.')
  return latest === document.querySelector(selector)?.getAttribute('src')
}

function Preview({ project, notes, onReady }: {
  project: Project; notes: boolean; onReady: (ready: boolean) => void
}) {
  const art = useArtwork(project, true)
  const { selectedTitle, description } = project.content
  const warning = publishingWarning(selectedTitle, description)
  const review = copyReview(selectedTitle, description)
  return <div className="review-layout">
    <div>
      <div className="field-label">YouTube title</div>
      <div className="copy-value">{selectedTitle}</div>
      <div className="field-label field-spaced">Description</div>
      <div className="copy-value">{description}</div>
      {review && <p className="art-note" role="status">{review}</p>}
      {warning && <p role="alert" className="art-error">{warning}</p>}
    </div>
    <div>
      <div className="field-label">Thumbnail</div>
      {!art.files || art.error ? <ArtworkStatus art={art}/> :
        <CoverStudio project={project} art={art} notes={notes} onReady={onReady}/>}
    </div>
  </div>
}

export function RefreshVideo({ id, notes, onClose, onApply }: {
  id: string; notes: boolean; onClose: () => void; onApply: (draft: Project) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof api.refreshVideo>>>()
  const [ready, setReady] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    let active = true
    async function generate() {
      const current = await latestRenderer()
      if (!active) return
      if (!current) {
        const url = new URL(window.location.href)
        url.searchParams.set('refreshVideo', id)
        url.searchParams.set('build', String(Date.now()))
        window.location.replace(url)
        return
      }
      const result = await api.refreshVideo(id)
      if (active) setPreview(result)
    }
    void generate().catch(e => {
      if (active) setError(e instanceof Error ? e.message : 'Could not refresh the video.')
    })
    return () => { active = false; modal.close() }
  }, [id])

  async function apply() {
    if (!preview || !ready || saving) return
    setSaving(true)
    try {
      const result = await api.refreshVideo(id, preview.token)
      onApply(result.project)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the refreshed draft.')
      setSaving(false)
    }
  }

  return <dialog className="modal-card refresh-preview" aria-labelledby="refresh-title" ref={dialog}
    onCancel={e => { e.preventDefault(); if (!saving) onClose() }}>
    <div className="eyebrow accent-eyebrow">VIDEO PREVIEW</div>
    <h2 id="refresh-title">Refresh video</h2>
    {preview ? <>
      <p className="art-note">Uses the saved topic, session context and artwork settings. Applying replaces the copy for this video only and turns automatic descriptions back on.</p>
      <Preview project={preview.project} notes={notes} onReady={setReady}/>
      {preview.approved && <p role="alert" className="art-error">Replacing this final removes the approved PNG from your account. Downloaded files stay in place.</p>}
    </> : !error && <p role="status">Refreshing the title, description and thumbnail…</p>}
    {error && <p role="alert" className="art-error">{error}</p>}
    <div className="modal-actions">
      <button className="button button-quiet" disabled={saving} onClick={onClose}>Keep current</button>
      {preview && <button className="button button-primary" disabled={!ready || saving || Boolean(error)} onClick={apply}>
        {saving ? 'Saving…' : preview.approved ? 'Replace final with draft' : 'Use refreshed draft'}
      </button>}
    </div>
  </dialog>
}
