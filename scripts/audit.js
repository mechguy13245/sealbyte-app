import { readFileSync } from 'node:fs'
import { intake } from '../lib/intake.js'
import { analyze } from '../lib/engine.js'
import { MODEL, embed } from '../lib/model.js'

try {
  const input = intake(JSON.parse(readFileSync(process.argv[2] || 0, 'utf8')))
  if (input.allowExternal || input.previousId)
    throw Error('The offline CLI accepts standalone local reviews only.')
  const result = await analyze(input, { model: MODEL, embed })
  console.log(JSON.stringify({ revision: input.revision, ...result }, null, 2))
} catch (error) {
  console.error(error instanceof SyntaxError ? 'Expected a JSON release record.' : error.message)
  process.exitCode = 1
}
