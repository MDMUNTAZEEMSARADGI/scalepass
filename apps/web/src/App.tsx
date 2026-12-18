import { useState } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { ArrowRight, CalendarDays, Check, MapPin, Ticket } from 'lucide-react'
import { MAX_SEATS_PER_BOOKING, rows, seatsPerRow, type Show } from '../../../packages/types/event.ts'
import { useGetEventsQuery, useCreateHoldMutation } from './eventsApi.ts'
import { HoldDialog } from './HoldDialog.tsx'
import { chooseEvent, clearSeats, toggleSeat } from './booking.ts'
import type { RootState } from './store.ts'
import { rupees } from './currency.ts'

const date = new Intl.DateTimeFormat('en-IN', {
  weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata',
})
const time = new Intl.DateTimeFormat('en-IN', {
  hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata',
})

export function App() {
  const { data, isLoading, isError, refetch } = useGetEventsQuery(undefined, { pollingInterval: 5000 })

  return <>
    <header>
      <div className="wrap flex items-center justify-between">
        <div className="brand flex items-center gap-2">
          <Ticket size={32} strokeWidth={2.6} className="-rotate-12 text-violet-600" />
          ScalePass
        </div>
        <span className="flex items-center gap-2 text-sm font-semibold">
          <MapPin size={17} /> Bengaluru
        </span>
      </div>
    </header>
    <main className="wrap">
      {isLoading ? <p role="status">Loading events…</p>
        : isError && !data ? <p role="alert">Couldn’t load events. <button className="link" onClick={() => refetch()}>Try again</button></p>
        : data?.length ? <BookingPage events={data} refetch={refetch} />
        : <p>No events scheduled.</p>}
    </main>
  </>
}

function BookingPage({ events, refetch }: { events: Show[], refetch: () => void }) {
  const dispatch = useDispatch()
  const { eventId, seats } = useSelector((state: RootState) => state.booking)
  const show = events.find((event) => event.id === eventId) ?? events[0]
  const total = rupees.format(show.priceInRupees * seats.length)
  const atLimit = seats.length >= MAX_SEATS_PER_BOOKING
  const [createHold, hold] = useCreateHoldMutation()
  const [reviewing, setReviewing] = useState(false)

  function reviewSeats() {
    createHold({ eventId: show.id, seats })
    setReviewing(true)
  }

  function closeReview() {
    const status = hold.error && 'status' in hold.error ? hold.error.status : undefined
    if (status !== 429 && status !== 503) dispatch(clearSeats())
    hold.reset()
    setReviewing(false)
  }

  return <div className="layout">
    <section>
      <h2>Upcoming events</h2>
      <div className="posters">
        {events.map((event) => {
          const active = event.id === show.id
          return <button key={event.id} className="poster" aria-pressed={active}
            style={{ backgroundImage: 'url(/' + event.id + '.svg)' }}
            onClick={() => { if (!active) dispatch(chooseEvent(event.id)) }}>
            {active && <span className="tick"><Check size={16} strokeWidth={3} /></span>}
            <strong>{event.name}</strong>
            <span>{date.format(new Date(event.startsAt))} · {event.venue}</span>
          </button>
        })}
      </div>
    </section>
    <section className="panel">
      <div className="details">
        <div className="flex items-center justify-between gap-2">
          <h1>{show.name}</h1>
          <span className="price">{rupees.format(show.priceInRupees)} / seat</span>
        </div>
        <div className="meta flex flex-wrap gap-x-5 gap-y-1">
          <span><CalendarDays size={16} />{date.format(new Date(show.startsAt))} · {time.format(new Date(show.startsAt))}</span>
          <span><MapPin size={16} />{show.venue}</span>
        </div>
      </div>
      <div className="map">
        <p role="status" className="mb-4 text-center text-sm text-slate-600">
          <strong className="text-violet-700">{seats.length} of {MAX_SEATS_PER_BOOKING} seats selected</strong>
          {atLimit && ' · Deselect a seat to choose another.'}
        </p>
        <div className="stage">Stage</div>
        {rows.map((row) => <div className="row" key={row}>
          <span>{row}</span>
          {Array.from({ length: seatsPerRow }, (_, index) => {
            const id = row + (index + 1)
            const sold = show.unavailable.includes(id)
            const held = show.held.includes(id)
            const selected = seats.includes(id)
            const status = sold ? 'sold' : held ? 'held' : ''
            return <button key={id} className={'seat ' + status}
              disabled={!selected && (sold || held || atLimit)}
              aria-label={'Seat ' + id + (status ? ', ' + status : '')} aria-pressed={selected}
              onClick={() => dispatch(toggleSeat(id))}>{index + 1}</button>
          })}
          <span>{row}</span>
        </div>)}
        <div className="legend flex flex-wrap justify-center gap-3 sm:gap-5">
          <span><i />Available</span><span><i className="chosen" />Selected</span><span><i className="held" />Held</span><span><i className="taken" />Sold</span>
        </div>
      </div>
      <div className="summary flex items-center justify-between gap-3">
        <div aria-live="polite" className="min-w-0">
          <strong>{seats.length ? total : 'Select seats'}</strong>
          {seats.length > 0 && <button className="link ml-3" onClick={() => dispatch(clearSeats())}>Clear</button>}
          <p>{seats.length ? seats.join(', ') : 'Choose from the map above'}</p>
        </div>
        <button className="primary" disabled={!seats.length} onClick={reviewSeats}>
          Hold &amp; review <ArrowRight size={18} />
        </button>
      </div>
    </section>
    {reviewing && <HoldDialog showName={show.name} hold={hold.data} holdError={hold.error}
      onClose={closeReview} onRetry={reviewSeats} refreshSeats={refetch} />}
  </div>
}
