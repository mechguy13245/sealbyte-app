import { jsPDF } from 'jspdf'
import { embedFonts } from './reportFonts.js'
import { approvalNote, kindNames, sourcesNote, verificationSteps } from './reportData.js'

const ink = '#172823'
const body = '#394c46'
const muted = '#536861'
const accent = '#067353'
const statusColors = { supported: accent, gap: '#82520b', conflict: '#a33229' }
const regular = 'Inter'
const bold = 'Inter-SemiBold'
const mono = 'IBMPlexMono'
const margin = 45
const top = 78

// Retain paragraph breaks and tabular spacing. Break unusually long IDs
// between graphemes so a word without spaces can never run off the page.
function wrap(line, width, measure) {
  const result = []
  let current = ''
  for (const word of line.split(/( +)/)) {
    if (!word) continue
    if (measure(current + word) <= width) {
      current += word
      continue
    }
    if (current) {
      result.push(current.trimEnd())
      current = ''
    }
    if (measure(word) <= width) {
      current = word.trimStart()
      continue
    }
    const parts = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(word)
    for (const { segment } of parts) {
      if (current && measure(current + segment) > width) {
        result.push(current)
        current = ''
      }
      current += segment
    }
  }
  result.push(current.trimEnd())
  return result
}

// jsPDF silently drops glyphs missing from a font subset. For those lines
// only, let the browser shape the original Unicode text at print resolution.
function browserLine(face, size, color) {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  const scale = 4
  const font =
    (face === bold ? '600 ' : '400 ') +
    size * scale +
    'px ' +
    (face === mono ? 'monospace' : '"Inter Variable", sans-serif')
  context.font = font
  const measure = (value) => context.measureText(value).width / scale
  const draw = (pdf, line, x, baseline) => {
    canvas.width = Math.ceil((measure(line) + size) * scale)
    canvas.height = Math.ceil(size * 2 * scale)
    context.font = font
    context.fillStyle = color
    context.fillText(line, (size * scale) / 2, size * scale * 1.35)
    // A marked-content replacement preserves copy/search in PDF readers
    // that support ActualText. Encode every UTF-16 unit as hex, including pairs.
    const utf16 = line
      .split('')
      .map((unit) => unit.charCodeAt(0).toString(16).padStart(4, '0'))
      .join('')
    pdf.internal.write('/Span << /ActualText <FEFF' + utf16 + '> >> BDC')
    pdf.setFont(regular).setFontSize(size).text(' ', x, baseline)
    pdf.addImage(
      canvas,
      'PNG',
      x - size / 2,
      baseline - size * 1.35,
      canvas.width / scale,
      canvas.height / scale,
    )
    pdf.internal.write('EMC')
  }
  return { measure, draw }
}

function masthead(pdf, right) {
  // Vector mark from /sealbyte.svg.
  pdf.setFillColor('#58c89a')
  pdf.lines(
    [
      [17, 9.6],
      [-6.8, 3.9],
      [-10.2, -5.8],
      [-10, 5.8],
      [16.8, 9.6],
      [-6.8, 3.8],
      [-17, -9.7],
      [0, -7.7],
    ],
    margin + 12,
    31,
    [0.6, 0.6],
    'F',
    true,
  )
  pdf.setFillColor(accent)
  pdf.lines(
    [
      [17, -9.6],
      [0, -7.7],
      [-17, -9.7],
      [-6.8, 3.9],
      [16.8, 9.6],
      [-10, 5.8],
      [-10.2, -5.8],
      [-6.8, 3.9],
    ],
    margin + 12,
    53.8,
    [0.6, 0.6],
    'F',
    true,
  )
  pdf
    .setFont(bold)
    .setFontSize(15)
    .setTextColor(ink)
    .text('SealByte', margin + 29, 48)
  pdf
    .setFont(mono)
    .setFontSize(9)
    .setTextColor(accent)
    .text('SIGNED REPORT', right, 46, { align: 'right' })
  pdf.setDrawColor(ink).setLineWidth(1.1).line(margin, 63, right, 63)
}

export async function reportPDF(data) {
  const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true, putOnlyUsedFonts: true })
  pdf.setProperties({ title: 'SealByte · Signed report', creator: 'SealByte' })
  await embedFonts(pdf)
  const right = pdf.internal.pageSize.getWidth() - margin
  const bottom = pdf.internal.pageSize.getHeight() - 60
  const width = right - margin
  const heading = { face: bold, color: ink, size: 13 }
  const small = { size: 9.2, color: muted }
  let y = top

  function rows(
    value,
    { face = regular, size = 10.5, color = body, inset = 0, gap = 0, bar = false } = {},
  ) {
    pdf.setFont(face).setFontSize(size)
    const { metadata } = pdf.getFont()
    const lines = []
    for (const raw of value.split(/\r\n?|\n/)) {
      let line = ''
      for (const c of raw) line += c === '\t' ? ' '.repeat(4 - (line.length % 4)) : c
      const fallback = Array.from(line).some((c) => !metadata.characterToGlyph(c.codePointAt(0)))
        ? browserLine(face, size, color)
        : null
      const measure = fallback?.measure ?? ((part) => pdf.getTextWidth(part))
      for (const part of wrap(line, width - inset - 1, measure)) {
        lines.push({
          height: size * 1.44,
          gap: lines.length ? 0 : gap,
          draw(y) {
            if (bar)
              pdf
                .setDrawColor('#67b498')
                .setLineWidth(2)
                .line(margin + 1, y, margin + 1, y + size * 1.44)
            if (!part) return
            const x = margin + inset
            if (fallback) fallback.draw(pdf, part, x, y + size * 1.1)
            else
              pdf
                .setFont(face)
                .setFontSize(size)
                .setTextColor(color)
                .text(part, x, y + size * 1.1)
          },
        })
      }
    }
    return lines
  }

  function nextPage() {
    pdf.addPage()
    y = top
  }

  // Keep ordinary sections intact. For statements longer than a page,
  // break only at measured line boundaries and repeat the finding reference.
  function place(lines, { space = 13, rule = false, continuation = '' } = {}) {
    const height = lines.reduce((sum, line) => sum + line.height + line.gap, 0)
    if (y > top && y + space + height > bottom) nextPage()
    if (y > top) {
      if (rule)
        pdf
          .setDrawColor('#ccd9d3')
          .setLineWidth(0.6)
          .line(margin, y + space / 2, right, y + space / 2)
      y += space
    }
    for (const line of lines) {
      if (y + line.gap + line.height > bottom) {
        nextPage()
        if (continuation) {
          pdf
            .setFont(mono)
            .setFontSize(9)
            .setTextColor(muted)
            .text(continuation, margin, y + 10)
          y += 21
        }
      }
      if (y > top) y += line.gap
      line.draw(y)
      y += line.height
    }
  }

  place([
    ...rows(data.title, { face: bold, color: ink, size: 22 }),
    ...rows('Revision ' + data.revision + '   /   ' + data.mode, { ...small, face: mono, gap: 4 }),
    ...(data.previous ? rows('Previous revision ' + data.previous, { ...small, face: mono }) : []),
  ])
  place([
    ...rows('Executive summary', heading),
    ...rows([data.summary, data.coverage].filter(Boolean).join(' '), { gap: 4 }),
    {
      gap: 11,
      height: 35,
      draw(y) {
        pdf.setFillColor('#f0f6f3').roundedRect(margin, y, width, 35, 4, 4, 'F')
        data.counts.forEach(({ kind, count, label }, i) => {
          const x = margin + 13 + (i * width) / 3
          pdf
            .setFont(bold)
            .setFontSize(14)
            .setTextColor(statusColors[kind])
            .text(String(count), x, y + 22)
          pdf
            .setFontSize(10)
            .setTextColor(body)
            .text(label, x + 18, y + 21)
        })
      },
    },
  ])
  place([
    ...rows(data.complete ? 'Submitted sources' : 'Reviewed documents', heading),
    ...rows(sourcesNote(data), { ...small, gap: 3 }),
    ...data.documents.flatMap(({ name, references, sha256 }) => [
      ...rows(name + '    /    ' + references, { size: 10, face: bold, gap: sha256 ? 1 : 4 }),
      ...(sha256 ? rows('SHA-256 ' + sha256, { ...small, gap: 4 }) : []),
    ]),
  ])
  for (const item of data.findings) {
    const ref = item.number + ' / ' + item.category
    const quote = { size: 9.5, inset: 12, bar: true }
    place(
      [
        ...(item.number === '01' ? rows('Approved findings', { ...heading, size: 15 }) : []),
        {
          gap: item.number === '01' ? 8 : 0,
          height: 14,
          draw(y) {
            pdf
              .setFont(mono)
              .setFontSize(9.5)
              .setTextColor(muted)
              .text(ref, margin, y + 10)
            pdf
              .setFont(bold)
              .setTextColor(statusColors[item.kind])
              .text(kindNames[item.kind], right, y + 10, { align: 'right' })
          },
        },
        ...rows(item.title, { ...heading, size: 12, gap: 3 }),
        ...rows(item.text, { gap: 3 }),
        ...item.citations.flatMap(({ name, quote: text }) => [
          ...rows(name, { ...quote, face: bold, color: accent, gap: 8 }),
          ...rows(text, { ...quote, face: text.includes('\t') ? mono : regular }),
        ]),
        ...(item.citations.length ? [] : rows('No excerpt cited.', { ...small, gap: 4 })),
      ],
      { space: 18, rule: true, continuation: ref + ' (continued)' },
    )
  }
  place([...rows('Remaining limitations', heading), ...rows(data.limitations, { gap: 4 })], {
    space: 18,
    rule: true,
  })
  place(
    [
      ...rows('Approval record', heading),
      ...data.approvals.flatMap(([label, value]) =>
        rows(label + '    /    ' + value, { size: 10, gap: 3 }),
      ),
      ...rows(approvalNote, { ...small, gap: 6 }),
    ],
    { space: 18, rule: true },
  )
  place(
    [
      ...rows('Independent verification', heading),
      ...verificationSteps.flatMap((step, i) => rows(i + 1 + '.  ' + step, { size: 9.5, gap: 4 })),
      ...data.proofs.flatMap(([label, value]) => [
        ...rows(label, { size: 9.5, face: bold, gap: 9 }),
        ...rows(value, { size: 8.8, face: mono }),
      ]),
    ],
    { space: 18, rule: true },
  )

  const pages = pdf.getNumberOfPages()
  for (let number = 1; number <= pages; number++) {
    pdf.setPage(number)
    masthead(pdf, right)
    pdf
      .setDrawColor('#ccd9d3')
      .setLineWidth(0.6)
      .line(margin, bottom + 13, right, bottom + 13)
    pdf.setFont(mono).setFontSize(8.5).setTextColor(muted)
    pdf.text('SHA-256   /   ' + data.hash.slice(0, 16), margin, bottom + 30)
    pdf.text(number + ' / ' + pages, right, bottom + 30, { align: 'right' })
  }
  return pdf.output('blob')
}
