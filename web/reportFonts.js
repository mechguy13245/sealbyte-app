import regular from '@fontsource/inter/files/inter-latin-400-normal.woff?url'
import semibold from '@fontsource/inter/files/inter-latin-600-normal.woff?url'
import mono from '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff?url'

// Fontsource ships WOFF, while jsPDF subsets TrueType. Restore the sfnt
// directory and inflate each WOFF 1 table from these bundled assets only.
async function trueType(url) {
  const response = await fetch(url, { mode: 'same-origin', referrerPolicy: 'no-referrer' })
  if (!response.ok) throw Error('The report font is unavailable.')
  const bytes = new Uint8Array(await response.arrayBuffer())
  const source = new DataView(bytes.buffer)
  if (source.getUint32(0) !== 0x774f4646 || source.getUint32(4) !== 0x10000) {
    throw Error('Expected a TrueType font in a WOFF 1 container.')
  }
  const count = source.getUint16(12)
  const font = new Uint8Array(source.getUint32(16))
  const header = new DataView(font.buffer)
  const power = Math.floor(Math.log2(count))
  header.setUint32(0, source.getUint32(4))
  header.setUint16(4, count)
  header.setUint16(6, 16 * 2 ** power)
  header.setUint16(8, power)
  header.setUint16(10, 16 * (count - 2 ** power))
  let offset = 12 + count * 16
  for (let i = 0; i < count; i++) {
    const entry = 44 + i * 20
    const start = source.getUint32(entry + 4)
    const compressed = source.getUint32(entry + 8)
    const length = source.getUint32(entry + 12)
    const dest = 12 + i * 16
    header.setUint32(dest, source.getUint32(entry))
    header.setUint32(dest + 4, source.getUint32(entry + 16))
    header.setUint32(dest + 8, offset)
    header.setUint32(dest + 12, length)
    let data = bytes.subarray(start, start + compressed)
    if (compressed < length) {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'))
      data = new Uint8Array(await new Response(stream).arrayBuffer())
    }
    font.set(data, offset)
    offset += Math.ceil(length / 4) * 4
  }
  let binary = ''
  for (let i = 0; i < font.length; i += 8192) {
    binary += String.fromCharCode(...font.subarray(i, i + 8192))
  }
  return binary
}

export async function embedFonts(pdf) {
  const fonts = await Promise.all([regular, semibold, mono].map(trueType))
  for (const [index, name] of ['Inter', 'Inter-SemiBold', 'IBMPlexMono'].entries()) {
    pdf.addFileToVFS(name + '.ttf', fonts[index])
    pdf.addFont(name + '.ttf', name, 'normal')
  }
}
