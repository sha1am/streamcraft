import type { Project } from './types'

export type Heading = { playlist: string; number: string; topic: string }
// Mirror publishing.rs for the live title and canvas while autosave is pending.
export function cleanLine(text: string) {
  return text.replace(/[\u200b\ufeff\u00ad]/gu, '').trim().replace(/\s+/gu, ' ')
    .replace(/ +([,;:.!?])(?=\s|$)/gu, '$1')
    .replace(/([\p{L}\d]) +: *(\p{L})/gu, '$1: $2')
}

export function cleanTopic(text: string) {
  const line = cleanLine(text)
  const prefix = /^((?:chapters?|part|section|lesson) \d+(?:[–-]\d+)?) *: */i
  const first = prefix.exec(line)
  if (!first) return line
  let rest = line.slice(first[0].length)
  while (true) {
    const next = prefix.exec(rest)
    if (!next || next[1].toLowerCase() !== first[1].toLowerCase()) break
    rest = rest.slice(next[0].length)
  }
  return (first[1] + ': ' + rest).trimEnd()
}

export function heading(project: Project, index = 0): Heading {
  return {
    playlist: cleanLine(project.video?.playlistTitle ?? project.name),
    number: String(project.video?.number ?? index + 1).padStart(2, '0'),
    topic: cleanTopic(project.brief.topic),
  }
}
export function youtubeTitle({ playlist, number, topic }: Heading) {
  return cleanLine(playlist) + ' | ' + number + ' – ' + cleanTopic(topic)
}

export function withTopic(project: Project, topic: string): Project {
  const next = { ...project, name: topic, brief: { ...project.brief, topic } }
  const selectedTitle = youtubeTitle(heading(next))
  return { ...next, content: { ...project.content, selectedTitle, titleIdeas: [selectedTitle] } }
}

// These patterns can be valid in code or acronyms, so ask for review instead of guessing.
export function copyReview(title: string, description: string) {
  const text = title + '\n' + description
  if (text.includes('�')) return 'Check the text for unreadable characters from the source.'
  if (/(?:^|\s)(?:\p{L} ){4}\p{L}(?=\s|$|[.,:])/u.test(text)) return 'Some letters appear to be spaced apart. Check the wording before publishing.'
  if (/\b([\p{L}]{3,}) +\1\b/iu.test(text)) return 'Check the wording for a repeated word before publishing.'
  return ''
}

export function publishingWarning(title: string, description = '') {
  if (Array.from(title).length > 100) return 'YouTube titles have a 100-character limit. Shorten the playlist title or video topic before finalizing.'
  if (Array.from(description).length > 5000) return 'YouTube descriptions have a 5,000-character limit.'
  if (/(?:^| – )(?:chapters?|part|section|lesson) \d+(?:[–-]\d+)?:\s*$/i.test(title)) return 'Add a topic after the chapter or section number.'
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
