import type { Project } from './types'

export type Heading = { playlist: string; number: string; topic: string }
export function heading(project: Project, index = 0): Heading {
  return {
    playlist: project.video?.playlistTitle ?? project.name,
    number: String(project.video?.number ?? index + 1).padStart(2, '0'),
    topic: project.brief.topic,
  }
}
export function youtubeTitle({ playlist, number, topic }: Heading) {
  return playlist + ' | ' + number + ' – ' + topic
}

export function withTopic(project: Project, topic: string): Project {
  const next = { ...project, name: topic, brief: { ...project.brief, topic } }
  const selectedTitle = youtubeTitle(heading(next))
  return { ...next, content: { ...project.content, selectedTitle, titleIdeas: [selectedTitle] } }
}

export function publishingWarning(title: string, description = '') {
  if (Array.from(title).length > 100) return 'YouTube titles have a 100-character limit. Shorten the playlist title or video topic before finalizing.'
  if (Array.from(description).length > 5000) return 'YouTube descriptions have a 5,000-character limit.'
  if (/[<>]/.test(title + description)) return 'Remove angle brackets before publishing on YouTube.'
  return ''
}

// Choose the largest legible one- or two-line setting without altering the text.
export function fitTopic(text: string, width: number, maxSize: number, measure: (s: string) => number) {
  const candidates = [[text]]
  for (const space of text.matchAll(/\s+/gu)) {
    const i = space.index
    if (i && i + space[0].length < text.length) candidates.push([text.slice(0,i), text.slice(i + space[0].length)])
  }
  let lines = candidates[0], size = 0, bestWidth = Infinity
  for (const option of candidates) {
    const longest = Math.max(...option.map(measure), 1)
    const fit = Math.min(maxSize, option.length > 1 ? 65 : 116, 100 * width / longest)
    if (fit > size || (fit === size && lines.length === option.length && longest < bestWidth)) { size = fit; lines = option; bestWidth = longest }
  }
  return { size, lines }
}
