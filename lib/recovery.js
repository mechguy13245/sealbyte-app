import { Inngest } from 'inngest'

export function recoveryClient(env = process.env) {
  return new Inngest({
    id: 'sealbyte-evidence',
    isDev: false,
    eventKey: env.INNGEST_EVENT_KEY,
    signingKey: env.INNGEST_SIGNING_KEY,
  })
}

export const eventName = 'sealbyte/evidence.queued'
export function scheduler(env = process.env) {
  if (!env.INNGEST_EVENT_KEY || !env.INNGEST_SIGNING_KEY) return undefined
  const client = recoveryClient(env)
  return async (id) => client.send({ name: eventName, id: 'queued-' + id, data: { id } })
}
