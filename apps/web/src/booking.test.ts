import { test } from 'node:test'
import assert from 'node:assert/strict'
import booking, { chooseEvent, toggleSeat, clearSeats } from './booking.ts'
import { store } from './store.ts'
import { eventsApi } from './eventsApi.ts'

test('select, deselect and clear seats', () => {
  let draft = booking(undefined, toggleSeat('B1'))
  draft = booking(draft, toggleSeat('B2'))
  assert.deepEqual(draft.seats, ['B1', 'B2'])
  draft = booking(draft, toggleSeat('B1'))
  assert.deepEqual(draft.seats, ['B2'])
  assert.deepEqual(booking(draft, clearSeats()).seats, [])
})

test('a draft ignores a fifth seat but allows swapping a selected seat', () => {
  let draft = booking(undefined, chooseEvent('sundown'))
  for (const id of ['D1', 'D2', 'D3', 'D4', 'D5']) {
    draft = booking(draft, toggleSeat(id))
  }
  assert.deepEqual(draft.seats, ['D1', 'D2', 'D3', 'D4'])

  draft = booking(draft, toggleSeat('D2'))
  draft = booking(draft, toggleSeat('D5'))
  assert.deepEqual(draft.seats, ['D1', 'D3', 'D4', 'D5'])
})

test('only switching events clears the draft', () => {
  const show = booking(undefined, chooseEvent('orbit'))
  const draft = booking(show, toggleSeat('C1'))
  assert.deepEqual(booking(draft, chooseEvent('orbit')), draft)
  assert.deepEqual(booking(draft, chooseEvent('coast')), { eventId: 'coast', seats: [] })
})

test('selecting seats keeps the event cache and makes no additional requests', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json([]))
  // Node needs an absolute URL for the relative API path used by the browser.
  const BrowserRequest = class extends Request {
    constructor(input: string | URL | Request, init?: RequestInit) {
      super(typeof input === 'string' ? new URL(input, 'http://localhost') : input, init)
    }
  }
  const original = globalThis.Request
  globalThis.Request = BrowserRequest
  t.after(() => {
    globalThis.Request = original
    store.dispatch(eventsApi.util.resetApiState())
  })
  const endpoint = eventsApi.endpoints.getEvents
  await store.dispatch(endpoint.initiate()).unwrap()
  store.dispatch(toggleSeat('A1'))
  await store.dispatch(endpoint.initiate()).unwrap()
  assert.equal(fetchMock.mock.callCount(), 1)
})
