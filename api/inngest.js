import { serve } from 'inngest/node'
import { workspace } from '../lib/service.js'
import { settings } from '../lib/config.js'
import { recoveryClient, eventName } from '../lib/recovery.js'

export function recoveryHandler(config, client) {
  const jobs = workspace(config)
  const resume = client.createFunction(
    {
      id: 'resume-evidence-review',
      triggers: [{ event: eventName }],
      retries: 2,
      concurrency: 2,
    },
    async ({ event, step }) => {
      await step.sleep('wait-for-interactive-review', '3m')
      const outcome = await step.run('resume-interrupted-inference', () => jobs.recover(event.data.id))
      if (outcome !== 'busy') return outcome
      await step.sleep('wait-for-remaining-lease', '2m')
      return step.run('check-delayed-inference', () => jobs.recover(event.data.id))
    },
  )
  return serve({ client, functions: [resume], enableUnauthedSync: false, servePath: '/api/inngest' })
}

let handler
export default async function inngest(req, res) {
  if (
    !process.env.INNGEST_SIGNING_KEY ||
    !process.env.INNGEST_EVENT_KEY ||
    process.env.VERCEL_ENV !== 'production'
  ) {
    res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    return res.end(JSON.stringify({ error: 'Background recovery is disabled.' }))
  }
  handler ??= recoveryHandler(settings(), recoveryClient())
  return handler(req, res)
}
