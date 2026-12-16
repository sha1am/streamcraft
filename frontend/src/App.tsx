import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Clapperboard,
  Copy,
  Download,
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Layers3,
  LoaderCircle,
  MessageSquareText,
  Pencil,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import type { ThumbnailTheme } from './composition'
import { ThemePicker } from './ThemePicker'
import { AccountSettings } from './AccountSettings'
import { RefreshVideo } from './RefreshVideo'
import { ReviewVideo, ReadyVideo } from './VideoReview'
import { api, bookCoverUrl } from './api'
import { publishingWarning, withTopic } from './publishing'
import { EpisodeNavigation, PlaylistWorkspace } from './Playlist'
import { groupPlaylists, matchesEpisode, type Playlist } from './playlists'
import { ArtworkStatus, CoverStudio } from './CoverStudio'
import { useArtwork } from './artwork'
import { drawTitleCard, downloadCard } from './titleCard'
import type { BookEpisodePlan, Brief, ContentType, Project, ProviderSettings, ThumbnailVersion, WorkspaceSection } from './types'

type MainView = 'dashboard' | 'projects' | 'settings'
type SaveStatus = 'saved' | 'saving' | 'error'

const workflow: { id: WorkspaceSection; label: string; icon: typeof FileText }[] = [
  { id: 'brief', label: 'Brief', icon: FileText },
  { id: 'content', label: 'Content', icon: MessageSquareText },
  { id: 'thumbnail', label: 'Thumbnail studio', icon: ImageIcon },
  { id: 'export', label: 'Export', icon: ArrowDownToLine },
]

function relativeTime(timestamp: number) {
  const seconds = Math.max(0, Math.floor(Date.now() / 1000) - timestamp)
  if (seconds < 60) return 'Just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`
  if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`
  return new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' }).format(new Date(timestamp * 1000))
}

function ContentTypeIcon({ type, size = 16 }: { type: ContentType; size?: number }) {
  if (type === 'Livestream') return <Radio size={size} strokeWidth={1.8} />
  if (type === 'Video') return <Film size={size} strokeWidth={1.8} />
  if (type === 'Book Series') return <BookOpen size={size} strokeWidth={1.8} />
  return <Clapperboard size={size} strokeWidth={1.8} />
}

function ProjectMark({ type }: { type: ContentType }) {
  return <span className="project-mark"><ContentTypeIcon type={type} /></span>
}

function App() {
  const [projects, setProjects] = useState<Project[]>([])
  const [activeProject, setActiveProject] = useState<Project | null>(null)
  const [view, setView] = useState<MainView>('dashboard')
  const [section, setSection] = useState<WorkspaceSection>('brief')
  const [settings, setSettings] = useState<ProviderSettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshId, setRefreshId] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [showCreate, setShowCreate] = useState(false)
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved')
  const [notice, setNotice] = useState<{ message: string; kind: 'error' | 'success' | 'info' } | null>(null)
  const [busy, setBusy] = useState('')
  const [search, setSearch] = useState('')
  const savedFingerprint = useRef('')
  const activeRef = useRef<Project | null>(null)
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => { activeRef.current = activeProject }, [activeProject])

  const load = useCallback(async () => {
    try {
      const [loadedProjects, loadedSettings] = await Promise.all([api.listProjects(), api.settings()])
      setProjects(loadedProjects)
      setSettings(loadedSettings)
    } catch (error) {
      setNotice({ message: error instanceof Error ? error.message : 'Could not connect to the Streamcraft API.', kind: 'error' })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let connected = true
    async function initialize() {
      try {
        const [loadedProjects, loadedSettings] = await Promise.all([api.listProjects(), api.settings()])
        if (!connected) return
        setProjects(loadedProjects)
        setSettings(loadedSettings)
        // Resume an interrupted preview after loading a newer frontend bundle.
        const url = new URL(window.location.href)
        const id = url.searchParams.get('refreshVideo')
        if (id) {
          url.searchParams.delete('refreshVideo')
          url.searchParams.delete('build')
          window.history.replaceState(null, '', url)
          const episode = loadedProjects.find(p => p.id === id && p.seriesParentId && p.contentType === 'Livestream')
          if (episode) {
            savedFingerprint.current = JSON.stringify(episode)
            setActiveProject(episode)
            setSection('review')
            setRefreshId(episode.id)
          }
        }
      } catch (error) {
        if (connected) setNotice({ message: error instanceof Error ? error.message : 'Could not connect to the Streamcraft API.', kind: 'error' })
      } finally {
        if (connected) setLoading(false)
      }
    }
    void initialize()
    return () => { connected = false }
  }, [])

  useEffect(() => {
    if (!activeProject) return
    const snapshot = activeProject
    const fingerprint = JSON.stringify(snapshot)
    if (fingerprint === savedFingerprint.current) return
    if (saveTimer.current) clearTimeout(saveTimer.current)
    setSaveStatus('saving')
    saveTimer.current = setTimeout(() => {
      void api.updateProject(snapshot).then((saved) => {
        if (activeRef.current?.id !== saved.id || JSON.stringify(activeRef.current) !== fingerprint) return
        savedFingerprint.current = JSON.stringify(saved)
        setSaveStatus('saved')
        setProjects((items) => sortProjects(items.map((item) => item.id === saved.id ? saved : item)))
        setActiveProject(saved)
      }).catch((error: unknown) => {
        setSaveStatus('error')
        setNotice({ message: error instanceof Error ? error.message : 'Autosave failed. Your edits are still on this screen.', kind: 'error' })
      })
    }, 650)
    return () => { if (saveTimer.current) clearTimeout(saveTimer.current) }
  }, [activeProject])

  function onSaved(saved: Project) {
    setProjects(items => sortProjects(items.map(p => p.id === saved.id ? saved : p)))
    if (activeRef.current?.id !== saved.id) return
    if (saveTimer.current) clearTimeout(saveTimer.current)
    savedFingerprint.current = JSON.stringify(saved)
    setActiveProject(saved)
    setSaveStatus('saved')
    setSection('review')
  }

  function openProject(project: Project, nextSection: WorkspaceSection = project.seriesParentId && project.contentType === 'Livestream' ? 'review' : 'brief') {
    if (project.approved) nextSection = 'review'
    if (activeProject?.id === project.id) {
      setSection(nextSection)
      setView('dashboard')
      return
    }
    if (activeProject && activeProject.id !== project.id && JSON.stringify(activeProject) !== savedFingerprint.current) {
      flushProject(activeProject)
    }
    window.scrollTo(0, 0)
    savedFingerprint.current = JSON.stringify(project)
    setActiveProject(project)
    setSection(nextSection)
    setSaveStatus('saved')
    setView('dashboard')
    setNotice(null)
  }

  function flushProject(project: Project) {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    void api.updateProject(project).then((saved) => {
      setProjects((items) => sortProjects(items.map((item) => item.id === saved.id ? saved : item)))
      if (activeRef.current?.id === project.id) setSaveStatus('saved')
    }).catch((error: unknown) => {
      if (activeRef.current?.id === project.id) setSaveStatus('error')
      setNotice({ message: error instanceof Error ? error.message : 'Save failed while leaving the project. Reopen it and retry.', kind: 'error' })
    })
  }

  function leaveProject(nextView: MainView) {
    if (activeProject && JSON.stringify(activeProject) !== savedFingerprint.current) flushProject(activeProject)
    savedFingerprint.current = ''
    setActiveProject(null)
    setView(nextView)
  }

  async function createProject(name: string, type: ContentType, parentId?: string, thumbnailTheme?: ThumbnailTheme) {
    setBusy('create')
    try {
      const project = await api.createProject(name, type, parentId, thumbnailTheme)
      if (parentId) setProjects(sortProjects(await api.listProjects()))
      else setProjects((items) => sortProjects([project, ...items]))
      setShowCreate(false)
      openProject(project)
    } catch (error) {
      setNotice({ message: error instanceof Error ? error.message : 'Could not create the project.', kind: 'error' })
    } finally {
      setBusy('')
    }
  }

  async function uploadBook(file: File, prompt: string, playlistTitle: string, thumbnailTheme: ThumbnailTheme) {
    setBusy('upload')
    setNotice(null)
    try {
      const project = await api.uploadBookSeries(file, prompt, playlistTitle, thumbnailTheme)
      setShowCreate(false)
      try {
        setProjects(sortProjects(await api.listProjects()))
      } catch {
        setNotice({ message: 'The playlist was saved. Refresh to load its videos.', kind: 'error' })
        return
      }
      openProject(project)
      setNotice({ message: `${project.bookSeries?.episodes.length ?? 0} video drafts created. Open a video to review its title, description and thumbnail.`, kind: 'success' })
    } catch (error) {
      setNotice({ message: error instanceof Error ? error.message : 'Could not process that material.', kind: 'error' })
    } finally {
      setBusy('')
    }
  }

  async function createBookEpisodes() {
    if (!activeProject?.bookSeries || busy) return
    setBusy('episodes')
    setNotice(null)
    if (saveTimer.current) clearTimeout(saveTimer.current)
    try {
      const saved = await api.updateProject(activeProject)
      savedFingerprint.current = JSON.stringify(saved)
      setActiveProject(saved)
      setProjects((items) => sortProjects(items.map((item) => item.id === saved.id ? saved : item)))
      const result = await api.createSeriesEpisodes(saved.id)
      savedFingerprint.current = JSON.stringify(result.series)
      setActiveProject(result.series)
      setProjects(sortProjects(await api.listProjects()))
      setSaveStatus('saved')
      setNotice({ message: `Created ${result.projects.length} livestream ${result.projects.length === 1 ? 'episode' : 'episodes'} with editable titles, descriptions and downloadable thumbnails.`, kind: 'success' })
    } catch (error) {
      setNotice({ message: error instanceof Error ? error.message : 'Could not create those episodes.', kind: 'error' })
    } finally {
      setBusy('')
    }
  }

  function updateProject(nextProject: Project) {
    if (activeRef.current && nextProject.id !== activeRef.current.id) return
    if (nextProject.video) nextProject = withTopic(nextProject, nextProject.brief.topic)
    if (JSON.stringify(nextProject) !== savedFingerprint.current) setSaveStatus('saving')
    else setSaveStatus('saved')
    setActiveProject(nextProject)
    setProjects(items => sortProjects(items.map(item => {
      if (item.id === nextProject.id) return nextProject
      if (item.seriesParentId === nextProject.id && !item.approved && item.video) {
        return { ...item, thumbnailTheme: nextProject.thumbnailTheme }
      }
      return item
    })))
  }

  async function runProjectAction(action: 'package' | 'title' | 'description' | 'comment' | 'agenda' | 'tags' | 'concepts', label: string) {
    if (!activeProject) return
    if (busy) return
    setBusy(label)
    setNotice(null)
    if (saveTimer.current) clearTimeout(saveTimer.current)
    try {
      if (JSON.stringify(activeProject) !== savedFingerprint.current) {
        const saved = await api.updateProject(activeProject)
        savedFingerprint.current = JSON.stringify(saved)
        setSaveStatus('saved')
      }
      const project = action === 'package'
        ? await api.generatePackage(activeProject.id)
        : action === 'concepts'
          ? await api.generateConcepts(activeProject.id)
          : await api.regeneratePackageSection(activeProject.id, action)
      savedFingerprint.current = JSON.stringify(project)
      setActiveProject(project)
      setProjects((items) => sortProjects(items.map((item) => item.id === project.id ? project : item)))
      setSaveStatus('saved')
      setNotice({
        message: action === 'concepts' ? 'Three thumbnail ideas added.' : 'Your suggestions are ready to edit.',
        kind: 'info',
      })
    } catch (error) {
      if (JSON.stringify(activeProject) !== savedFingerprint.current) setSaveStatus('error')
      setNotice({ message: error instanceof Error ? error.message : 'That action could not be completed.', kind: 'error' })
    } finally {
      setBusy('')
    }
  }

  async function generateImage(conceptId: string, refinement: string) {
    if (!activeProject) return
    setBusy('image')
    setNotice(null)
    try {
      const result = await api.generateImage(activeProject.id, conceptId, refinement)
      savedFingerprint.current = JSON.stringify(result.project)
      setActiveProject(result.project)
      setProjects((items) => sortProjects(items.map((item) => item.id === result.project.id ? result.project : item)))
      setSaveStatus('saved')
      setNotice({ message: 'A new image version is ready. Choose it as final when you are happy with it.', kind: 'success' })
    } catch (error) {
      setNotice({ message: error instanceof Error ? error.message : 'Image generation is unavailable.', kind: 'error' })
    } finally {
      setBusy('')
    }
  }

  async function selectThumbnailVersion(versionId: string) {
    if (!activeProject) return
    setBusy('select-version')
    try {
      const project = await api.selectThumbnailVersion(activeProject.id, versionId)
      savedFingerprint.current = JSON.stringify(project)
      setActiveProject(project)
      setProjects((items) => sortProjects(items.map((item) => item.id === project.id ? project : item)))
      setSaveStatus('saved')
      setNotice({ message: 'Final thumbnail updated.', kind: 'success' })
    } catch (error) {
      setNotice({ message: error instanceof Error ? error.message : 'Could not select that thumbnail version.', kind: 'error' })
    } finally {
      setBusy('')
    }
  }

  async function deleteThumbnailVersion(versionId: string) {
    if (!activeProject) return
    if (!window.confirm('Delete this thumbnail version? This cannot be undone.')) return
    setBusy('delete-version')
    try {
      const project = await api.deleteThumbnailVersion(activeProject.id, versionId)
      savedFingerprint.current = JSON.stringify(project)
      setActiveProject(project)
      setProjects((items) => sortProjects(items.map((item) => item.id === project.id ? project : item)))
      setSaveStatus('saved')
      setNotice({ message: 'Thumbnail version deleted.', kind: 'success' })
    } catch (error) {
      setNotice({ message: error instanceof Error ? error.message : 'Could not delete that thumbnail version.', kind: 'error' })
    } finally {
      setBusy('')
    }
  }

  async function renameProject(project: Project) {
    const nextName = window.prompt(project.seriesParentId ? 'Rename episode' : 'Rename project', project.name)?.trim()
    if (!nextName || nextName === project.name) return
    if (Array.from(nextName).length > 140) {
      setNotice({message:'Use a name of up to 140 characters.',kind:'error'})
      return
    }
    const renamed = nextName
    const updated = { ...project, name: renamed, ...(project.bookSeries ? { bookSeries: { ...project.bookSeries, title: renamed } } : {}) }
    try {
      const saved = await api.updateProject(updated.video ? withTopic(updated,renamed) : updated)
      setProjects(sortProjects(await api.listProjects()))
      if (activeProject?.id === saved.id) {
        savedFingerprint.current = JSON.stringify(saved)
        setActiveProject(saved)
      }
      setNotice({ message: 'Project renamed.', kind: 'success' })
    } catch (error) {
      setNotice({ message: error instanceof Error ? error.message : 'Rename failed.', kind: 'error' })
    }
  }

  async function duplicateProject(project: Project) {
    try {
      const copy = await api.duplicateProject(project.id)
      setProjects((items) => sortProjects([copy, ...items]))
      setNotice({ message: project.bookSeries ? 'Copied the book and chapter plan.' : project.isPlaylist ? 'Created an empty playlist of the same type.' : 'Project duplicated.', kind: 'success' })
    } catch (error) {
      setNotice({ message: error instanceof Error ? error.message : 'Could not duplicate the project.', kind: 'error' })
    }
  }

  async function deleteProject(project: Project) {
    const warning = project.bookSeries || project.isPlaylist
      ? `Delete playlist “${project.name}” and all ${projects.filter(item => item.seriesParentId === project.id).length} episodes, including saved artwork${project.bookSeries ? ' and the uploaded book' : ''}?`
      : `Delete “${project.name}”? This also removes its saved brief, copy and concepts.`
    if (!window.confirm(warning)) return
    try {
      await api.deleteProject(project.id)
      setProjects((items) => {
        let next = items.filter((item) => item.id !== project.id && item.seriesParentId !== project.id)
        if (project.seriesParentId) {
          next = next.map((item) => item.id === project.seriesParentId && item.bookSeries ? {
            ...item,
            bookSeries: { ...item.bookSeries, episodes: item.bookSeries.episodes.map((episode) => episode.projectId === project.id ? { ...episode, projectId: null, selected: true } : episode) },
          } : item)
        }
        return sortProjects(next)
      })
      if (project.seriesParentId) setProjects(sortProjects(await api.listProjects()))
      if (activeProject?.id === project.id) { setActiveProject(null); savedFingerprint.current = '' }
      if (activeProject?.bookSeries && project.seriesParentId === activeProject.id) {
        const parent = await api.getProject(activeProject.id)
        savedFingerprint.current = JSON.stringify(parent)
        setActiveProject(parent)
        setProjects(items => sortProjects(items.map(item => item.id === parent.id ? parent : item)))
      }
      setNotice({ message: project.seriesParentId ? 'Episode deleted.' : 'Project deleted.', kind: 'success' })
    } catch (error) {
      setNotice({ message: error instanceof Error ? error.message : 'Could not delete the project.', kind: 'error' })
    }
  }

  async function downloadBundle(project: Project) {
    const contents = JSON.stringify({ exportedAt: new Date().toISOString(), project }, null, 2)
    const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${slug(project.name)}-streamcraft.json`
    anchor.click()
    URL.revokeObjectURL(url)
    setNotice({ message: 'Project bundle downloaded.', kind: 'success' })
  }

  async function downloadThumbnail(version: ThumbnailVersion, mimeType: 'image/png' | 'image/jpeg') {
    try {
      const response = await fetch(version.imageUrlOrStorageKey)
      if (!response.ok) throw new Error('The saved thumbnail file could not be loaded.')
      const imageBlob = await response.blob()
      const imageUrl = URL.createObjectURL(imageBlob)
      const image = new Image()
      image.src = imageUrl
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve()
        image.onerror = () => reject(new Error('The saved thumbnail file is not a readable image.'))
      })
      const canvas = document.createElement('canvas')
      canvas.width = 1280
      canvas.height = 720
      const context = canvas.getContext('2d')
      if (!context) throw new Error('This browser cannot convert the thumbnail to an export file.')
      const scale = Math.min(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight)
      const width = image.naturalWidth * scale
      const height = image.naturalHeight * scale
      context.fillStyle = '#10120e'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height)
      URL.revokeObjectURL(imageUrl)
      const exported = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('The browser could not create the export file.')), mimeType, .94)
      })
      const downloadUrl = URL.createObjectURL(exported)
      const anchor = document.createElement('a')
      anchor.href = downloadUrl
      anchor.download = `${slug(version.id)}-thumbnail.${mimeType === 'image/png' ? 'png' : 'jpg'}`
      anchor.click()
      URL.revokeObjectURL(downloadUrl)
      setNotice({ message: `Thumbnail exported at 1280 × 720 as ${mimeType === 'image/png' ? 'PNG' : 'JPEG'}.`, kind: 'success' })
    } catch (error) {
      setNotice({ message: error instanceof Error ? error.message : 'Could not export the thumbnail.', kind: 'error' })
    }
  }

  async function copyText(text: string, label = 'Text') {
    if (!text.trim()) {
      setNotice({ message: `Add ${label.toLowerCase()} before copying it.`, kind: 'info' })
      return
    }
    try {
      await navigator.clipboard.writeText(text)
      setNotice({ message: `${label} copied to clipboard.`, kind: 'success' })
    } catch {
      setNotice({ message: 'Clipboard access is unavailable in this browser.', kind: 'error' })
    }
  }

  const playlists = groupPlaylists(projects)
  const activePlaylist = playlists.find(list => list.root.id === (activeProject?.seriesParentId || activeProject?.id))
  const term = search.trim().toLowerCase()
  const filteredProjects = playlists.filter(({ root, label, items }) =>
    !term || [root.name, label, root.contentType].some(text => text.toLowerCase().includes(term)) ||
    items.some(item => matchesEpisode(item, term)))

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <button className="brand-lockup" onClick={() => leaveProject('dashboard')} aria-label="Streamcraft dashboard">
          <span className="brand-mark"><Clapperboard size={18} strokeWidth={1.9} /></span>
          <span className="brand-name">streamcraft<span className="brand-period">.</span></span>
        </button>
        <div className="side-label">WORKSPACE</div>
        <nav className="primary-nav" aria-label="Main navigation">
          <button className={`nav-button ${view === 'dashboard' && !activeProject ? 'active' : ''}`} onClick={() => leaveProject('dashboard')}>
            <Layers3 size={17} /> <span>Overview</span>
          </button>
          <button className={`nav-button ${view === 'projects' ? 'active' : ''}`} onClick={() => leaveProject('projects')}>
            <FolderOpen size={17} /> <span>Projects</span><span className="nav-count">{playlists.length || ''}</span>
          </button>
          <button aria-label="Settings" className={`nav-button settings-nav ${view === 'settings' ? 'active' : ''}`} onClick={() => leaveProject('settings')}>
            <Settings2 size={17} /><span>Settings</span>
          </button>
        </nav>
        <div className="sidebar-project-head"><span className="side-label">RECENT PROJECTS</span><button className="icon-button mini" onClick={() => setShowCreate(true)} aria-label="Create a project"><Plus size={15} /></button></div>
        <div className="sidebar-project-list">
          {playlists.slice(0, 6).map(({ root: project }) => (
            <button key={project.id} title={project.name} className={`sidebar-project ${activePlaylist?.root.id === project.id ? 'selected' : ''}`} onClick={() => openProject(project)}>
              <ProjectMark type={project.contentType} /><span className="sidebar-project-name">{project.name || 'Untitled project'}</span>
            </button>
          ))}
          {playlists.length === 0 && <p className="sidebar-empty">Your projects will live here.</p>}
        </div>
        <div className="sidebar-bottom">
          <div className="provider-mini"><span className="provider-dot ready" /><div><b>Livestream thumbnails</b><span>Built-in · PNG / JPEG</span></div></div>
          <div className="sidebar-footnote">A quieter way to make<br />something worth watching.</div>
        </div>
      </aside>

      <main className="main-area">
        {notice && <div className={`notice notice-${notice.kind}`} role="status"><span>{notice.message}</span><button className="notice-close" onClick={() => setNotice(null)} aria-label="Dismiss message"><X size={15} /></button></div>}
        {loading ? <LoadingDashboard /> : activeProject ? (
          <ProjectWorkspace key={activeProject.id + ':' + refreshKey}
            onRefreshVideo={setRefreshId}
            project={activeProject}
            playlist={activePlaylist}
            onAddEpisode={name => void createProject(name, activeProject.contentType, activeProject.id)}
            onDeleteEpisode={episode => void deleteProject(episode)}
            section={section}
            saveStatus={saveStatus}
            busy={busy}
            settings={settings}
            onSection={setSection}
            onBack={() => leaveProject('projects')}
            onRename={() => void renameProject(activeProject)}
            onSaved={onSaved}
            onUpdate={updateProject}
            onAction={runProjectAction}
            onGenerateImage={generateImage}
            onSelectVersion={selectThumbnailVersion}
            onDeleteVersion={deleteThumbnailVersion}
            onCopy={copyText}
            onExport={() => void downloadBundle(activeProject)}
            onDownloadThumbnail={downloadThumbnail}
            onSettings={() => leaveProject('settings')}
            allProjects={projects}
            onCreateEpisodes={createBookEpisodes}
            onOpenEpisode={openProject}
          />
        ) : view === 'settings' ? (
          <SettingsPage playlists={playlists} settings={settings} onRefresh={() => { setLoading(true); void load() }} busy={loading} />
        ) : view === 'projects' ? (
          <ProjectsPage
            projects={filteredProjects}
            search={search}
            onSearch={setSearch}
            onCreate={() => setShowCreate(true)}
            onOpen={openProject}
            onRename={(project) => void renameProject(project)}
            onDuplicate={(project) => void duplicateProject(project)}
            onDelete={(project) => void deleteProject(project)}
          />
        ) : (
          <Dashboard
            projects={playlists}
            onCreate={() => setShowCreate(true)}
            onOpen={openProject}
            onProjects={() => setView('projects')}
            onRename={(project) => void renameProject(project)}
            onDuplicate={(project) => void duplicateProject(project)}
            onDelete={(project) => void deleteProject(project)}
          />
        )}
      </main>
      {refreshId && <RefreshVideo id={refreshId} notes={activePlaylist?.root.bookSeries?.sourceFormat === 'Text'}
        onClose={() => setRefreshId(null)} onApply={draft => {
          setRefreshId(null)
          setRefreshKey(key => key + 1)
          onSaved(draft)
          openProject(draft, 'review')
          setNotice({ message: 'Refreshed this video. Review the draft before finalizing.', kind: 'success' })
        }}/>}
      {showCreate && <CreateProjectModal onClose={() => setShowCreate(false)} onCreate={(name, type, theme) => void createProject(name, type, undefined, theme)} onUploadBook={uploadBook} busy={busy === 'create' || busy === 'upload'} uploading={busy === 'upload'} />}
    </div>
  )
}

function sortProjects(items: Project[]) { return [...items].sort((a, b) => b.updatedAt - a.updatedAt) }
function slug(value: string) { return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project' }

function LoadingDashboard() {
  return <div className="loading-state"><span className="loading-orb"><LoaderCircle size={22} className="spin" /></span><span>Opening your studio…</span></div>
}

function Dashboard({
  projects, onCreate, onOpen, onProjects, onRename, onDuplicate, onDelete,
}: {
  projects: Playlist[]
  onCreate: () => void
  onOpen: (project: Project) => void
  onProjects: () => void
  onRename: (project: Project) => void
  onDuplicate: (project: Project) => void
  onDelete: (project: Project) => void
}) {
  const recent = projects.slice(0, 4)
  return (
    <div className="page dashboard-page">
      <div className="page-topline"><span className="eyebrow">YOUR CREATOR WORKSPACE</span></div>
      <div className="projects-page-heading"><div><h1>Your playlists</h1><p>Each project holds the episodes of one series.</p></div>
        <button className="button button-primary" onClick={onCreate}><Plus size={16} /> New project</button>
      </div>
      <section className="recent-section">
        <div className="section-heading-row"><div><div className="eyebrow">IN PROGRESS</div><h2>Recent projects</h2></div>{projects.length > 0 && <button className="text-button" onClick={onProjects}>View all <ArrowRight size={15} /></button>}</div>
        {recent.length ? <ProjectList featured projects={recent} onOpen={onOpen} onRename={onRename} onDuplicate={onDuplicate} onDelete={onDelete} /> : (
          <div className="empty-projects"><div className="empty-project-icon"><FolderOpen size={20} /></div><div><b>Create your first playlist.</b><p>Upload a book or add your own episodes.</p></div><button className="text-button empty-action" onClick={onCreate}>Create your first project <ArrowRight size={15} /></button></div>
        )}
      </section>
    </div>
  )
}

function ProjectsPage({ projects, search, onSearch, onCreate, onOpen, onRename, onDuplicate, onDelete }: {
  projects: Playlist[]; search: string; onSearch: (value: string) => void; onCreate: () => void; onOpen: (project: Project) => void
  onRename: (project: Project) => void; onDuplicate: (project: Project) => void; onDelete: (project: Project) => void
}) {
  return (
    <div className="page projects-page">
      <div className="page-topline"><span className="eyebrow">WORKSPACE / PROJECTS</span></div>
      <div className="projects-page-heading"><div><h1>Projects</h1><p>Each project is a playlist. Open one to manage its episodes.</p></div><button className="button button-primary" onClick={onCreate}><Plus size={17} /> New project</button></div>
      <div className="project-toolbar"><label className="search-box"><Search size={16} /><input value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Search playlists or episodes" /></label><span className="result-count">{projects.length} {projects.length === 1 ? 'project' : 'projects'}</span></div>
      {projects.length ? <ProjectList projects={projects} onOpen={onOpen} onRename={onRename} onDuplicate={onDuplicate} onDelete={onDelete} /> : (
        <div className="projects-empty"><span className="empty-project-icon"><FolderOpen size={20} /></span><h2>No projects found</h2><p>{search ? 'Try another search.' : 'Upload a book or create a custom playlist.'}</p>{!search && <button className="button button-secondary" onClick={onCreate}><Plus size={16} /> Create a project</button>}</div>
      )}
    </div>
  )
}

function PlaylistCover({ project }: { project: Project }) {
  const [failed, setFailed] = useState(false)
  return failed || project.bookSeries?.sourceFormat === 'Text' ? <ProjectMark type={project.contentType} /> :
    <img className="playlist-cover" src={bookCoverUrl(project.id)} alt="" onError={() => setFailed(true)} />
}

function ProjectList({ featured, projects, onOpen, onRename, onDuplicate, onDelete }: {
  featured?: boolean; projects: Playlist[]; onOpen: (project: Project) => void; onRename: (project: Project) => void; onDuplicate: (project: Project) => void; onDelete: (project: Project) => void
}) {
  return <div className="project-list">
    {projects.map(({ root: project, label, items, updatedAt }) => (
      <div className="project-row" key={project.id}>
        <button className="project-row-main" onClick={() => onOpen(project)}>
          {featured && project.bookSeries ? <PlaylistCover key={project.id} project={project} /> : <ProjectMark type={project.contentType} />}
          <span className="project-row-title"><b>{project.name}</b><small>{label} playlist <span>·</span> Updated {relativeTime(updatedAt)}</small></span>
          <span className="project-row-status"><span className="status-dot ready" />{project.isPlaylist || project.bookSeries ? `${items.length} ${items.length === 1 ? 'episode' : 'episodes'}` : 'Single episode'}</span>
          {featured && <span className="open-playlist">{project.isPlaylist || project.bookSeries ? 'Open playlist' : 'Open episode'} <ArrowRight size={15}/></span>}
          <ChevronRight size={17} className="row-chevron" />
        </button>
        <div className="row-actions">
          <button className="icon-button" onClick={() => onRename(project)} aria-label={`Rename ${project.name}`} title="Rename"><Pencil size={15} /></button>
          <button className="icon-button" onClick={() => onDuplicate(project)} aria-label={`Duplicate ${project.name}`} title={project.bookSeries ? 'Copy chapter plan' : project.isPlaylist ? 'Copy playlist format' : 'Duplicate'}><Copy size={15} /></button>
          <button className="icon-button danger-icon" onClick={() => onDelete(project)} aria-label={`Delete ${project.name}`} title="Delete"><Trash2 size={15} /></button>
        </div>
      </div>
    ))}
  </div>
}

function CreateProjectModal({ onClose, onCreate, onUploadBook, busy, uploading }: { onClose: () => void; onCreate: (name: string, type: ContentType, theme: ThumbnailTheme) => void; onUploadBook: (file: File, prompt: string, playlistTitle: string, thumbnailTheme: ThumbnailTheme) => void; busy: boolean; uploading: boolean }) {
  const [name, setName] = useState('')
  const [type, setType] = useState<ContentType>('Livestream')
  const [theme, setTheme] = useState<ThumbnailTheme>('auto')
  const [mode, setMode] = useState<'project' | 'book'>('book')
  const [prompt, setPrompt] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState('')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!name.trim()) { setError('Give the playlist a name.'); return }
    if (name.trim().length > 140) { setError('Keep the working title under 140 characters.'); return }
    onCreate(name.trim(), type, theme)
  }
  function submitBook(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    if (Array.from(name).length > 140) { setError('Use a playlist title up to 140 characters.'); return }
    if (!file) { setError('Choose a book or notes first.'); return }
    if (file.size > 30 * 1024 * 1024) { setError('Choose a book file that is 30 MB or smaller.'); return }
    if (/\.(txt|md)$/i.test(file.name) && file.size > 200000) { setError('Choose notes up to 200 KB.'); return }
    onUploadBook(file, prompt, name, theme)
  }
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div className="modal-card create-playlist" role="dialog" aria-modal="true" aria-labelledby="create-title">
        <div className="modal-top"><span className="modal-icon"><Plus size={19} /></span><button className="icon-button" onClick={onClose} aria-label="Close dialog"><X size={17} /></button></div>
        <div className="eyebrow">NEW PROJECT</div><h2 id="create-title">Create a playlist</h2>
        <p className="modal-intro">{mode === 'book' ? 'Turn a book or notes into livestreams with titles, descriptions and thumbnails.' : 'Choose a format, then add the episodes in order.'}</p>
        <div className="create-mode-switch">
          <button className={mode === 'book' ? 'active' : ''} onClick={() => { setMode('book'); setError('') }} type="button">Book or notes</button>
          <button className={mode === 'project' ? 'active' : ''} onClick={() => { setMode('project'); setError('') }} type="button">Custom playlist</button>
        </div>
        {(mode === 'book' || type === 'Livestream') && <ThemePicker value={theme} onChange={setTheme} disabled={busy}/>}
        {mode === 'project' ? <form onSubmit={submit}>
          <label className="field-label" htmlFor="project-topic">Playlist name <span>Required</span></label>
          <input id="project-topic" className="text-input" autoFocus placeholder="e.g. Learning Rust" maxLength={140} value={name} onChange={(event) => { setName(event.target.value); setError('') }} />
          <label className="field-label type-field-label">Episode format</label>
          <div className="type-picker">
            {(['Livestream', 'Video', 'Other'] as ContentType[]).map((item) => {
              return <button type="button" key={item} className={`type-choice ${type === item ? 'selected' : ''}`} onClick={() => setType(item)}><ContentTypeIcon type={item} size={17} /><span>{item}</span>{type === item && <Check size={14} />}</button>
            })}
          </div>
          {error && <div className="field-error">{error}</div>}
          <div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button className="button button-primary" type="submit" disabled={busy}>{busy ? <LoaderCircle size={16} className="spin" /> : <Plus size={16} />} Create playlist <ArrowRight size={15} /></button></div>
        </form> : <form onSubmit={submitBook}>
          <label className="field-label" htmlFor="book-upload">Material <span>PDF / EPUB · 30 MB &nbsp; TXT / MD · 200 KB</span></label>
          <label className={`book-upload-drop ${file ? 'has-file' : ''}`} htmlFor="book-upload">
            <span className="book-upload-icon"><BookOpen size={20} /></span>
            <b>{file?.name || 'Choose a file'}</b>
            <small>{file ? `${(file.size / 1024 / 1024).toFixed(1)} MB · ready to process` : 'Use searchable text with headings'}</small>
            <input id="book-upload" type="file" accept=".pdf,.epub,.txt,.md,application/pdf,application/epub+zip" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setError('') }} />
          </label>
          <label className="field-label type-field-label" htmlFor="series-title">Playlist title <span>Optional</span></label>
          <input className="text-input" id="series-title" value={name} onChange={e=>setName(e.target.value)} placeholder="Use the title from the material" />
          <label className="field-label type-field-label" htmlFor="series-prompt">How should the series be split? <span>Optional</span></label>
          <textarea id="series-prompt" className="text-area" rows={3} maxLength={1200} value={prompt} onChange={event=>setPrompt(event.target.value)} placeholder="Start with the preface, then one video per chapter. Keep descriptions short." />
          <div className="book-upload-note"><FileText size={14} /><span>The free planner uses headings and simple rules. Try “skip the intro”, “two chapters per video” or “make five videos”.</span></div>
          {error && <div className="field-error">{error}</div>}
          <div className="modal-actions"><button type="button" className="button button-quiet" onClick={onClose}>Cancel</button><button className="button button-primary" type="submit" disabled={busy || !file}>{uploading ? <LoaderCircle size={16} className="spin" /> : <BookOpen size={16} />} {uploading ? 'Preparing drafts…' : 'Create video drafts'} <ArrowRight size={15} /></button></div>
        </form>}
      </div>
    </div>
  )
}

function ProjectWorkspace({ project, onRefreshVideo, onSaved, playlist, onAddEpisode, onDeleteEpisode, section, saveStatus, busy, settings, onSection, onBack, onRename, onUpdate, onAction, onGenerateImage, onSelectVersion, onDeleteVersion, onCopy, onExport, onDownloadThumbnail, onSettings, allProjects, onCreateEpisodes, onOpenEpisode }: {
  onRefreshVideo: (id: string) => void
  onSaved: (saved: Project) => void; playlist?: Playlist; onAddEpisode: (name: string) => void; onDeleteEpisode: (project: Project) => void
  project: Project; section: WorkspaceSection; saveStatus: SaveStatus; busy: string; settings: ProviderSettings | null
  allProjects: Project[]; onCreateEpisodes: () => Promise<void>; onOpenEpisode: (project: Project, section?: WorkspaceSection) => void
  onSection: (section: WorkspaceSection) => void; onBack: () => void; onRename: () => void; onUpdate: (project: Project) => void
  onAction: (action: 'package' | 'title' | 'description' | 'comment' | 'agenda' | 'tags' | 'concepts', label: string) => Promise<void>
  onGenerateImage: (conceptId: string, refinement: string) => Promise<void>; onSelectVersion: (id: string) => Promise<void>; onDeleteVersion: (id: string) => Promise<void>; onCopy: (text: string, label?: string) => Promise<void>; onExport: () => void; onDownloadThumbnail: (version: ThumbnailVersion, mime: 'image/png' | 'image/jpeg') => Promise<void>; onSettings: () => void
}) {
  const parent = project.seriesParentId && playlist?.root.id === project.seriesParentId ? playlist.root : null
  const book = parent?.bookSeries?.title ?? ''
  const layout = { notes: parent?.bookSeries?.sourceFormat === 'Text', index: playlist?.items.findIndex(p => p.id === project.id) ?? 0 }
  const reviewable = Boolean(parent && project.contentType === 'Livestream')
  const displayName = project.approved ? project.content.selectedTitle : project.name
  const isPlaylist = Boolean(project.bookSeries || project.isPlaylist)
  const [planning, setPlanning] = useState(false)
  const showPlan = Boolean(project.bookSeries && (planning || !playlist?.items.length))
  return (
    <div className="page workspace-page">
      <div className="workspace-breadcrumb"><button onClick={onBack}><ArrowLeft size={15} /> Projects</button>{parent && <><ChevronRight size={14}/><button className="back-playlist" onClick={() => onOpenEpisode(parent)} title={parent.name}>{parent.name}</button></>}<ChevronRight size={14} /><span>{displayName}</span><span className={`save-state save-${saveStatus}`}>{saveStatus === 'saved' ? <><CheckCircle2 size={13} /> Saved</> : saveStatus === 'saving' ? <><LoaderCircle size={13} className="spin" /> Saving</> : <><CircleHelp size={13} /> Save error</>}</span></div>
      <header className="workspace-header"><div className="workspace-title-group"><div className="eyebrow">{isPlaylist ? (playlist?.label ?? project.contentType).toUpperCase() + ' PLAYLIST' : project.contentType.toUpperCase() + ' EPISODE'}</div><h1>{displayName} {!project.approved && <button className="inline-icon-button" onClick={onRename} aria-label={isPlaylist ? "Rename playlist" : "Rename episode"}><Pencil size={16} /></button>}</h1></div>
        <div className="video-actions">
          {reviewable && <button className="button button-secondary" disabled={saveStatus !== 'saved' || Boolean(busy)}
            onClick={() => onRefreshVideo(project.id)}><RefreshCw size={16}/> Refresh video</button>}
          {!isPlaylist && !project.approved && <button className="button button-secondary header-export" onClick={() => onSection('export')}><ArrowDownToLine size={16} /> Export</button>}
        </div>
      </header>
      {parent && playlist && <EpisodeNavigation playlist={playlist} project={project} open={onOpenEpisode} section={section} />}
      {showPlan && Boolean(playlist?.items.length) && <button className="text-button" onClick={() => setPlanning(false)}><ArrowLeft size={15}/> Back to playlist</button>}
      {isPlaylist && playlist && !showPlan ? <PlaylistWorkspace playlist={playlist} onTheme={thumbnailTheme => onUpdate({ ...project, thumbnailTheme })} open={onOpenEpisode} onRefreshVideo={onRefreshVideo} busy={Boolean(busy) || saveStatus !== 'saved'} onPlan={() => setPlanning(true)} onAdd={onAddEpisode} onDelete={onDeleteEpisode} /> :
        project.approved ? <ReadyVideo project={project} onSaved={onSaved} onCopy={onCopy} /> :
        project.bookSeries ? <BookSeriesWorkspace key={project.id} project={project} busy={busy} allProjects={allProjects} onUpdate={onUpdate} onCreateEpisodes={onCreateEpisodes} onOpenEpisode={onOpenEpisode} /> : <>
        <nav className="workflow-nav" aria-label="Project workflow">
          {reviewable && <button className={'workflow-tab ' + (section === 'review' ? 'active' : '')} onClick={() => onSection('review')}><CheckCircle2 size={16}/> Review video</button>}
          {workflow.map(({ id, label, icon: Icon }, index) => <button key={id} className={`workflow-tab ${section === id ? 'active' : ''} ${index < workflow.findIndex((item) => item.id === section) ? 'complete' : ''}`} onClick={() => onSection(id)}><span className="workflow-index">{index < workflow.findIndex((item) => item.id === section) ? <Check size={13} /> : `0${index + 1}`}</span><Icon size={16} /><span>{label}</span><ChevronRight size={13} className="tab-chevron" /></button>)}
        </nav>
        {section === 'review' && <ReviewVideo {...layout} onCopy={onCopy} canGenerate={Boolean(settings?.studioDescription)} onRefresh={()=>onAction('description','description')} project={project} onUpdate={onUpdate} onSaved={onSaved} saved={saveStatus === 'saved' && !busy} onEdit={() => onSection('thumbnail')}><LivestreamCard project={project} book={book} /></ReviewVideo>}
        {section === 'brief' && <BriefSection project={project} onUpdate={onUpdate} onNext={() => onSection('content')} />}
        {section === 'content' && <ContentSection project={project} busy={busy} onUpdate={onUpdate} onAction={onAction} onCopy={onCopy} onNext={() => onSection('thumbnail')} />}
        {section === 'thumbnail' && <ThumbnailSection {...layout} key={project.id} book={book} project={project} busy={busy} settings={settings} onUpdate={onUpdate} onAction={onAction} onGenerateImage={onGenerateImage} onSelectVersion={onSelectVersion} onDeleteVersion={onDeleteVersion} onSettings={onSettings} onNext={() => onSection(reviewable ? 'review' : 'export')} reviewable={reviewable} />}
        {section === 'export' && <ExportSection {...layout} key={project.id} book={book} project={project} settings={settings} onCopy={onCopy} onExport={onExport} onDownloadThumbnail={onDownloadThumbnail} onSettings={onSettings} />}
      </>}
      <div className="workspace-footnote"><span className="footnote-mark">SC</span><span>Your work saves as you go.</span><span className="footnote-spacer" />{isPlaylist ? <button onClick={onBack}>Back to projects</button> : parent ? <button onClick={() => onOpenEpisode(parent)}>Back to playlist</button> : <button onClick={() => onSection('brief')}>Back to brief</button>}<span>·</span><span>Autosave is {saveStatus === 'saved' ? 'up to date' : saveStatus === 'saving' ? 'in progress' : 'paused'}</span></div>
    </div>
  )
}

function BookSeriesWorkspace({ project, busy, allProjects, onUpdate, onCreateEpisodes, onOpenEpisode }: {
  project: Project
  busy: string
  allProjects: Project[]
  onUpdate: (project: Project) => void
  onCreateEpisodes: () => Promise<void>
  onOpenEpisode: (project: Project) => void
}) {
  const [preview, setPreview] = useState<Project['bookSeries']>(null)
  const [scanning, setScanning] = useState(false)
  const [scanError, setScanError] = useState('')
  const series = preview ?? project.bookSeries!
  const locked = Boolean(preview || scanning || busy)

  async function rescan() {
    setScanning(true)
    setScanError('')
    try {
      setPreview(await api.previewSeries(project.id))
    } catch (error) {
      setScanError(error instanceof Error ? error.message : 'Could not reread this book.')
    } finally {
      setScanning(false)
    }
  }

  function applyPreview() {
    if (!preview || !project.bookSeries) return
    const name = preview.title
    const brief = { ...project.brief, topic: preview.title, summary: `Livestream series based on ${preview.title}.` }
    onUpdate({ ...project, name, brief, bookSeries: preview })
    setPreview(null)
  }

  const waiting = series.episodes.filter((episode) => episode.selected && !episode.projectId).length
  const created = series.episodes.filter((episode) => episode.projectId).length
  const allRemainingSelected = series.episodes.every((episode) => episode.projectId || episode.selected)

  function updateEpisode(id: string, changes: Partial<BookEpisodePlan>) {
    onUpdate({ ...project, bookSeries: { ...series, episodes: series.episodes.map((episode) => episode.id === id ? { ...episode, ...changes } : episode) } })
  }

  function addChapter() {
    const number = Math.max(0, ...series.episodes.filter((episode) => episode.kind === 'chapter').map((episode) => episode.number)) + 1
    const episode = { id: crypto.randomUUID(), number, title: `Chapter ${number}: `, kind: 'chapter' as const, contextExcerpt: '', selected: true, projectId: null }
    onUpdate({ ...project, bookSeries: { ...series, episodes: [...series.episodes, episode] } })
  }

  return <section className="content-section book-series-section">
    <div className="section-lead split-lead book-series-lead"><div><div className="eyebrow">BOOK READING / CHAPTER PLAN</div><h2>Turn the book into a livestream series.</h2><p>Start with the preface, then create a livestream for each chapter. You can edit every title before adding episodes to your playlist.</p></div><button className="button button-secondary" disabled={locked} onClick={addChapter}><Plus size={15} /> Add a missed chapter</button></div>
    <div className="book-source-bar"><span className="book-source-icon"><BookOpen size={19} /></span><div className="book-source-main"><div className="eyebrow">SOURCE BOOK</div><b>{series.title}</b><span>{series.author ? `by ${series.author} · ` : ''}{series.sourceFilename} · {series.sourceFormat}</span></div><div className="book-series-counts"><div><b>{series.episodes.length}</b><span>episodes</span></div><div><b>{created}</b><span>created</span></div></div></div>
    {created === 0 && <div className="rescan-bar">
      {preview ? <>
        <span role="status">Review the new plan below. Applying it replaces the book title, draft titles and selections.</span>
        <button className="text-button" onClick={() => setPreview(null)}>Cancel</button>
        <button className="button button-primary" onClick={applyPreview}>Use this plan</button>
      </> : <>
        <span>Missing or incorrect chapters? Preview a fresh list from the saved book.</span>
        <button className="text-button" disabled={locked} onClick={() => void rescan()}>
          {scanning ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />}
          {scanning ? 'Reading book…' : 'Rescan book'}
        </button>
      </>}
      {scanError && <span className="rescan-error" role="alert">{scanError}</span>}
    </div>}
    <div className="episode-planner-heading">
      <div><div className="eyebrow">{preview ? 'PREVIEW' : 'EPISODE PLAN'}</div>
        <h3>{preview ? `${series.episodes.length} livestreams` : waiting ? `${waiting} ready to create` : created === series.episodes.length ? 'All episodes are in the playlist' : 'Select episodes to create'}</h3>
      </div>
      {!preview && <button className="text-button" onClick={() => onUpdate({ ...project, bookSeries: { ...series, episodes: series.episodes.map((episode) => ({ ...episode, selected: episode.projectId ? episode.selected : !allRemainingSelected })) } })} disabled={locked || created === series.episodes.length}>{allRemainingSelected ? 'Clear remaining' : 'Select all remaining'}</button>}
    </div>
    <div className="episode-list">{series.episodes.map((episode, index) => {
      const linkedProject = episode.projectId ? allProjects.find((item) => item.id === episode.projectId) : undefined
      const isCreated = Boolean(episode.projectId)
      return <article className={`episode-row ${episode.selected ? 'is-selected' : ''} ${isCreated ? 'is-created' : ''}`} key={episode.id}>
        <label className="episode-checkbox" aria-label={`${episode.selected ? 'Deselect' : 'Select'} ${episode.title}`}><input type="checkbox" checked={episode.selected} disabled={locked || isCreated} onChange={(event) => updateEpisode(episode.id, { selected: event.target.checked })} /><span className="custom-check">{episode.selected && <Check size={12} />}</span></label>
        <div className="episode-index">{String(linkedProject?.video?.number ?? index+1).padStart(2, '0')}</div>
        <div className="episode-detail"><div className="episode-topline"><span className={`episode-kind ${episode.kind}`}>{episode.kind === 'intro' ? 'PREFACE / INTRODUCTION' : `CHAPTER ${episode.number}`}</span>{isCreated && <span className="episode-created-label"><CheckCircle2 size={12} /> IN PLAYLIST</span>}</div><input className="episode-title-input" maxLength={140} placeholder="Enter a title" aria-label={`Episode ${index + 1} title`} value={linkedProject?.brief.topic ?? episode.title} disabled={locked || isCreated} onChange={(event) => updateEpisode(episode.id, { title: event.target.value })} />{episode.sections?.length ? <p className="episode-context">{episode.sections.join(" · ")}</p> : episode.contextExcerpt ? <p className="episode-context">{episode.contextExcerpt.slice(0, 260)}{episode.contextExcerpt.length > 260 ? '…' : ''}</p> : <p className="episode-context episode-no-context">Add notes in the livestream brief after adding the episode.</p>}</div>
        <div className="episode-row-action">{linkedProject ? <button className="button button-secondary episode-open" onClick={() => onOpenEpisode(linkedProject)}><Pencil size={14} /> Open episode <ArrowRight size={14} /></button> : <span className="episode-draft-label">{episode.selected ? 'Included' : 'Skipped'}</span>}</div>
      </article>
    })}</div>
    {!preview && <div className="episode-plan-footer"><div className="episode-footer-note"><CheckCircle2 size={15} /><span>Titles can be edited here. Copy and thumbnail directions are ready to refine inside each episode.</span></div><button className="button button-primary" disabled={locked || waiting === 0} onClick={() => void onCreateEpisodes()}>{busy === 'episodes' ? <LoaderCircle size={16} className="spin" /> : <Radio size={16} />}{busy === 'episodes' ? 'Adding episodes…' : `Add ${waiting} ${waiting === 1 ? 'episode' : 'episodes'} to playlist`}<ArrowRight size={15} /></button></div>}
  </section>
}

function BriefSection({ project, onUpdate, onNext }: { project: Project; onUpdate: (project: Project) => void; onNext: () => void }) {
  const live = project.contentType === 'Livestream'
  const topic = project.brief.topic.trim().replace(/\.$/, '')
  const introTitle = topic + ' | Preface and Intro'
  function updateField(field: keyof Brief, value: string) {
    const brief = { ...project.brief, [field]: value }
    onUpdate({ ...project, brief, ...(field === 'topic' && value.trim() ? { name: value } : {}) })
  }
  return (
    <section className="content-section brief-section">
      <div className="section-lead"><div className="eyebrow">01 / THE IDEA</div><h2>{live ? 'Plan your livestream.' : 'Start with the story.'}</h2><p>{live ? 'Start with the topic. Add your notes below if you have them.' : 'Capture the part you know. Leave the rest open for later.'}</p></div>
      <div className="form-layout">
        <div className="form-main">
          <label className="field-label" htmlFor="brief-topic">Working title or topic <span>Required</span></label>
          <input id="brief-topic" className="text-input text-input-large" value={project.brief.topic} maxLength={140} placeholder="What are you making?" onChange={(event) => updateField('topic', event.target.value)} />
          {live && !project.seriesParentId && topic && !topic.includes('|') && !/preface/i.test(topic) && introTitle.length <= 140 &&
            <button type="button" className="text-button" onClick={() => updateField('topic', introTitle)}>
              <BookOpen size={14} /> Add “| Preface and Intro”
            </button>}
          <label className="field-label field-spaced" htmlFor="brief-summary">The short version <span>Optional</span></label>
          <textarea id="brief-summary" className="text-area" rows={4} maxLength={3000} value={project.brief.summary} placeholder={live ? "What are you reading or working on today?" : "What’s the core idea?"} onChange={(event) => updateField('summary', event.target.value)} />
          <div className="char-count">{project.brief.summary.length} / 3,000</div>
          <label className="field-label field-spaced" htmlFor="brief-points">Talking points or agenda <span>Optional</span></label>
          <textarea id="brief-points" className="text-area" rows={4} maxLength={3000} value={project.brief.talkingPoints} placeholder="One section or topic per line" onChange={(event) => updateField('talkingPoints', event.target.value)} />
          <div className={live ? undefined : 'form-two-columns'}>
            {!live && <div><label className="field-label field-spaced" htmlFor="brief-audience">Who is it for? <span>Optional</span></label><input id="brief-audience" className="text-input" value={project.brief.audience} placeholder="e.g. First-time camera buyers" onChange={(event) => updateField('audience', event.target.value)} /></div>}
            <div><label className="field-label field-spaced" htmlFor="brief-tone">Tone <span>Optional</span></label><input id="brief-tone" className="text-input" value={project.brief.tone} placeholder="e.g. Curious, grounded, playful" onChange={(event) => updateField('tone', event.target.value)} /></div>
          </div>
          <label className="field-label field-spaced" htmlFor="brief-keywords">Words or phrases to keep in mind <span>Optional</span></label>
          <input id="brief-keywords" className="text-input" value={project.brief.keywords} placeholder="Separate a few phrases with commas" onChange={(event) => updateField('keywords', event.target.value)} />
          <label className="field-label field-spaced" htmlFor="brief-links">Reference links <span>Optional</span></label>
          <textarea id="brief-links" className="text-area" rows={2} value={project.brief.referenceLinks} placeholder="Paste URLs that help explain the idea" onChange={(event) => updateField('referenceLinks', event.target.value)} />
        </div>
        <aside className="brief-aside"><div className="aside-card aside-guidance"><div className="aside-icon"><Sparkles size={16} /></div><div className="eyebrow">A NOTE FOR LATER</div><b>{live ? 'Keep the title simple.' : 'Start with one idea.'}</b><p>{live ? 'The playlist title and video number appear automatically. Add more context.' : 'Focus on the main point you want to cover.'}</p></div><div className="aside-facts"><div><span>CONTENT TYPE</span><b>{project.contentType}</b></div><div><span>CREATED</span><b>{new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(project.createdAt * 1000))}</b></div></div></aside>
      </div>
      <SectionFooter label="Next: content package" onNext={onNext} />
    </section>
  )
}

function ContentSection({ project, busy, onUpdate, onAction, onCopy, onNext }: {
  project: Project; busy: string; onUpdate: (project: Project) => void
  onAction: (action: 'package' | 'title' | 'description' | 'comment' | 'agenda' | 'tags' | 'concepts', label: string) => Promise<void>
  onCopy: (text: string, label?: string) => Promise<void>; onNext: () => void
}) {
  const content = project.content
  const live = project.contentType === 'Livestream'
  const showComment = !live || Boolean(content.pinnedComment)
  function setContent(field: keyof typeof content, value: string | string[]) { onUpdate({ ...project, content: { ...content, [field]: value } }) }
  return (
    <section className="content-section package-section">
      <div className="section-lead split-lead"><div><div className="eyebrow">02 / THE PACKAGE</div><h2>{live ? 'Livestream details' : 'Give the idea its words.'}</h2><p>{live ? 'Edit your topic, description and agenda.' : 'Shape a title and supporting copy that sound like you.'}</p></div><button className="button button-secondary" onClick={() => void onAction('package', 'package')} disabled={busy === 'package'}>{busy === 'package' ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />} Generate suggestions</button></div>
      {project.video ? <div className="package-card">
        <label className="field-label" htmlFor="content-topic">Video topic</label>
        <input id="content-topic" className="text-input" value={project.brief.topic} onChange={e=>onUpdate(withTopic(project,e.target.value))}/>
        <p className="video-title">{content.selectedTitle}</p>
        {publishingWarning(content.selectedTitle) && <p role="alert" className="art-error">{publishingWarning(content.selectedTitle)}</p>}
        <button className="text-button" onClick={()=>onCopy(content.selectedTitle,'Title')}><Copy size={14}/> Copy title</button>
      </div> : <><div className="provider-note"><Sparkles size={14} /><span>{live ? 'Your title comes first. Choose an option with | for extra context.' : 'Rule-based suggestions from your brief'}</span></div>
      <div className="package-card">
        <div className="package-card-head"><div><div className="eyebrow">01 / TITLE IDEAS</div><h3>Choose a title.</h3></div><button className="text-button" onClick={() => void onAction('title', 'title')} disabled={busy === 'title'}>{busy === 'title' ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={14} />} Regenerate</button></div>
        <div className="title-ideas">
          {content.titleIdeas.length ? content.titleIdeas.map((idea, index) => <button key={`${idea}-${index}`} className={`title-idea ${content.selectedTitle === idea ? 'selected' : ''}`} onClick={() => { setContent('selectedTitle', idea) }}><span className="radio-indicator">{content.selectedTitle === idea && <span />}</span><span>{idea}</span>{content.selectedTitle === idea && <span className="recommended-mark"><Check size={13} /> PICKED</span>}</button>) : <div className="section-empty"><p>Use your working title or add a detail after it.</p><button className="text-button" onClick={() => void onAction('package', 'package')}><Sparkles size={14} /> Generate a first pass</button></div>}
        </div>
        <label className="field-label field-spaced" htmlFor="selected-title">Selected title <span>Editable</span></label><div className="input-with-action"><input id="selected-title" className="text-input" value={content.selectedTitle} placeholder="Select a title idea or write your own" onChange={(event) => setContent('selectedTitle', event.target.value)} /><button className="icon-button" onClick={() => void onCopy(content.selectedTitle, 'Title')} aria-label="Copy selected title"><Copy size={15} /></button></div>
      </div></>}
      <div className="package-card copy-card">
        <div className="package-card-head"><div><div className="eyebrow">02 / DESCRIPTION</div><h3>Set the context.</h3></div><div className="card-actions"><button className="text-button" onClick={() => void onAction('description', 'description')} disabled={busy === 'description'}>{busy === 'description' ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={14} />} Regenerate</button><button className="icon-button" onClick={() => void onCopy(content.description, 'Description')} aria-label="Copy description"><Copy size={15} /></button></div></div>
        <textarea className="text-area content-copy-area" rows={7} value={content.description} placeholder="A concise, natural description will appear here. You can edit every line." onChange={(event) => setContent('description', event.target.value)} />
      </div>
      <div className={showComment ? 'package-grid' : undefined}>
        {showComment && <div className="package-card"><div className="package-card-head"><div><div className="eyebrow">03 / PINNED COMMENT</div><h3>Optional comment.</h3></div><div className="card-actions">{!live && <button className="text-button" onClick={() => void onAction('comment', 'comment')} disabled={busy === 'comment'}>{busy === 'comment' ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={14} />} Regenerate</button>}<button className="icon-button" onClick={() => void onCopy(content.pinnedComment, 'Pinned comment')} aria-label="Copy pinned comment"><Copy size={15} /></button></div></div><textarea className="text-area" rows={4} value={content.pinnedComment} placeholder="Add a note to pin" onChange={(event) => setContent('pinnedComment', event.target.value)} /></div>}
        <div className="package-card"><div className="package-card-head"><div><div className="eyebrow">{showComment ? '04' : '03'} / {live ? 'AGENDA' : 'CHAPTER OUTLINE'}</div><h3>{live ? 'Session notes' : 'Chapter outline'}</h3></div><button className="text-button" onClick={() => void onAction('agenda', 'agenda')} disabled={busy === 'agenda'}>{busy === 'agenda' ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={14} />} Regenerate</button></div><textarea className="text-area" rows={4} value={content.agendaOrChapters} placeholder="Optional agenda or chapter outline" onChange={(event) => setContent('agendaOrChapters', event.target.value)} /></div>
      </div>
      <div className="tags-card"><div><div className="eyebrow">{showComment ? '05' : '04'} / KEYWORDS</div><h3>Useful search terms.</h3></div><div className="tag-content"><input className="tag-input" aria-label="Editable keywords, separated by commas" value={content.tags.join(', ')} placeholder="Add keywords, separated by commas" onChange={(event) => setContent('tags', event.target.value.split(',').map((tag) => tag.trim()).filter(Boolean))} /><div className="tag-actions"><button className="text-button" onClick={() => void onAction('tags', 'tags')} disabled={busy === 'tags'}>{busy === 'tags' ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />} Refresh</button><button className="icon-button" onClick={() => void onCopy(content.tags.join(', '), 'Tags')} aria-label="Copy tags"><Copy size={14} /></button></div></div></div>
      <SectionFooter label="Next: thumbnail studio" onNext={onNext} />
    </section>
  )
}

function LivestreamCard({ project, book }: { project: Project; book: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const title = project.content.selectedTitle.trim() || project.brief.topic.trim() || project.name
  const style = (project.concepts.find(item => item.id === project.selectedConceptId) ?? project.concepts[0])?.name ?? 'Title card'
  const [error, setError] = useState('')
  useEffect(() => {
    if (canvas.current) drawTitleCard(canvas.current, title, book, style)
  }, [title, book, style])

  async function download(format: 'png' | 'jpeg') {
    if (!canvas.current) return
    try {
      await downloadCard(canvas.current, title, format)
      setError('')
    } catch {
      setError('Could not download this image. Try another browser.')
    }
  }
  return <>
    <canvas className="livestream-card" width={1280} height={720} ref={canvas} aria-label={title} role="img" />
    <div className="export-download-actions">
      <button className="button button-secondary" onClick={() => download('png')}><Download size={15} /> Download PNG</button>
      <button className="button button-secondary" onClick={() => download('jpeg')}><Download size={15} /> Download JPEG</button>
    </div>
    {error && <p role="alert">{error}</p>}
  </>
}

function ThumbnailSection({ index, notes, reviewable, book, project, busy, settings, onUpdate, onAction, onGenerateImage, onSelectVersion, onDeleteVersion, onSettings, onNext }: {
  reviewable: boolean; index: number; notes: boolean; book: string; project: Project; busy: string; settings: ProviderSettings | null; onUpdate: (project: Project) => void
  onAction: (action: 'package' | 'title' | 'description' | 'comment' | 'agenda' | 'tags' | 'concepts', label: string) => Promise<void>
  onGenerateImage: (conceptId: string, refinement: string) => Promise<void>; onSelectVersion: (id: string) => Promise<void>; onDeleteVersion: (id: string) => Promise<void>; onSettings: () => void; onNext: () => void
}) {
  const live = project.contentType === 'Livestream'
  const art = useArtwork(project, live)
  const useCover = live && art.useCover
  function chooseLayout(enabled: boolean) {
    art.adjust({ layout: enabled ? 'cover' : 'cards' })
  }
  const hasCards = live && project.concepts.some(item => item.name === 'Title card')
  const selected = project.concepts.find((concept) => concept.id === project.selectedConceptId) || project.concepts[0]
  const previewCard = live && ['Title card', 'Notebook', 'Index tab'].includes(selected?.name)
  const selectedIndex = Math.max(0, project.concepts.findIndex((concept) => concept.id === selected?.id))
  const [promptOpen, setPromptOpen] = useState(false)
  if (live && (!art.files || art.error)) return <ArtworkStatus art={art} />
  function selectConcept(id: string) { onUpdate({ ...project, selectedConceptId: id }) }
  return (
    <section className="content-section thumbnail-section">
      <div className="section-lead split-lead"><div><div className="eyebrow">03 / THUMBNAIL STUDIO</div><h2>{live ? 'Livestream thumbnail' : 'Find the visual idea.'}</h2><p>{live ? 'Choose a layout for your stream. Download a 1280 × 720 PNG or JPEG.' : 'Start with a direction. Keep the frame simple, clear, and compelling.'}</p></div>{!project.video && !hasCards && !useCover && <button className="button button-secondary" onClick={() => void onAction('concepts', 'concepts')} disabled={busy === 'concepts'}>{busy === 'concepts' ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />} {live ? 'Create title cards' : project.concepts.length ? 'Explore 3 more directions' : 'Generate directions'}</button>}</div>
      {live && <div className="art-switch" role="group" aria-label="Thumbnail layout">
        <button aria-pressed={useCover} onClick={() => chooseLayout(true)}>Cover &amp; portrait</button>
        <button aria-pressed={!useCover} onClick={() => chooseLayout(false)}>{project.video ? 'Text only' : 'Title cards'}</button>
      </div>}
      {live && <ArtworkStatus art={art} />}
      {useCover || project.video ? <CoverStudio index={index} canGenerate={settings?.studioArtwork} notes={notes} project={project} art={art} edit /> : <>
      {!live && <div className="provider-note">These concepts are prompts for image generation.</div>}
      {selected ? <div className="thumbnail-workspace">
        <div className="thumbnail-main-column">
          <div className="thumbnail-preview-head"><div><span className="eyebrow">DIRECTION PREVIEW</span><h3>{selected.name}</h3></div><span className="aspect-label">16:9 <span>·</span> {previewCard ? '1280 × 720' : 'SKETCH'}</span></div>
          {previewCard ? <LivestreamCard project={project} book={book} /> : <>
            <ConceptArtwork concept={selected} index={selectedIndex} />
            <div className="sketch-caption"><span><span className="sketch-caption-dot" /> Layout sketch only</span><span>This is not an image export</span></div>
          </>}
          <div className="concept-explanation"><div className="eyebrow">WHY IT COULD WORK</div><p>{selected.promise}</p></div>
          <div className="thumbnail-checks"><div className="eyebrow">FRAME GUIDANCE</div><div className="guidance-row"><span><CheckCircle2 size={15} /> 16:9 target frame</span><span><CheckCircle2 size={15} /> One main focal point</span><span><CheckCircle2 size={15} /> Short text suggestion</span></div><p>These are prompt-level reminders. No image has been measured or checked.</p></div>
        </div>
        <aside className="thumbnail-side-column">
          <div className="directions-head"><div><div className="eyebrow">VISUAL DIRECTIONS</div><h3>{project.concepts.length} saved</h3></div><span className="directions-count">{String(project.concepts.length).padStart(2, '0')}</span></div>
          <div className="direction-list">{project.concepts.map((concept, index) => <button className={`direction-card ${selected.id === concept.id ? 'active' : ''}`} key={concept.id} onClick={() => selectConcept(concept.id)}>
            <span className={`direction-thumb art-style-${index % 3}`}><span className="direction-thumb-light" /><span className="direction-thumb-orb" /><span className="direction-thumb-object" /><span className="direction-thumb-title">{concept.suggestedText}</span><span className="direction-thumb-index">0{index + 1}</span></span>
            <span className="direction-meta"><span><b>{concept.name}</b><small>Distinct visual approach</small></span>{selected.id === concept.id ? <span className="selected-check"><Check size={14} /></span> : <ChevronRight size={15} />}</span>
          </button>)}</div>
          <div className="direction-detail"><div className="eyebrow">THE COMPOSITION</div><p>{selected.composition}</p><div className="detail-divider" /><div className="detail-label">MAIN SUBJECT</div><p>{selected.mainSubject}</p><div className="detail-divider" /><div className="detail-label">LIGHT & COLOR</div><p>{selected.lightingColor}</p><button className="text-button prompt-toggle" onClick={() => setPromptOpen(!promptOpen)}>{promptOpen ? 'Hide full prompt' : 'View full prompt'} <ChevronDown size={14} className={promptOpen ? 'rotate' : ''} /></button>{promptOpen && <div className="prompt-box">{selected.generationPrompt}</div>}</div>
        </aside>
      </div> : <div className="concept-empty"><div className="concept-empty-art"><div className="empty-art-ring" /><div className="empty-art-block" /><span>VISUAL<br />DIRECTION</span></div><div className="concept-empty-copy"><div className="eyebrow">A GOOD FRAME STARTS WITH ONE IDEA</div><h3>Choose a visual anchor.</h3><p>Generate three deliberately different directions: a hero object, a scene, and a visual contrast. Pick one to explore in detail.</p><button className="button button-primary" onClick={() => void onAction('concepts', 'concepts')} disabled={busy === 'concepts'}>{busy === 'concepts' ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />} Generate 3 directions <ArrowRight size={15} /></button></div></div>}
      {(!live || settings?.imageProviderConfigured) && <div className="image-provider-callout"><div className="provider-callout-icon"><ImageIcon size={18} /></div><div className="provider-callout-copy"><div className="provider-callout-title">Image generation needs a server provider.</div><p>{settings?.imageProviderMessage || 'No image generation adapter is connected on this server.'}</p>{settings?.missingEnvironmentVariables.length ? <div className="env-tags">{settings.missingEnvironmentVariables.map((name) => <code key={name}>{name}</code>)}</div> : null}</div><button className="text-button" onClick={onSettings}>Provider setup <ArrowUpRight size={14} /></button></div>}
      {project.versions.length > 0 && <div className="version-review"><div className="version-review-head"><div><div className="eyebrow">GENERATED VERSIONS</div><h3>Compare and choose a final.</h3></div><span>{String(project.versions.length).padStart(2, '0')} saved</span></div><div className="version-grid">{project.versions.map((version, index) => <article className={`version-card ${project.selectedThumbnailVersionId === version.id ? 'is-final' : ''}`} key={version.id}><div className="version-image"><img src={version.imageUrlOrStorageKey} alt={`Thumbnail version ${index + 1}`} /><span>V{String(index + 1).padStart(2, '0')}</span></div><div className="version-card-footer"><div><b>{project.concepts.find((concept) => concept.id === version.conceptId)?.name || 'Thumbnail direction'}</b><small>{relativeTime(version.createdAt)}</small></div><div className="version-actions"><button className={`text-button ${project.selectedThumbnailVersionId === version.id ? 'final-tag' : ''}`} onClick={() => void onSelectVersion(version.id)} disabled={busy === 'select-version'}>{project.selectedThumbnailVersionId === version.id ? <><Check size={13} /> Final</> : 'Set as final'}</button><button className="icon-button danger-icon" onClick={() => void onDeleteVersion(version.id)} aria-label={`Delete thumbnail version ${index + 1}`} title="Delete version"><Trash2 size={13} /></button></div></div><details className="version-prompt"><summary>Prompt & settings</summary><p>{version.prompt}</p><code>{version.generationSettings}</code></details></article>)}</div></div>}
      {(!live || settings?.imageProviderConfigured) && <div className="refinement-card"><div className="refinement-copy"><div className="eyebrow">REFINE THE DIRECTION</div><h3>What would you change?</h3><p>Your instruction is saved with the project and ready for the provider adapter.</p></div><textarea className="text-area refinement-input" rows={2} value={project.refinementInstruction} placeholder="Make the object larger, simplify the background, shift the light warmer…" onChange={(event) => onUpdate({ ...project, refinementInstruction: event.target.value })} /><div className="refinement-actions"><span><CircleHelp size={14} /> Refinement text is saved; generation is not available yet.</span><button className="button button-disabled" onClick={() => void onGenerateImage(selected.id, project.refinementInstruction)} disabled={!settings?.imageProviderConfigured || busy === 'image'} title="Connect a server-side image provider in Settings to generate an image.">{busy === 'image' ? <LoaderCircle size={15} className="spin" /> : <Sparkles size={15} />} Generate image <span className="required-label">Provider required</span></button></div></div>}
      </>}
      <SectionFooter label={reviewable ? "Review video" : "Next: export"} onNext={onNext} />
    </section>
  )
}

function ConceptArtwork({ concept, index }: { concept: Project['concepts'][number]; index: number }) {
  return <div className={`art-canvas concept-canvas art-style-${index % 3}`}>
    <div className="art-overline">VISUAL STUDY / 0{index + 1}</div><div className="art-scene-grid" /><div className="art-sphere" />
    <div className="art-object"><div className="object-screen"><span className="object-screen-dot" /><span className="object-screen-line" /></div><div className="object-rim" /></div>
    <div className="art-copy-block"><span>{concept.suggestedText.split(' ').slice(0, 2).join(' ')}</span><b>{concept.suggestedText.split(' ').slice(2).join(' ') || concept.name}</b></div>
    <div className="art-corner">{concept.name.toUpperCase()}</div>
  </div>
}

function ExportSection({ index, notes, book, project, settings, onCopy, onExport, onDownloadThumbnail, onSettings }: {
  index: number; notes: boolean; book: string; project: Project; settings: ProviderSettings | null; onCopy: (text: string, label?: string) => Promise<void>; onExport: () => void; onDownloadThumbnail: (version: ThumbnailVersion, mime: 'image/png' | 'image/jpeg') => Promise<void>; onSettings: () => void
}) {
  const finalVersion = project.versions.find((version) => version.id === project.selectedThumbnailVersionId)
  const useCard = project.contentType === 'Livestream' && !finalVersion
  const art = useArtwork(project, useCard)
  if (useCard && (!art.files || art.error)) return <ArtworkStatus art={art} />
  const useCover = useCard && art.useCover
  return (
    <section className="content-section export-section">
      <div className="section-lead"><div className="eyebrow">04 / EXPORT</div><h2>Ready when you are.</h2><p>Copy your finished words or download a bundle to keep the whole brief together.</p></div>
      <div className="export-layout">
        <div className="export-main">
          {useCard ? <div className="export-card final-thumbnail-card">
            <div className="export-card-head">
              <div><div className="eyebrow">LIVESTREAM THUMBNAIL</div><h3>{useCover ? 'Cover & portrait' : 'Title card'}</h3></div>
              <span className="export-status ready">1280 × 720</span>
            </div>
            {useCover || project.video ? <CoverStudio index={index} notes={notes} project={project} art={art} /> : <LivestreamCard project={project} book={book} />}
          </div> : <div className="export-card final-thumbnail-card"><div className="export-card-head"><div><div className="eyebrow">FINAL THUMBNAIL</div><h3>{finalVersion ? 'Selected thumbnail' : 'No final image yet'}</h3></div><span className={`export-status ${finalVersion ? 'ready' : ''}`}><span className="status-dot" />{finalVersion ? 'Selected' : 'Waiting for provider'}</span></div>{finalVersion ? <div className="final-image-preview"><img src={finalVersion.imageUrlOrStorageKey} alt="Selected final thumbnail" /></div> : <div className="export-image-empty"><ImageIcon size={22} /><span>Your selected image will appear here.</span><button className="text-button" onClick={onSettings}>Set up image generation <ArrowRight size={14} /></button></div>}<div className="export-download-actions"><button className="button button-secondary" disabled={!finalVersion} title={!finalVersion ? 'Generate and select a thumbnail after connecting a provider.' : 'Download as PNG'} onClick={() => { if (finalVersion) void onDownloadThumbnail(finalVersion, 'image/png') }}><Download size={15} /> Download PNG</button><button className="button button-secondary" disabled={!finalVersion} title={!finalVersion ? 'Generate and select a thumbnail after connecting a provider.' : 'Download as JPEG'} onClick={() => { if (finalVersion) void onDownloadThumbnail(finalVersion, 'image/jpeg') }}><Download size={15} /> Download JPEG</button></div><p className="export-size-note">Exports are 1280 × 720. Non-16:9 images are fitted with a dark margin.</p></div>}
          <div className="export-card copy-export-card"><div className="eyebrow">PUBLISHING COPY</div><h3>Take the words with you.</h3><div className="export-copy-row"><div><span>SELECTED TITLE</span><b>{project.content.selectedTitle || 'No title selected'}</b></div><button className="icon-button" onClick={() => void onCopy(project.content.selectedTitle, 'Title')} aria-label="Copy title"><Copy size={15} /></button></div><div className="export-copy-row"><div><span>DESCRIPTION</span><b className="export-description">{project.content.description ? `${project.content.description.slice(0, 155)}${project.content.description.length > 155 ? '…' : ''}` : 'No description yet'}</b></div><button className="icon-button" onClick={() => void onCopy(project.content.description, 'Description')} aria-label="Copy description"><Copy size={15} /></button></div>{project.content.pinnedComment && <div className="export-copy-row"><div><span>PINNED COMMENT</span><b className="export-description">{project.content.pinnedComment || 'No pinned comment yet'}</b></div><button className="icon-button" onClick={() => void onCopy(project.content.pinnedComment, 'Pinned comment')} aria-label="Copy pinned comment"><Copy size={15} /></button></div>}</div>
        </div>
        <aside className="export-aside"><div className="export-bundle-card"><span className="bundle-icon"><FileText size={20} /></span><div className="eyebrow">YOUR PROJECT, IN ONE FILE</div><h3>Take the whole brief.</h3><p>Download your brief, copy, visual directions, and prompts as a JSON project bundle.</p><button className="button button-primary" onClick={onExport}><Download size={16} /> Download project bundle</button><small>Download your image separately.</small></div>{!useCard && <div className="export-status-card"><div className="eyebrow">IMAGE PROVIDER</div><div className="provider-status-line"><span className={`provider-dot ${settings?.imageProviderConfigured ? 'ready' : ''}`} /><b>{settings?.imageProviderConfigured ? 'Connected' : 'Setup needed'}</b></div><p>{settings?.imageProviderConfigured ? settings.imageProviderMessage : 'PNG and JPEG export unlock after an image provider adapter is connected.'}</p><button className="text-button" onClick={onSettings}>Open settings <ArrowUpRight size={14} /></button></div>}</aside>
      </div>
    </section>
  )
}

function SettingsPage({ playlists, settings, onRefresh, busy }: { playlists: Playlist[]; settings: ProviderSettings | null; onRefresh: () => void; busy: boolean }) {
  return (
    <div className="page settings-page">
      <div className="page-topline"><span className="eyebrow">WORKSPACE / SETTINGS</span></div>
      <div className="settings-heading"><div><h1>Settings</h1><p>Manage account cutouts and where finalized thumbnails are saved.</p></div><button className="button button-secondary" onClick={onRefresh} disabled={busy}>{busy ? <LoaderCircle size={15} className="spin" /> : <RefreshCw size={15} />} Refresh status</button></div>
      <div className="settings-section-label"><span className="eyebrow">THUMBNAIL SETTINGS</span></div>
      <AccountSettings playlists={playlists} />
      <div className="settings-section-label"><span className="eyebrow">OPTIONAL AI PROVIDERS</span><span>Server-side configuration</span></div>
      <div className="settings-card"><div className="settings-icon text-provider-icon"><Sparkles size={18}/></div>
        <div className="settings-card-main">
          <div className="settings-card-head"><div><h3>Livestream generation</h3><p>Numbered titles, descriptions and thumbnail layout are built in.</p></div></div>
          <div className="settings-detail-row"><span>Description</span><b>{settings?.studioDescription ? 'AI drafting available' : 'Local rules'}</b></div>
          <div className="settings-detail-row"><span>Artwork</span><b>{settings?.studioArtwork ? 'AI background generation available' : 'Built-in backgrounds and uploads'}</b></div>
        </div>
      </div>
      <div className="settings-section-label storage-label"><span className="eyebrow">PROJECT STORAGE</span><span>{settings?.projectDatabaseBackend?.startsWith('Supabase') ? 'Hosted persistence' : 'Local development'}</span></div>
      <div className="settings-card"><div className="settings-icon storage-icon"><FolderOpen size={18} /></div><div className="settings-card-main"><div className="settings-card-head"><div><h3>{settings?.projectDatabaseBackend || 'SQLite (local)'}</h3><p>{settings?.projectDatabaseBackend?.startsWith('Supabase') ? 'Projects persist in your Supabase Postgres database.' : 'Projects persist on this machine across restarts.'}</p></div><span className="status-chip status-ready"><span className="status-dot ready" /> Connected</span></div><div className="settings-detail-row"><span>Project database</span><code>{settings?.projectDatabasePath || 'data/streamcraft.sqlite3'}</code></div><div className="settings-detail-row"><span>Thumbnail storage</span><div className="settings-storage-value"><b>{settings?.assetStorageBackend || 'Local filesystem'}</b><code>{settings?.assetStorageDirectory || 'data/assets'}</code></div></div><div className="settings-detail-row"><span>Uploaded books</span><code>{settings?.bookStorageDirectory || 'data/books'}</code></div><div className="settings-detail-row"><span>App access</span><b className={settings?.accessControlEnabled ? '' : 'access-unprotected'}>{settings?.accessControlEnabled ? 'Password protected' : 'No password protection'}</b></div><div className="provider-explainer">Projects, uploaded books, and thumbnail assets use the configured storage provider. Supabase credentials stay on the Rust server.</div></div></div>
      <div className="settings-footnote"><CircleHelp size={15} /><span>Book upload accepts PDF and EPUB files up to 30 MB. Scanned PDFs need OCR before Streamcraft can detect chapters.</span></div>
    </div>
  )
}

function SectionFooter({ label, onNext }: { label: string; onNext: () => void }) {
  return <div className="section-footer"><span><CheckCircle2 size={15} /> Changes save automatically</span><button className="button button-primary" onClick={onNext}>{label} <ArrowRight size={15} /></button></div>
}

export default App
