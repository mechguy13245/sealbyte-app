import {
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { accessSettings } from './access.js'

function localCredentials(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const path = join(dir, 'keys.json')
  try {
    const privateKey = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' })
    writeFileSync(
      path,
      JSON.stringify({
        APP_KEY: randomBytes(32).toString('base64'),
        SIGNING_KEY: Buffer.from(privateKey).toString('base64'),
      }),
      { mode: 0o600, flag: 'wx' },
    )
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  return JSON.parse(readFileSync(path, 'utf8'))
}

function editorSettings(env, hosted) {
  // Partial Mastra configuration must never fall through to another provider.
  if (env.MASTRA_GATEWAY_API_KEY || env.MASTRA_PROJECT_ID || env.MASTRA_MODEL) {
    const dailyLimit = Number(env.MASTRA_DAILY_LIMIT || 100)
    const databaseUrl = env.SEALBYTE_DATABASE_URL
    const databaseCA = env.SEALBYTE_DATABASE_CA
    if (
      !env.MASTRA_GATEWAY_API_KEY ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(env.MASTRA_PROJECT_ID || '') ||
      !/^[a-z0-9.-]+\/[a-z0-9._-]+$/i.test(env.MASTRA_MODEL || '') ||
      !Number.isSafeInteger(dailyLimit) ||
      dailyLimit < 1 ||
      (hosted && (!databaseUrl || !databaseCA))
    )
      return { generator: null }
    return {
      generator: env.MASTRA_MODEL,
      gateway: 'Mastra',
      projectId: env.MASTRA_PROJECT_ID,
      gatewayKey: env.MASTRA_GATEWAY_API_KEY,
      databaseUrl,
      databaseCA,
      dailyLimit,
    }
  }
  const generator = env.AI_MODEL && env.AI_GATEWAY_API_KEY ? env.AI_MODEL : null
  return { generator, gatewayKey: generator ? env.AI_GATEWAY_API_KEY : null }
}

export function settings(env = process.env) {
  const hosted = env.VERCEL === '1' || Boolean(env.VERCEL_ENV)
  if (hosted && (env.VERCEL_ENV !== 'production' || !env.BLOB_READ_WRITE_TOKEN))
    throw Error('Production storage required')
  const dir = hosted ? null : resolve(env.SEALBYTE_DIR || '.local')
  const { APP_KEY, SIGNING_KEY } = hosted ? env : localCredentials(dir)
  const secret = Buffer.from(APP_KEY, 'base64')
  const privateKey = createPrivateKey(Buffer.from(SIGNING_KEY, 'base64'))
  if (secret.length !== 32 || privateKey.asymmetricKeyType !== 'ed25519')
    throw Error('Invalid workspace keys')
  const publicKey = createPublicKey(privateKey).export({ type: 'spki', format: 'pem' })
  const origin = hosted
    ? new URL(env.APP_ORIGIN || 'https://sealbyte-app.vercel.app').origin
    : 'http://127.0.0.1:' + (env.PORT || 3000)
  // The public website may submit access requests and nothing else.
  const websites = (
    env.SEALBYTE_WEBSITE_ORIGINS ?? (hosted ? 'https://www.sealbyte.org,https://sealbyte.org' : '')
  )
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => new URL(value).origin)
  return {
    dir,
    hosted,
    origin,
    websiteOrigins: new Set(websites.filter((value) => value !== origin)),
    secret,
    privateKey,
    publicKey,
    blobToken: hosted ? env.BLOB_READ_WRITE_TOKEN : null,
    revision: hosted ? env.VERCEL_GIT_COMMIT_SHA : 'local',
    access: accessSettings(env, hosted),
    ...editorSettings(env, hosted),
  }
}

export function mac(config, purpose, value) {
  return createHmac('sha256', config.secret)
    .update(purpose + '|' + value)
    .digest('base64url')
}

export function session(config, req, res, initialize = false) {
  const secure = config.hosted
  const name = (secure ? '__Host-' : '') + 'sealbyte_v1'
  const cookie = (req.headers.cookie || '')
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(name + '='))
    ?.slice(name.length + 1)
  const match = /^([\w-]{43})\.(\d{13})\.([\w-]{43})$/.exec(cookie || '')
  let identity
  if (
    match &&
    Number(match[2]) > Date.now() &&
    timingSafeEqual(Buffer.from(match[3]), Buffer.from(mac(config, 'device', match[1] + '.' + match[2])))
  ) {
    identity = match[1]
  } else {
    if (!initialize) return null
    identity = randomBytes(32).toString('base64url')
  }
  const value = identity + '.' + (Date.now() + 2592000000)
  res.setHeader(
    'Set-Cookie',
    name +
      '=' +
      value +
      '.' +
      mac(config, 'device', value) +
      '; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000' +
      (secure ? '; Secure' : ''),
  )
  return mac(config, 'actor', identity)
}
