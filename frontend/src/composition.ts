import { fitTopic, type Heading } from './publishing.ts'

export const defaults = {
  bookHeight: 330, bookX: 237, bookY: 220, hideBook: false, embeddedCover: false,
  playlistSize: 34, numberSize: 145, topicSize: 64,
  textX: 64, textY: 480, align: 'left' as 'left'|'center'|'right',
  text: '#ffffff', accent: '', rule: 6, divider: 5,
  liveX: 530, liveY: 98, liveScale: 1, arrow: true,
  instructions: '',
}
export type Design = typeof defaults
// Keep the first three indices stable for existing per-video artwork settings.
export const themeNames = ['blue', 'purple', 'teal', 'coral', 'forest', 'amber'] as const
export type ThumbnailTheme = 'auto' | typeof themeNames[number]
export const schemes = [
  ['#0c1330', '#3651af', '#ffdb4d'],
  ['#1a102c', '#883989', '#ffad62'],
  ['#032128', '#07877d', '#deff5c'],
  ['#2a0a22', '#c53251', '#ffd697'],
  ['#041f1e', '#167343', '#bcffd0'],
  ['#261124', '#bc5214', '#ffe576'],
]
export function themeFor(instructions: string, projectTheme: ThumbnailTheme = 'auto', override = -1) {
  if (schemes[override]) return override
  const selected = themeNames.findIndex(name => name === projectTheme)
  if (selected >= 0) return selected
  if (/coral|crimson/i.test(instructions)) return 3
  if (/forest|emerald/i.test(instructions)) return 4
  if (/amber|orange/i.test(instructions)) return 5
  if (/blue|navy|gold/i.test(instructions)) return 0
  if (/purple|violet|peach/i.test(instructions)) return 1
  return 2
}

type Ctx = CanvasRenderingContext2D
const font = (size: number, weight = 750) => weight + ' ' + size + 'px "Montserrat Variable", Arial, sans-serif'
export const loadType = () => document.fonts.load(font(64)).catch(()=>[])

function label(c: Ctx, text: string, x: number, y: number, width: number, size: number, weight: number, align: Design['align']) {
  c.font = font(100, weight)
  c.font = font(Math.min(size, 100 * width / Math.max(1,c.measureText(text).width)), weight)
  const m = c.measureText(text)
  const offset = align === 'left' ? 0 : (width - m.width) * (align === 'center' ? .5 : 1)
  c.fillText(text, x + offset, y + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent)/2, width)
}

export function compose(c: Ctx, h: Heading, d: Design, accent: string, portrait: boolean) {
  c.save()
  const { textX:x, textY:y, align } = d
  const width = (portrait ? 654 : 1208) - x
  const numberW = Math.min(width * .35, d.numberSize * .55 * h.number.length)
  const bar = x + numberW + 19
  const topicX = bar + 28
  const topicW = width - (topicX - x)
  const mid = y + 92

  c.fillStyle = accent
  c.fillRect(x,y - d.rule/2,width,d.rule)
  c.fillStyle = d.text
  c.fillRect(bar - d.divider/2,mid-56,d.divider,112)
  c.textAlign = 'left'
  c.textBaseline = 'alphabetic'
  c.shadowColor = '#0009'
  c.shadowBlur = 8
  c.shadowOffsetY = 4
  label(c,h.playlist,x,y-38,width,d.playlistSize,715,align)
  c.fillStyle = accent
  label(c,h.number,x,mid,numberW,d.numberSize,805,'left')
  c.fillStyle = d.text
  c.font = font(100)
  const { size, lines } = fitTopic(h.topic,topicW,d.topicSize,s=>c.measureText(s).width)
  lines.forEach((line,i)=>label(c,line,topicX, mid+(i-(lines.length-1)/2)*size*1.04,topicW,size,750,align))
  c.restore()

  c.save()
  c.translate(d.liveX, d.liveY)
  c.scale(d.liveScale,d.liveScale)
  c.rotate(-.052)
  c.fillStyle = accent
  c.beginPath()
  c.roundRect(-111,-33,222,66,9)
  c.fill()
  c.fillStyle = '#ff120b'
  c.beginPath()
  c.arc(-66,0,14,0,Math.PI*2)
  c.fill()
  const rgb = parseInt(accent.slice(1),16)
  c.fillStyle = ((rgb>>16)*.299+((rgb>>8)&255)*.587+(rgb&255)*.114)>142 ? '#090c0a' : '#fff'
  label(c,'LIVE',-38,0,113,48,825,'left')
  c.restore()
}
