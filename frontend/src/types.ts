import type { ThumbnailTheme } from './composition'
export type ContentType = 'Livestream' | 'Video' | 'Other' | 'Book Series'

export interface Brief {
  topic: string
  summary: string
  talkingPoints: string
  audience: string
  tone: string
  keywords: string
  referenceLinks: string
}

export interface ContentPackage {
  titleIdeas: string[]
  selectedTitle: string
  description: string
  pinnedComment: string
  agendaOrChapters: string
  tags: string[]
}

export interface ThumbnailConcept {
  id: string
  name: string
  coreVisualIdea: string
  mainSubject: string
  composition: string
  background: string
  lightingColor: string
  suggestedText: string
  promise: string
  generationPrompt: string
  createdAt: number
}

export interface ThumbnailVersion {
  id: string
  conceptId: string
  imageUrlOrStorageKey: string
  prompt: string
  generationSettings: string
  createdAt: number
  isSelected: boolean
}

export interface BookEpisodePlan {
  id: string
  number: number
  title: string
  kind: 'intro' | 'chapter'
  contextExcerpt: string
  sections?: string[]
  selected: boolean
  projectId: string | null
}

export interface BookSeries {
  title: string
  author: string
  sourceFilename: string
  sourceFormat: 'PDF' | 'EPUB' | 'Text'
  prompt?: string
  sourceAssetKey: string
  episodes: BookEpisodePlan[]
}

export interface Project {
  thumbnailTheme?: ThumbnailTheme
  video?: { playlistTitle: string; number: number; automaticDescription: boolean; author: string; instructions: string } | null
  id: string
  name: string
  contentType: ContentType
  brief: Brief
  content: ContentPackage
  concepts: ThumbnailConcept[]
  selectedConceptId: string | null
  refinementInstruction: string
  approved?: { id: string; filename: string; approvedAt: number } | null
  isPlaylist?: boolean
  bookSeries: BookSeries | null
  seriesParentId: string | null
  seriesEpisodeId: string | null
  versions: ThumbnailVersion[]
  selectedThumbnailVersionId: string | null
  createdAt: number
  updatedAt: number
}

export interface ProviderSettings {
  studioArtwork: boolean
  studioDescription: boolean
  textProvider: string
  textProviderIsDemo: boolean
  imageProviderConfigured: boolean
  imageProviderMessage: string
  missingEnvironmentVariables: string[]
  projectDatabaseBackend: string
  projectDatabasePath: string
  assetStorageBackend: string
  assetStorageDirectory: string
  bookStorageDirectory: string
  accessControlEnabled: boolean
}

export type WorkspaceSection = 'review' | 'brief' | 'content' | 'thumbnail' | 'export'
