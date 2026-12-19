import { copyFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { basename } from 'node:path'

const revision = '751bff37182d3f1213fa05d7196b954e230abad9'
const artifacts = {
  'tokenizer.json': 'da0e79933b9ed51798a3ae27893d3c5fa4a201126cef75586296df9b4d2c62a0',
  'tokenizer_config.json': '9261e7d79b44c8195c1cada2b453e55b00aeb81e907a6664974b4d7776172ab3',
  'onnx/model_quantized.onnx': 'afdb6f1a0e45b715d0bb9b11772f032c399babd23bfc31fed1c170afc848bdb1',
}
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
await mkdir('model-assets', { recursive: true })
for (const [name, expected] of Object.entries(artifacts)) {
  const path = 'model-assets/' + basename(name)
  const cached = await readFile(path).catch(() => null)
  if (cached && digest(cached) === expected) continue
  console.log('Fetching pinned model asset', name)
  for (let i = 0; i < 3; i++) {
    try {
      const response = await fetch(
        'https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/' +
          revision +
          '/' +
          name +
          '?download=true',
        { signal: AbortSignal.timeout(120000) },
      )
      if (!response.ok) throw new Error('Model download failed (' + response.status + ')')
      const bytes = Buffer.from(await response.arrayBuffer())
      if (digest(bytes) !== expected) throw new Error('Model integrity check failed')
      const tmp = path + '.' + process.pid + '.tmp'
      await writeFile(tmp, bytes)
      await rename(tmp, path)
      break
    } catch (e) {
      if (i === 2) throw e
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)))
    }
  }
}
console.log('MiniLM weights and tokenizer verified.')
for (const ext of ['mjs', 'wasm']) {
  const name = 'ort-wasm-simd-threaded.' + ext
  await copyFile('node_modules/onnxruntime-web/dist/' + name, 'model-assets/' + name)
}
