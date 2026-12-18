import assert from 'node:assert/strict'

const origin = 'http://web'
const page = await fetch(origin)
assert.equal(page.status, 200)
const html = await page.text()
assert.match(html, /<title>ScalePass/)
const bundlePath = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
assert.ok(bundlePath, 'Vite bundle missing from index.html')
const bundle = await fetch(origin + bundlePath)
assert.equal(bundle.status, 200)
assert.match(bundle.headers.get('content-type') ?? '', /javascript/)
await bundle.body?.cancel()

const events = await fetch(origin + '/api/events')
assert.equal(events.status, 200)
assert.equal((await events.json()).length, 3)
assert.ok(['HIT', 'MISS', 'COALESCED'].includes(events.headers.get('x-cache')))
console.log('Smoke test passed: React page, JavaScript bundle and three events through Nginx.')
