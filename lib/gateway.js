// This adapter is reachable only by explicit per-review opt-in and host configuration.
export function externalEditor(config) {
  if (!config.generator || !config.gatewayKey) return undefined
  return async ({ system, prompt }) => {
    const res = await fetch('https://ai-gateway.vercel.sh/v1/chat/completions', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.gatewayKey },
      body: JSON.stringify({
        model: config.generator,
        temperature: 0,
        max_tokens: 2400,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: prompt },
        ],
      }),
    })
    if (!res.ok) throw Error('External editing failed')
    const body = await res.json()
    return JSON.parse(body.choices[0].message.content)
  }
}
