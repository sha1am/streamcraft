// Cover, chapter lettering and portrait stay separate so edits are lossless.
export type Portrait = { image: HTMLImageElement; cutout: boolean }
export type Framing = { zoom: number; x: number; y: number }
export const naturalFrame: Framing = { zoom: 1, x: 0, y: 0 }

export function readImage(source: Blob | string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const photo = new Image()
    const url = typeof source === 'string' ? source : URL.createObjectURL(source)
    const release = () => { if (typeof source !== 'string') URL.revokeObjectURL(url) }
    photo.onload = () => { release(); resolve(photo) }
    photo.onerror = () => { release(); reject(new Error('Could not open this image.')) }
    photo.src = url
  })
}

// Sample a small copy to detect transparent portraits or white scanner gutters.
function sample(image: HTMLImageElement) {
  const canvas = document.createElement('canvas')
  canvas.width = 160
  canvas.height = 120
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(image, 0, 0, 160, 120)
  return ctx.getImageData(0, 0, 160, 120).data
}

export function portraitImage(image: HTMLImageElement): Portrait {
  const data = sample(image)
  let empty = 0
  for (let p = 3; p < data.length; p += 4) if (data[p] < 40) empty++
  return { image, cutout: empty > 160 * 120 * 0.12 }
}

function coverGutter(image: HTMLImageElement) {
  if (image.width <= image.height) return 0
  const data = sample(image)
  const blank = (col: number) => {
    let marks = 0
    for (let row = 0; row < 120; row++) {
      const i = (row * 160 + col) * 4
      if (data[i + 3] > 20 && Math.min(data[i], data[i + 1], data[i + 2]) < 240) marks++
    }
    return marks < 3
  }
  let edge = 0
  while (edge < 56 && blank(edge) && blank(159 - edge)) edge++
  return edge < 5 || edge === 56 ? 0 : Math.floor(image.width * edge / 160)
}

function paintBook(c: CanvasRenderingContext2D, image: HTMLImageElement, x: number, y: number, height: number) {
  const trim = coverGutter(image)
  const width = image.width - 2 * trim
  const scale = Math.min(height / image.height, height * .89 / width)
  const w = scale * width, h = scale * image.height
  c.save()
  c.translate(x, y)
  c.rotate(-.098)
  c.translate(-w / 2, -h / 2)
  c.shadowColor = '#000a'
  c.shadowOffsetY = 23
  c.shadowBlur = 32
  c.fillStyle = '#151a24'
  c.fillRect(-3, 0, w + 14, h + 12)
  c.shadowColor = 'transparent'
  c.fillStyle = '#e0d9c8'
  c.fillRect(3, 6, w + 6, h + 2)
  c.drawImage(image, trim, 0, width, image.height, 0, 0, w, h)
  const spine = c.createLinearGradient(0, 0, 22, 0)
  spine.addColorStop(0, '#15162377')
  spine.addColorStop(.25, '#ffffff55')
  spine.addColorStop(.6, '#14151922')
  spine.addColorStop(1, 'transparent')
  c.fillStyle = spine
  c.fillRect(0, 0, 22, h)
  c.restore()
}

function paintPerson(c: CanvasRenderingContext2D, photo: Portrait, frame: Framing, color: string) {
  const { image, cutout } = photo
  c.save()
  if (!cutout) {
    c.beginPath()
    c.moveTo(808, -10); c.lineTo(1290, -10); c.lineTo(1290, 730); c.lineTo(694, 730)
    c.closePath()
    c.strokeStyle = color
    c.lineWidth = 24
    c.stroke()
    c.clip()
  }
  const scale = (cutout ? Math.min(750 / image.width, 704 / image.height) : Math.max(600 / image.width, 720 / image.height)) * frame.zoom
  const w = image.width * scale, h = image.height * scale
  const x = cutout ? 978 - w / 2 + frame.x : Math.min(694, Math.max(1280 - w, 987 - w / 2 + frame.x))
  const y = cutout ? 720 - h + frame.y : Math.min(0, Math.max(720 - h, 360 - h / 2 + frame.y))
  if (cutout) {
    c.shadowColor = '#020717a0'
    c.shadowOffsetX = -10
    c.shadowOffsetY = 12
    c.shadowBlur = 32
  }
  if (cutout) {
    // Soften the inner edge when a shoulder reaches the photo boundary.
    const layer = document.createElement('canvas')
    layer.width = w
    layer.height = h
    const mask = layer.getContext('2d')!
    mask.drawImage(image, 0, 0, w, h)
    const fade = mask.createLinearGradient(0, 0, 120, 0)
    fade.addColorStop(0, 'transparent')
    fade.addColorStop(1, '#000')
    mask.globalCompositeOperation = 'destination-in'
    mask.fillStyle = fade
    mask.fillRect(0, 0, w, h)
    c.drawImage(layer, x, y)
  } else c.drawImage(image, x, y, w, h)
  c.restore()
}

// Prefer fewer lines and avoid leaving a single short word on its own.
function headline(c: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, height: number) {
  const words = text.split(/\s+/)
  let size = 110
  let lines: string[] = []
  for (; size >= 30; size -= 2) {
    c.font = '900 ' + size + 'px Arial, sans-serif'
    lines = []
    for (const word of words) {
      const last = lines.length - 1
      if (last >= 0 && c.measureText(lines[last] + ' ' + word).width <= width) lines[last] += ' ' + word
      else lines.push(word)
    }
    if (lines.length * size > height || lines.some(line => c.measureText(line).width > width)) continue
    if (lines.length > 1 && lines.some(line => line.length <= 2) && size > 70) continue
    break
  }
  c.fillStyle = '#fffdf3'
  c.shadowColor = '#05081970'
  c.shadowBlur = 9
  c.shadowOffsetY = 5
  const spacing = Math.min(height / lines.length, size * 1.01)
  lines.forEach((line, i) => c.fillText(line, x, y + (i - (lines.length - 1) / 2) * spacing, width))
}

export function drawCoverCard(canvas: HTMLCanvasElement, title: string, cover: HTMLImageElement | null,
  portrait: Portrait | null, frame: Framing = naturalFrame, theme = 0) {
  canvas.width = 1280
  canvas.height = 720
  const c = canvas.getContext('2d')!
  const [base, extra] = title.split('|').map(part => part.trim())
  const chapter = base.match(/^chapter\s+(\d+)\s*[:—-]\s*(.+)$/i)
  const intro = /^preface and intro$/i.test(extra || '')
  const heading = intro ? 'Preface and Intro' : chapter?.[2] || base || title
  const [bg, glow, accent] = [
    ['#0c1330', '#3651af', '#ffdb4d'],
    ['#1a102c', '#883989', '#ffad62'],
    ['#051f28', '#07877d', '#cdff69'],
  ][theme % 3]
  const gradient = c.createRadialGradient(965, 275, 20, 930, 308, 865)
  gradient.addColorStop(0, glow)
  gradient.addColorStop(1, bg)
  c.fillStyle = gradient
  c.fillRect(0, 0, 1280, 720)
  c.fillStyle = '#ffffff10'
  for (let x = 12; x < 1280; x += 22) {
    for (let y = 10; y < 720; y += 22) {
      if (x + y < 580 || x > 740) c.fillRect(x, y, 3, 3)
    }
  }
  c.textBaseline = 'middle'
  const pair = Boolean(cover && portrait)
  if (portrait) {
    c.fillStyle = accent
    c.beginPath()
    c.arc(1002, 380, 298, 0, Math.PI * 2)
    c.fill()
    paintPerson(c, portrait, frame, accent)
  }
  if (cover) paintBook(c, cover, pair ? 223 : 985, pair ? 240 : 353, pair ? 372 : 556)
  const x = pair ? 420 : 62
  c.save()
  c.translate(x, pair ? 104 : 94)
  c.rotate(-.045)
  c.fillStyle = accent
  c.fillRect(-6, -34, 256, 72)
  c.fillStyle = bg
  c.font = '900 42px Arial, sans-serif'
  c.textAlign = 'center'
  c.fillText(chapter ? 'CHAPTER' : 'LIVE', 122, 5, 232)
  c.restore()
  if (chapter) {
    c.font = '900 215px Arial, sans-serif'
    c.fillStyle = accent
    c.fillText(chapter[1].padStart(2, '0'), x - 8, pair ? 281 : 267, 263)
  } else if (pair) {
    // Hand-drawn arrow leading from the glance to the actual cover.
    c.strokeStyle = accent
    c.lineWidth = 13
    c.lineCap = 'round'
    c.lineJoin = 'round'
    c.beginPath()
    c.moveTo(664, 330)
    c.bezierCurveTo(660, 222, 555, 203, 433, 265)
    c.moveTo(470, 205); c.lineTo(433, 265); c.lineTo(504, 278)
    c.stroke()
  }
  if (pair) headline(c, heading, 52, 568, 630, 188)
  else headline(c, heading, 56, chapter ? 524 : 384, 620, chapter ? 255 : 396)
}
