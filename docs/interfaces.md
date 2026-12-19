# Interfaces

All server modules use ES modules and named exports. Times are ISO strings. The browser imports call(action, payload = {}) from ./api.js. It POSTs JSON to /api/work with {action,...payload}. Session identity is bound to an opaque HttpOnly same-site cookie. API errors throw Error with .status. All returns below are objects.

## Engine

lib/engine.js exports async analyze(input, { embed, model, generate }). input = {title,revision,mode:'light'|'standard',documents:[{name,text}]}. Limits 1–8 nonempty public or authorized plain text documents (.md, .txt, .json, .csv or pasted notes) totalling 32,000 characters. Revision is a release or commit identifier, 3–100 chars, title 2–100 chars. Each source name 1–100 chars. Text is never HTML. embed(arrayOfStrings) returns Promise<number[][]> of normalized embeddings. model is a display string. Optional generate({system,prompt}) returns Promise<object> of parsed JSON. Only supplied when explicitly authorized. Use it for optional grounded rewriting of pre-existing draft observations only. The default AI path must work with real embeddings alone.

Engine returns {summary:string, observations:[{id:string,title:string,category:string,kind:'supported'|'gap'|'conflict',draft:string,question:string,citations:[{source:number,quote:string}]}],metrics:{model:string,passages:number,durationMs:number,...}}. 3–10 observations, source is zero-based document index, quotes must be exact substrings. A gap may have zero citations. No placeholder output on inference failure.

## Record and lifecycle

Root service creates {id,title,revision,mode,documents,createdAt,updatedAt,version:1,status:'queued',digest,ownerId,previous?:{id,revision,digest},...}. The service owns concurrency, version increments, timestamps and storage. It populates status 'running' then 'failed' with error or 'review' with analysis = engine result. Do not expose ownerId, peerId, invitation or share secret hashes or internal lease fields. Role is 'lead'|'peer'. The remaining statuses are 'peer','returned','signed'. The browser sees the above public fields plus role, analysis, decisions (object keyed by observation id with {verdict:'accept'|'edit'|'exclude',text,reason}), leadName, peerName, feedback, report and signed. A record can have feedback from a prior peer review. All actions acting on a record require id. All mutations except join require version.

lib/review.js exports transition(record, action, payload, ctx) mutating the server record in place, sync or async. Handles 'decide', 'submit', 'join', 'return', 'sign', 'share', 'unshare'. ctx = { actor:string, now:string, privateKey:KeyObject (Ed25519), publicKey:string (PEM) }. Throws Error with .status for rejection. Return {} or {token} for submit and share. Peer is bound to a separate actor via one-use token. Invitation and share tokens expire. Share is read-only on signed records only. Exports view(record,actor) returning the authorized browser record with role, and sharedView(record,token) returning only {report,signed} or throwing. Allowlist view fields. Exports verify(report,signed) for server signature check. report = {title,revision,mode,digest,leadName,peerName,issuedAt,summary,items:[{id,title,category,kind,text,citations:[{name,quote}]}],previous?}. signed = {hash,signature,publicKey}. Seal the canonical JSON of the report. No raw evidence, private decision or excluded statement in client report, including summary. Never put peer, share or session secrets in a report.

## UI and API

Start at / and keep routes via hash. web/main.jsx loads from index.html, stylesheet owned by UI. Deep link formats #review/ID, #invite/ID/TOKEN and #report/ID/TOKEN. The client uses only the following actions. All actions except list, shared, verify, remove return {record} plus optional {token}. Peer join must require explicit user action. Invite and share URLs must be copyable.

- list → {records:[{id,title,revision,status,updatedAt,role}],model:string,generationAvailable:boolean}. Initialize session before other calls. Send {history:false} to skip loading records when only the session or model metadata is needed.
- create {title,revision,mode,documents,allowExternal:boolean,previousId?:string} → queued record. previousId for a separate reassessment of a signed record, lead only.
- run {id,version} → synchronously analyze a queued or failed record, or resume expired run. Auto-call after create. Show real pending state. Refresh using get {id}. Network timeout recovery must not silently resubmit a completed run.
- decide {id,version,observationId,verdict,text?,reason?}. Edit needs replacement text, exclude needs reason.
- submit {id,version,name} by lead after all decisions. Returns token for a new peer invitation. Reissue via submit while status peer if not joined yet. Joined peers stay bound after a return. When resubmitting to same peer, token can be omitted.
- join {id,token}, return {id,version,name,feedback}, sign {id,version,name} by peer.
- share {id,version} by lead → token to read approved edition. unshare {id,version} revokes. shared {id,token} → {report,signed}. Download as JSON {report,signed}, plus browser print stylesheet for PDF. verify {report,signed} → {valid:boolean}, pinned to firm's trusted public key. remove {id,version} lead only → {removed:true}.
- All identities are private browser sessions. Separate browser profiles are required for peer review. Display the access boundary, the model and evidence policy to users. No invented customer data. No externally published material.
