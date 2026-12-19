import { supabaseMeter } from './usage.js'
import { reviewSchema } from './reasoning.js'

const excerptSchema = {
  type: 'json_schema',
  json_schema: {
    name: 'sealbyte_excerpts',
    strict: true,
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['edits'],
      properties: {
        edits: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: { id: { type: 'string' }, excerpt: { type: 'string' } },
            required: ['id', 'excerpt'],
          },
        },
      },
    },
  },
}

export class GatewayLimit extends Error {}

// Keep endpoint selection server-side. Never forward a key on a redirect or
// substitute a different provider when an authorized editor fails.
export function externalEditor(config, { send = fetch, meter } = {}) {
  if (!config.generator || !config.gatewayKey) return undefined
  const mastra = config.gateway === 'Mastra'
  const url = mastra
    ? 'https://gateway-api.mastra.ai/v1/chat/completions'
    : 'https://ai-gateway.vercel.sh/v1/chat/completions'
  return async ({ system, prompt, reasoning = false }) => {
    if (reasoning && (!mastra || reasoning !== true)) throw Error('Semantic review requires Mastra')
    let day
    if (mastra) {
      if (!config.projectId) throw Error('Missing gateway project')
      if (!meter && config.databaseUrl) meter = supabaseMeter(config)
      if (!meter && config.hosted) throw Error('Missing usage meter')
      if (meter) {
        day = await meter.reserve()
        if (!day) throw new GatewayLimit()
      }
    }
    const res = await send(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.gatewayKey },
      body: JSON.stringify({
        model: config.generator,
        ...(!mastra && { temperature: 0 }),
        max_tokens: 2400,
        response_format: reasoning ? reviewSchema : mastra ? excerptSchema : { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: prompt },
        ],
      }),
    })
    if (!res.ok) throw Error('External editing failed')
    if (mastra && res.headers.get('x-gateway-project') !== config.projectId)
      throw Error('Gateway project mismatch')
    const body = await res.json()
    const result = JSON.parse(body.choices[0].message.content)
    if (day) {
      // A lost metrics update must never cause a second charge. The reservation stands.
      await meter.complete(day, body.usage).catch(() => console.warn('Usage summary update failed'))
    }
    return result
  }
}
