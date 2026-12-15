import { compose, schemes, type Design } from './composition'
import type { Heading } from './publishing'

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

export function drawCoverCard(canvas: HTMLCanvasElement, heading: Heading, cover: HTMLImageElement | null,
  portrait: Portrait | null, frame: Framing, theme: number, design: Design, artwork: HTMLImageElement | null) {
  const layer = document.createElement('canvas')
  layer.width = 2560
  layer.height = 1440
  const c = layer.getContext('2d')!
  c.scale(2,2)
  c.imageSmoothingQuality = 'high'
  const [bg, glow, bright] = schemes[theme]
  const accent = design.accent || bright
  const gradient = c.createRadialGradient(965,275,20,930,308,865)
  gradient.addColorStop(0,glow)
  gradient.addColorStop(1,bg)
  c.fillStyle = gradient
  c.fillRect(0,0,1280,720)
  if (artwork) {
    const s = Math.max(1280/artwork.width,720/artwork.height)
    const w=artwork.width*s, h=artwork.height*s
    c.drawImage(artwork,(1280-w)/2,(720-h)/2,w,h)
    const shade = c.createLinearGradient(0,0,0,720)
    shade.addColorStop(0,'#00141815')
    shade.addColorStop(.62,'#00161c6b')
    shade.addColorStop(1,'#03181592')
    c.fillStyle=shade
    c.fillRect(0,0,1280,720)
  }
  c.fillStyle='#dcfff92e'
  for (let x=12;x<1280;x+=22) for (let y=10;y<370;y+=22) {
    c.globalAlpha=Math.max(0,1-y/360)
    c.beginPath(); c.arc(x,y,1.45,0,Math.PI*2); c.fill()
  }
  c.globalAlpha=1
  if (portrait) {
    c.fillStyle=accent
    c.beginPath(); c.arc(994,372,310,0,Math.PI*2); c.fill()
    paintPerson(c,portrait,frame,accent)
  } else {
    // A stack of fine rings balances a cover or a text-only session.
    for (let i=0;i<13;i++) {
      c.strokeStyle=accent+'65'
      c.lineWidth=2
      c.beginPath(); c.arc(1110,85,90+i*19,0,Math.PI*2); c.stroke()
    }
  }
  if (cover) {
    const height=Math.min(design.bookHeight,(design.textY-86)/1.1,(design.liveX-121*design.liveScale-6)/.98)
    const x=Math.max(height*.49,Math.min(design.bookX,design.liveX-119*design.liveScale-.49*height))
    const y=Math.min(design.textY-79-height*.55, Math.max(height*.55+4,design.bookY))
    paintBook(c,cover,x,y,height)
    if (design.arrow && design.liveY<174 && x+height*.47<420) {
      c.save()
      c.strokeStyle=accent
      c.lineWidth=13
      c.lineCap='round'
      c.lineJoin='round'
      c.beginPath()
      c.moveTo(625,315)
      c.bezierCurveTo(625,234,548,191,430,243)
      c.moveTo(467,194); c.lineTo(430,243); c.lineTo(491,261)
      c.stroke()
      c.restore()
    }
  }
  compose(c,heading,design,accent,Boolean(portrait))
  const output=canvas.getContext('2d')!
  output.imageSmoothingQuality='high'
  output.drawImage(layer,0,0,canvas.width,canvas.height)
}
