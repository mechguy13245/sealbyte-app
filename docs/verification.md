# Verify a SealByte report

Keep the downloaded JSON. A printed copy omits the machine-readable signature. Successful verification establishes that the deployment signed the exact approved report. The two names record decisions from distinct browser sessions. Confirm the reviewers’ identities separately before relying on their authority. The assessment covers the supplied release documents and makes no guarantee of software safety.

## Check a saved file

Use the deployment address established with the issuer. Avoid taking an address or trust key from the file under review. To save the current public key, set `SEALBYTE_ORIGIN` to that trusted HTTPS origin and run the following command with Node 22. Save each trusted key with its deployment and date so older reports remain verifiable after key rotation.

```sh
node --input-type=module - <<'NODE'
import { createPublicKey } from 'node:crypto'
import { writeFileSync } from 'node:fs'

const url = new URL('/api/work', process.env.SEALBYTE_ORIGIN)
if (url.protocol !== 'https:') throw new Error('Use the trusted HTTPS origin')
const response = await fetch(url, { redirect: 'error' })
if (!response.ok) throw new Error('Public key unavailable')
const { publicKey } = await response.json()
if (createPublicKey(publicKey).asymmetricKeyType !== 'ed25519') throw new Error('Unexpected key type')
writeFileSync('trusted.pem', publicKey, { flag: 'wx' })
NODE
```

From a trusted checkout, run the offline check with the saved key and downloaded file. This command requires only Node. A failed check exits with a nonzero status. Investigate any failure with the issuer before accepting the file.

```sh
node --input-type=module - ./report.json ./trusted.pem <<'NODE'
import { readFileSync } from 'node:fs'
import { verify } from './lib/review.js'

const { report, signed } = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const trustedKey = readFileSync(process.argv[3], 'utf8')
if (!verify(report, signed, trustedKey)) throw new Error('Report verification failed')
console.log('Verified', signed.hash)
NODE
```

## Format for independent verifiers

1. Parse the top-level `report` and `signed` objects. Require `signed.publicKey` to equal the independently trusted Ed25519 SPKI PEM string, including its final line feed.
2. Serialize the entire `report` recursively. Sort each object's keys by UTF-16 code units in ascending order. Preserve array order. Use ECMAScript `JSON.stringify` for key strings and primitive values. Join elements with commas and keys to values with a colon. Use no whitespace outside strings and preserve Unicode without normalization.
3. Encode that serialization as UTF-8. Require its SHA-256 digest in lowercase hexadecimal to equal `signed.hash`. The `report.digest` field identifies the evidence snapshot separately.
4. Decode `signed.signature` as standard padded base64. Verify the 64-byte Ed25519 signature against the same UTF-8 bytes using the trusted public key.

Production share links require an approved Google account as well as the active link. Eligible recipients can read the report, including approved excerpts and source names. Reissuing a link invalidates the prior one. Shares expire after at most 72 hours. Reviewer invitations expire after at most 24 hours and grant full evidence access to the first eligible independent reviewer who accepts. Neither type of link outlives the record. Revoking a share stops future reads through that link. Previously downloaded copies remain usable, and verifying a downloaded report does not require sign-in.
