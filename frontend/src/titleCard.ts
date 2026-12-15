// The same canvas is used for preview and download. No network fonts or images.
export function drawTitleCard(canvas: HTMLCanvasElement, title: string, book: string, style: string) {
  canvas.width = 1280
  canvas.height = 720
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Your browser could not draw the thumbnail.')
  const [base, ...details] = title.split('|').map(part => part.trim())
  const chapter = base.match(/^chapter\s+(\d+)\s*[:—-]\s*(.+)$/i)
  const intro = /^preface and intro$/i.test(details[0] ?? '')
  const heading = intro ? 'Preface and Intro' : chapter?.[2] || base || title
  const label = chapter ? 'CHAPTER ' + chapter[1].padStart(2, '0') : intro ? 'INTRO' : 'LIVESTREAM'
  const footer = intro ? base : book || details.join(' | ')
  const paper = style === 'Notebook'
  const tab = style === 'Index tab'
  const bg = paper ? '#f8f5e9' : tab ? '#ffefd1' : '#111713'
  const ink = paper ? '#123b78' : tab ? '#122840' : '#f5f6e9'
  const accent = paper ? '#2049aa' : tab ? '#ff843e' : '#d3fa68'
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, 1280, 720)
  if (paper) {
    ctx.fillStyle = '#d0dae5'
    for (let y = 45; y < 720; y += 45) ctx.fillRect(0, y, 1280, 2)
    ctx.fillStyle = '#e89a86'
    ctx.fillRect(67, 0, 3, 720)
  }
  // A stack of offset pages, with the front sheet folded at the top.
  ctx.save()
  ctx.translate(1050, 348)
  ctx.rotate(tab ? 0 : Math.PI / 20)
  for (let i = 3; i >= 0; i--) {
    ctx.fillStyle = i === 0 ? accent : ink
    ctx.globalAlpha = i === 0 ? 1 : 0.14 * (4 - i)
    const x = -116 - i * 17
    const y = -160 + i * 17
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + 161, y)
    ctx.lineTo(x + 231, y + 70)
    ctx.lineTo(x + 231, y + 310)
    ctx.lineTo(x, y + 310)
    ctx.closePath()
    ctx.fill()
  }
  ctx.fillStyle = bg
  ctx.globalAlpha = 0.75
  ctx.beginPath()
  ctx.moveTo(45, -160)
  ctx.lineTo(45, -90)
  ctx.lineTo(115, -90)
  ctx.fill()
  ctx.globalAlpha = 1
  ctx.fillStyle = tab ? ink : bg
  for (const [i, width] of [100, 155, 130, 68].entries()) ctx.fillRect(-78, -45 + i * 31, width, 10)
  ctx.restore()

  const x = 96
  ctx.textBaseline = 'middle'
  if (tab) {
    ctx.fillStyle = accent
    ctx.fillRect(0, 60, 396, 92)
  }
  ctx.fillStyle = tab ? ink : accent
  ctx.font = 'bold 41px monospace'
  ctx.fillText(label, x, 109)
  const lines: string[] = []
  let size = 117
  for (; size > 45; size -= 3) {
    ctx.font = paper ? 'bold italic ' + size + 'px Georgia, serif' : 'bold ' + size + 'px Arial, sans-serif'
    lines.length = 0
    for (const word of heading.split(/\s+/)) {
      const last = lines.length - 1
      if (last >= 0 && ctx.measureText(lines[last] + ' ' + word).width <= 740) lines[last] += ' ' + word
      else lines.push(word)
    }
    if (size === 48 || (lines.length * size * 1.07 <= 380 && lines.every(line => ctx.measureText(line).width <= 740))) break
  }
  ctx.fillStyle = ink
  const lineHeight = Math.min(380 / lines.length, size * 1.07)
  lines.forEach((line, i) => ctx.fillText(line, x, 345 + (i - (lines.length - 1) / 2) * lineHeight, 740))
  if (footer) {
    ctx.fillStyle = accent
    ctx.fillRect(x, 563, 1088, 4)
    ctx.fillStyle = ink
    ctx.font = 'bold 40px Arial, sans-serif'
    ctx.fillText(footer, x, 631, 1060)
  }
}

export async function downloadCard(canvas: HTMLCanvasElement, name: string, format: 'png' | 'jpeg') {
  const file = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Image export failed.')), 'image/' + format, 0.94)
  })
  if (canvas.width < 1280 || canvas.width * 9 !== canvas.height * 16 || file.size >= 50_000_000 ||
      !['image/png', 'image/jpeg'].includes(file.type)) throw new Error('Invalid thumbnail dimensions or file size.')
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.download = (name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'livestream') + '.' + format
  link.href = url
  link.click()
  // Let browsers start consuming the download before releasing the blob.
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
