import type { Project } from './types'

export interface Playlist {
  root: Project
  items: Project[]
  label: string
  updatedAt: number
}

export function groupPlaylists(records: Project[]): Playlist[] {
  const roots = new Map<string, Playlist>()
  const addRoot = (root: Project) => {
    const label = root.bookSeries?.sourceFormat === 'Text' ? 'Notes' : root.bookSeries ? 'Book reading' : root.contentType === 'Other' ? 'Custom' : root.contentType
    roots.set(root.id, { root, label, items: [], updatedAt: root.updatedAt })
  }
  for (const record of records) if (!record.seriesParentId) addRoot(record)
  for (const record of records) {
    if (!record.seriesParentId) continue
    const parent = roots.get(record.seriesParentId)
    // Keep unlinked legacy records accessible if their parent is missing.
    if (!parent) { addRoot(record); continue }
    parent.items.push(record)
    parent.updatedAt = Math.max(parent.updatedAt, record.updatedAt)
  }
  for (const { root, items } of roots.values()) {
    const order = new Map(root.bookSeries?.episodes.map((e, index) => [e.projectId, index]))
    items.sort((a, b) => (order.get(a.id) ?? order.size) - (order.get(b.id) ?? order.size)
      || a.createdAt - b.createdAt || a.id.localeCompare(b.id))
  }
  return [...roots.values()].sort((a,b) => b.updatedAt - a.updatedAt)
}

export function matchesEpisode(item: Project, term: string) {
  return [item.name, item.content.selectedTitle, item.brief.topic].some(text => text.toLowerCase().includes(term.trim().toLowerCase()))
}

export function episodeTitle(item: Project) {
  return item.content.selectedTitle.trim() || item.name
}
