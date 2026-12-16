import { useState } from 'react'
import { defaults, schemes, type Design } from './composition'
import type { Artwork } from './artwork'
import type { Project } from './types'
import { studioRequest } from './api'

export function DesignControls({ art, design, palette, project, canGenerate }: {
  art: Artwork; design: Design; palette: number; project: Project; canGenerate: boolean
}) {
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const change = (patch: Partial<Design>) => art.adjust({ design: { ...design, ...patch } })
  function slider(key: keyof Design, label: string, min: number, max: number, step = 1) {
    return <label className="art-slider">{label}
      <input type="range" min={min} max={max} step={step} value={Number(design[key])}
        onChange={event => change({[key]: Number(event.target.value)})}/>
      <output>{String(design[key])}</output>
    </label>
  }

  async function generate() {
    setBusy(true)
    setError('')
    try {
      const response = await studioRequest(project.id,'background',design.instructions)
      const blob = await response.blob()
      await art.changeFiles('background',[new File([blob],'studio.png',{type:blob.type})])
    } catch(e) { setError(e instanceof Error ? e.message : 'Artwork unavailable.') }
    finally { setBusy(false) }
  }

  return <div className="design">
    <div className="eyebrow">LAYOUT</div>
    <details open>
      <summary>Type &amp; alignment</summary>
      {slider('playlistSize','Playlist size',16,42)}
      {slider('numberSize','Number size',82,172)}
      {slider('topicSize','Topic size',26,88)}
      {slider('textX','Left margin',30,125)}
      {slider('textY','Block height',446,534)}
      <div className="art-actions">{(['left','center','right'] as const).map(align=>
        <button key={align} className="text-button" aria-pressed={design.align===align}
          onClick={()=>change({align})}>{align}</button>)}</div>
      <p>Text scales down to fit the available space.</p>
    </details>
    <details>
      <summary>Colors &amp; separators</summary>
      <div className="inks">{(['accent','text'] as const).map(key=>
        <label key={key}>{key} <input type="color" value={design[key] || schemes[palette][2]}
          onChange={e=>change({[key]:e.target.value})}/></label>)}</div>
      {slider('rule','Horizontal',1,11)}
      {slider('divider','Vertical',1,11)}
    </details>
    {art.useCover && <details>
      <summary>Book cover &amp; arrow</summary>
      <label><input type="checkbox" checked={!design.hideBook} onChange={e=>change({hideBook:!e.target.checked})}/> Show cover</label>
      {slider('bookHeight','Cover size',180,376)}
      {slider('bookX','Horizontal',115,350)}
      {slider('bookY','Vertical',110,340)}
      <label><input type="checkbox" checked={design.arrow} onChange={e=>change({arrow:e.target.checked})}/> Arrow when space allows</label>
    </details>}
    <details>
      <summary>LIVE badge</summary>
      {slider('liveX','Horizontal',420,560)}
      {slider('liveY','Vertical',58,350)}
      {slider('liveScale','Size',.6,1.2,.05)}
    </details>
    <button className="text-button" onClick={()=>art.adjust({design:defaults,theme:-1})}>Reset layout</button>
    <div className="eyebrow">BACKGROUND</div>
    <textarea className="text-area" aria-label="Creative instructions" value={design.instructions} maxLength={1200}
      placeholder={project.thumbnailTheme && project.thumbnailTheme !== 'auto' ? 'Optional background instructions' : 'Try teal, blue or purple in Auto'} onChange={e=>change({instructions:e.target.value})}/>
    {canGenerate && <button className="button button-secondary" disabled={busy || art.saving} onClick={generate}>
      {busy ? 'Generating…' : 'Generate AI background'}</button>}
    {error && <p role="alert">{error}</p>}
  </div>
}
