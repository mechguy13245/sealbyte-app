export async function call(action, payload = {}) {
  const response = await fetch('/api/work', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...payload, action }),
    cache: 'no-store',
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data)
    throw Object.assign(
      new Error(data?.error || 'The service did not respond. Refresh to check your review.'),
      { status: response.status },
    )
  return data
}
