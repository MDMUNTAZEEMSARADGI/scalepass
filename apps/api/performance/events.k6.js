import http from 'k6/http'
import { check, sleep } from 'k6'
import { Counter } from 'k6/metrics'

const targets = __ENV.TARGETS.split(',')
const hits = new Counter('event_hits')
const misses = new Counter('event_misses')
const shared = new Counter('event_coalesced')
const bypasses = new Counter('event_bypasses')

export const options = {
  scenarios: {
    readers: { executor: 'per-vu-iterations', vus: 20, iterations: 10, maxDuration: '45s' },
  },
  thresholds: {
    http_reqs: ['count==200'],
    http_req_failed: ['rate==0'],
    checks: ['rate==1'],
    http_req_duration: ['p(95)<1000'],
  },
}

export default function () {
  // Assign alternating virtual users to the two local API instances.
  const target = targets[(__VU - 1) % targets.length]
  const response = http.get(target + '/api/events', { timeout: '5s', redirects: 0 })
  const status = response.headers['X-Cache']
  check(response, {
    'HTTP 200': (r) => r.status === 200,
    'three demo shows': (r) => r.status === 200 && r.json().length === 3,
    'cache outcome present': () => ['HIT', 'MISS', 'COALESCED', 'BYPASS'].includes(status),
  })
  hits.add(status === 'HIT' ? 1 : 0)
  misses.add(status === 'MISS' ? 1 : 0)
  shared.add(status === 'COALESCED' ? 1 : 0)
  bypasses.add(status === 'BYPASS' ? 1 : 0)
  sleep(0.1)
}

// The Node runner adds the actual SQL query count to this k6 summary.
export function handleSummary({ metrics }) {
  const value = (name, field = 'count') => metrics[name].values[field]
  const summary = {
    requests: value('http_reqs'),
    failures: value('http_req_failed', 'passes'),
    hits: value('event_hits'),
    misses: value('event_misses'),
    shared: value('event_coalesced'),
    bypasses: value('event_bypasses'),
    p95ms: Math.round(value('http_req_duration', 'p(95)') * 100) / 100,
    rps: Math.round(value('http_reqs', 'rate') * 10) / 10,
  }
  return { stdout: JSON.stringify(summary) }
}
