import type { ThumbnailTheme } from './composition'
import type { Project, ProviderSettings, ContentType, ThumbnailConcept } from './types'

const API_BASE = '/api'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  })
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { error?: string }
    throw new Error(body.error || `Request failed (${response.status})`)
  }
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export function bookCoverUrl(id: string, embedded = false) {
  return API_BASE + '/projects/' + id + '/series/cover?v=2&embedded=' + embedded
}

export const api = {
  health: () => request<{ ok: boolean }>('/health'),
  settings: () => request<ProviderSettings>('/settings'),
  uploadBookSeries: async (file: File, prompt: string, playlistTitle: string, thumbnailTheme: ThumbnailTheme) => {
    const form = new FormData()
    form.append('file', file)
    form.append('prompt', prompt)
    form.append('playlistTitle', playlistTitle)
    form.append('thumbnailTheme', thumbnailTheme)
    const response = await fetch(`${API_BASE}/book-series`, { method: 'POST', body: form })
    if (!response.ok) {
      const body = await response.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error || `Upload failed (${response.status})`)
    }
    return response.json() as Promise<Project>
  },
  async approve(project: Project, png: Blob): Promise<Project> {
    const form = new FormData()
    form.append('thumbnail', png, 'thumbnail.png')
    form.append('updatedAt', String(project.updatedAt))
    form.append('copy', JSON.stringify([project.content.selectedTitle, project.content.description]))
    const response = await fetch(API_BASE + '/projects/' + project.id + '/approval', { method: 'POST', body: form })
    if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Could not save approval.')
    return response.json()
  },
  refreshVideo: (id: string, apply?: string) =>
    request<{ project: Project; token: string; approved: boolean }>('/projects/' + id + '/refresh', {
      method: 'POST', body: JSON.stringify({ apply }),
    }),
  reopen: (id: string) => request<Project>('/projects/' + id + '/approval', { method: 'DELETE' }),
  previewSeries: (id: string) =>
    request<NonNullable<Project['bookSeries']>>(`/projects/${id}/series/preview`, { method: 'POST' }),
  createSeriesEpisodes: (id: string) =>
    request<{ series: Project; projects: Project[] }>(`/projects/${id}/series/episodes`, { method: 'POST' }),
  listProjects: () => request<Project[]>('/projects'),
  createProject: (name: string, contentType: ContentType, seriesParentId?: string, thumbnailTheme?: ThumbnailTheme) =>
    request<Project>('/projects', { method: 'POST', body: JSON.stringify({ name, contentType, seriesParentId, thumbnailTheme }) }),
  getProject: (id: string) => request<Project>(`/projects/${id}`),
  updateProject: (project: Project) =>
    request<Project>(`/projects/${project.id}`, { method: 'PUT', body: JSON.stringify(project) }),
  duplicateProject: (id: string) => request<Project>(`/projects/${id}/duplicate`, { method: 'POST' }),
  deleteProject: (id: string) => request<void>(`/projects/${id}`, { method: 'DELETE' }),
  generatePackage: (id: string) => request<Project>(`/projects/${id}/package/generate`, { method: 'POST' }),
  regeneratePackageSection: (id: string, section: string) =>
    request<Project>(`/projects/${id}/package/generate/${section}`, { method: 'POST' }),
  generateConcepts: (id: string) => request<Project>(`/projects/${id}/concepts/generate`, { method: 'POST' }),
  generateImage: (id: string, conceptId: string, refinement?: string) =>
    request<{ project: Project; version: Project['versions'][number] }>(`/projects/${id}/images/generate`, {
      method: 'POST',
      body: JSON.stringify({ conceptId, refinement }),
    }),
  selectThumbnailVersion: (id: string, versionId: string) =>
    request<Project>(`/projects/${id}/versions/${versionId}/select`, { method: 'POST' }),
  deleteThumbnailVersion: (id: string, versionId: string) =>
    request<Project>(`/projects/${id}/versions/${versionId}`, { method: 'DELETE' }),
}

export type ConceptWithIndex = ThumbnailConcept & { index: number }

export async function studioRequest(id: string, kind: 'background' | 'description', instructions = '') {
  const response = await fetch(API_BASE + '/projects/' + id + '/studio/' + kind, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({instructions}),
  })
  if (!response.ok) throw new Error((await response.json().catch(()=>({}))).error || 'Generation failed.')
  return response
}
