// Evidence limits shared by the server and the browser. A realistic upgrade
// pack includes an audit report, so a single source can be long. The request
// body limit in api/work.js leaves room for JSON escaping and UTF-8.
export const evidenceLimits = Object.freeze({
  documents: 8,
  perDocument: 60000,
  total: 150000,
})

export const formatCount = (n) => n.toLocaleString('en-US')

// Up to 32 signer rows, a revision and a threshold.
export const approvalCitationLimit = 34
