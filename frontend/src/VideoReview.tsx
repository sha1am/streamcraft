import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CheckCircle2, Copy, Download, FolderOpen, Pencil } from 'lucide-react'
import { api, studioRequest } from './api'
import { heading, withTopic, publishingWarning, copyReview } from './publishing'
import { useArtwork } from './artwork'
import { ArtworkStatus, CoverStudio } from './CoverStudio'
import { canChooseFolder, destination, getFolder, hasPng, linkFolder, macPath, savePng } from './folder'
import type { Project } from './types'

type Props = { project: Project; onSaved: (project: Project) => void }

export function ReviewVideo({ project, onSaved, onUpdate, saved, onEdit, children, index, notes, onCopy, onRefresh, canGenerate }: Props & {
  onUpdate: (p: Project) => void; saved: boolean; onEdit: () => void
  onCopy: (text: string, label: string) => Promise<void>
  onRefresh: () => Promise<void>; canGenerate: boolean
  children: ReactNode; index: number; notes: boolean
}) {
  const art = useArtwork(project, true)
  const preview = useRef<HTMLDivElement>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const { selectedTitle, description } = project.content
  const [ready, setReady] = useState(false)
  const warning = publishingWarning(selectedTitle, description)
  const review = copyReview(selectedTitle, description)
  const identity = heading(project,index)
  const canAccept = saved && !warning && !pending && art.files && !art.error && (ready || (!project.video && !art.useCover))
    && selectedTitle.trim() && description.trim() && identity.topic.trim()

  function edit(field: 'selectedTitle' | 'description', value: string) {
    onUpdate({ ...project, content: { ...project.content, [field]: value } })
  }

  async function writeDescription() {
    setPending(true)
    setError('')
    try {
      const response = await studioRequest(project.id, 'description')
      edit('description', (await response.json()).description)
    } catch(e) { setError(e instanceof Error ? e.message : 'Description unavailable.') }
    finally { setPending(false) }
  }

  async function accept() {
    const canvas = preview.current?.querySelector('canvas')
    if (!canAccept || !canvas) return
    setPending(true)
    setError('')
    try {
      const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
        image => image ? resolve(image) : reject(new Error('Could not capture the thumbnail.')), 'image/png'))
      const result = await api.approve(project, png)
      await savePng(result.approved!.filename, png).catch(() => false)
      onSaved(result)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not finalize this video.')
    } finally { setPending(false) }
  }

  return <section className="content-section">
    <div className="section-lead"><h2>Review this video</h2>
      <p>Adjust the copy and thumbnail here. Finalizing saves this version to your account.</p></div>
    <div className="review-layout">
      <div>
        {project.video && <>
          <label className="field-label" htmlFor="video-topic">Video topic <span>Video {identity.number}</span></label>
          <input className="text-input" disabled={pending} id="video-topic" value={project.brief.topic}
            onChange={e=>onUpdate(withTopic(project,e.target.value))}/>
        </>}
        <div className="field-label field-spaced">YouTube title
          <button className="text-button" onClick={()=>onCopy(selectedTitle,'Title')}><Copy size={13}/> Copy title</button>
        </div>
        {project.video ? <p className="video-title">{selectedTitle}</p> :
          <textarea aria-label="Title" className="text-area" disabled={pending} value={selectedTitle} onChange={e=>edit('selectedTitle',e.target.value)}/>}
        {review && <p className="art-note" role="status">{review}</p>}
        {warning && <p className="art-error" role="alert">{warning}</p>}
        <details><summary>Session context · optional</summary>
          <textarea aria-label="Session context" className="text-area" disabled={pending} value={project.brief.summary}
            placeholder="Add what you plan to cover, in your own words."
            onChange={e=>onUpdate({...project,brief:{...project.brief,summary:e.target.value}})}/>
          <p className="art-note">{project.video?.automaticDescription ? 'The description updates when this saves.' : 'Use Regenerate to replace your edited description.'}</p>
        </details>
        <div className="field-label field-spaced"><label htmlFor="video-description">Description</label>
          <button className="text-button" onClick={()=>onCopy(description,'Description')}><Copy size={13}/> Copy description</button>
        </div>
        <textarea id="video-description" className="text-area" rows={7} disabled={pending}
          value={description} onChange={e=>edit('description', e.target.value)} />
        <div className="art-actions">
          <button className="text-button" disabled={!saved || pending} onClick={onRefresh}>Regenerate description</button>
          {canGenerate && <button className="text-button" disabled={!saved || pending} onClick={writeDescription}>Draft with AI</button>}
        </div>
      </div>
      <div ref={preview}>
        <div className="field-label">Thumbnail
          <button className="text-button" disabled={pending} onClick={onEdit}><Pencil size={14}/> Edit thumbnail</button>
        </div>
        {!art.files || art.error ? <ArtworkStatus art={art}/> : art.useCover || project.video
          ? <CoverStudio project={project} art={art} notes={notes} index={index} onReady={setReady}/> : children}
      </div>
    </div>
    {error && <p className="art-error" role="alert">{error}</p>}
    <div className="section-footer">
      <span>{!saved ? 'Waiting for saved changes' : 'Only this video will be finalized.'}</span>
      <button className="button button-primary" disabled={!canAccept} onClick={accept}>
        <CheckCircle2 size={16}/>{pending ? 'Finalizing…' : 'Accept & finalize'}
      </button>
    </div>
  </section>
}

export function ReadyVideo({ project, onSaved, onCopy }: Props & {
  onCopy: (text: string, label: string) => Promise<void>
}) {
  const { filename, id } = project.approved!
  const url = '/api/projects/' + project.id + '/approval?v=' + id
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let current = true
    void hasPng(filename).then(found => { if (current) setSaved(found) }).catch(() => {})
    return () => { current = false }
  }, [filename])

  async function save() {
    setBusy(true)
    setError('')
    try {
      const handle = await getFolder() ?? await linkFolder()
      if (!handle || await handle.requestPermission({mode: 'readwrite'}) !== 'granted') {
        throw new Error('Allow folder access or download the PNG manually.')
      }
      const response = await fetch(url)
      if (!response.ok || !await savePng(filename, await response.blob())) {
        throw new Error('Could not save this PNG. Check folder access or download it manually.')
      }
      setSaved(true)
    } catch(e) {
      if (e instanceof Error && e.name !== 'AbortError') setError(e.message)
    } finally { setBusy(false) }
  }

  async function reopen() {
    if (!confirm('Reopen this video as a draft? The approved PNG will be removed from your account. Files you saved to your Mac will stay in place.')) return
    setBusy(true)
    try { onSaved(await api.reopen(project.id)) }
    catch(e) { setError(e instanceof Error ? e.message : 'Could not reopen this video.') }
    finally { setBusy(false) }
  }

  function copy(label: string, value: string) {
    return <button className="text-button" onClick={()=>void onCopy(value, label)}><Copy size={14}/> Copy {label}</button>
  }
  return <section className="content-section">
    <div className="section-lead split-lead">
      <div><div className="eyebrow accent-eyebrow">FINALIZED</div><h2>Ready to copy</h2></div>
      <button className="text-button" disabled={busy} onClick={reopen}><Pencil size={14}/> Reopen for editing</button>
    </div>
    <div className="review-layout">
      <div>
        <div className="field-label">Title {copy('title', project.content.selectedTitle)}</div>
        <div className="copy-value">{project.content.selectedTitle}</div>
        <div className="field-label field-spaced">Description {copy('description', project.content.description)}</div>
        <div className="copy-value">{project.content.description}</div>
      </div>
      <div>
        <img className="livestream-card" src={url} alt="Finalized thumbnail"/>
        <div className="field-label field-spaced">{saved ? 'Saved in connected folder' : 'Target location'} {copy('path', macPath + '/' + filename)}</div>
        <code className="copy-value">{destination}/{filename}</code>
        {!saved && <p className="art-note">Your PNG is saved in Streamcraft. Save it to the folder above to use this path on your Mac.</p>}
        <div className="art-actions">
          {!saved && canChooseFolder && <button className="button button-primary" onClick={save} disabled={busy}><FolderOpen size={15}/> Save to folder</button>}
          <a className="button button-secondary" href={url} download={filename}><Download size={15}/> Download PNG</a>
        </div>
      </div>
    </div>
    {error && <p className="art-error" role="alert">{error}</p>}
  </section>
}
