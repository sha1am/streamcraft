import { useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, ChevronRight, Download, Image as ImageIcon, Layers3, Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
import type { ThumbnailTheme } from './composition'
import { ThemePicker } from './ThemePicker'
import { bookCoverUrl } from './api'
import type { Project, WorkspaceSection } from './types'
import { episodeTitle, matchesEpisode, type Playlist } from './playlists'

type Open = (project: Project, section?: WorkspaceSection) => void

export function EpisodeNavigation({ playlist, project, section, open }: {
  playlist: Playlist; project: Project; section: WorkspaceSection; open: Open
}) {
  const { items } = playlist
  const index = items.findIndex(item => item.id === project.id)
  if (index < 0) return null
  return <nav className="episode-switch" aria-label="Playlist navigation">
    <button className="icon-button" aria-label="Previous episode" disabled={!index} onClick={() => open(items[index - 1], section)}><ArrowLeft size={16} /></button>
    <span>{index + 1} / {items.length}</span>
    <select aria-label="Jump to episode" value={project.id} onChange={event => open(items[event.target.selectedIndex], section)}>
      {items.map(item => <option key={item.id} value={item.id}>{episodeTitle(item)}</option>)}
    </select>
    <button className="icon-button" aria-label="Next episode" disabled={index === items.length - 1} onClick={() => open(items[index + 1], section)}><ArrowRight size={16} /></button>
  </nav>
}

export function PlaylistWorkspace({ playlist, onTheme, open, onRefreshVideo, onAdd, onDelete, onPlan, busy }: {
  playlist: Playlist; open: Open; onAdd: (name: string) => void; onDelete: (episode: Project) => void
  onTheme: (choice: ThumbnailTheme) => void
  onPlan: () => void; busy: boolean; onRefreshVideo: (id: string) => void
}) {
  const { root, items } = playlist
  const book = root.bookSeries
  const [search, setSearch] = useState('')
  const [name, setName] = useState('')
  const [coverFailed, setCoverFailed] = useState(false)
  const pending = book?.episodes.filter(e => !e.projectId).length ?? 0
  const visible = items.filter(item => matchesEpisode(item, search))
  function add(event: FormEvent) {
    event.preventDefault()
    if (name.trim() && !busy) onAdd(name.trim())
  }
  return <section className="playlist-workspace">
    <div className="playlist-summary">
      {book && book.sourceFormat !== "Text" && !coverFailed ? <img src={bookCoverUrl(root.id)} alt="" onError={() => setCoverFailed(true)} /> :
        <span className="playlist-icon">{book ? <BookOpen /> : <Layers3 />}</span>}
      <div>
        <div className="eyebrow">{book ? 'READING ORDER' : 'PLAYLIST'}</div>
        <h2>{items.length} {items.length === 1 ? 'episode' : 'episodes'}</h2>
        <p>{items.filter(item=>item.approved).length} finalized</p>
        {book?.prompt && <p className="series-prompt">{book.prompt}</p>}
        {book && <p>{[book.author, book.sourceFormat, pending ? pending + ' in the chapter plan' : ''].filter(Boolean).join(' · ')}</p>}
      </div>
      {book && <button className="button button-secondary" onClick={onPlan}><BookOpen size={15}/> Chapter plan</button>}
    </div>
    {(book || root.contentType === 'Livestream') && <details className="playlist-theme">
      <summary>Thumbnail theme <span>{root.thumbnailTheme ?? 'auto'}</span></summary>
      <ThemePicker value={root.thumbnailTheme ?? 'auto'} onChange={onTheme} disabled={busy}/>
      <p className="art-note">Applies to current and future drafts. Finalized thumbnails and individual overrides stay as they are.</p>
    </details>}
    {!book && <form className="add-episode" onSubmit={add}>
      <input aria-label="Episode title" className="text-input" value={name} maxLength={140} placeholder="Episode title" onChange={e => setName(e.target.value)} />
      <button type="submit" className="button button-primary" disabled={busy || !name.trim()}><Plus size={15}/>Add episode</button>
    </form>}
    {items.length > 0 && <div className="project-toolbar">
      <label className="search-box"><Search size={16}/><input aria-label="Search episodes" placeholder="Find a title or chapter" value={search} onChange={e => setSearch(e.target.value)} /></label>
      <span className="result-count">{visible.length} of {items.length}</span>
    </div>}
    <ol className="playlist-entries">
      {visible.map(item => {
        const title = episodeTitle(item)
        const index = items.indexOf(item)
        const plan = book?.episodes.find(e => e.projectId === item.id)
        return <li key={item.id}>
          <button className="entry-open" aria-label={'Open episode ' + title} onClick={() => open(item)}>
            <span className="entry-number">{String(item.video?.number ?? index + 1).padStart(2,'0')}</span>
            <span><strong>{title}</strong>{item.contentType === 'Livestream' && <span className={'video-status' + (item.approved ? ' finalized' : '')}>{item.approved ? 'Ready to copy' : 'Review'}</span>}<small>{plan?.sections?.join(' · ') || item.content.description || item.brief.summary || item.contentType}</small></span>
            <ChevronRight size={16}/>
          </button>
          <div className="row-actions">
            {item.contentType === 'Livestream' && <button className="icon-button" disabled={busy}
              aria-label={'Refresh video ' + title} title="Refresh video" onClick={() => onRefreshVideo(item.id)}><RefreshCw size={16}/></button>}
            {!item.approved && <><button className="icon-button" aria-label={'Thumbnail for ' + title} title="Thumbnail studio" onClick={() => open(item,'thumbnail')}><ImageIcon size={16}/></button>
            <button className="icon-button" aria-label={'Export ' + title} title="Export" onClick={() => open(item,'export')}><Download size={16}/></button></>}
            <button className="icon-button danger-icon" aria-label={'Delete episode ' + title} title="Delete episode" onClick={() => onDelete(item)}><Trash2 size={15}/></button>
          </div>
        </li>
      })}
    </ol>
    {!visible.length && <p className="art-note">{items.length ? 'No episodes match this search.' : 'Add your first episode above.'}</p>}
  </section>
}
