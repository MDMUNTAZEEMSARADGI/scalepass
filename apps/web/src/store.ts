import { configureStore } from '@reduxjs/toolkit'
import booking from './booking.ts'
import { eventsApi } from './eventsApi.ts'

export const store = configureStore({
  reducer: {
    booking,
    [eventsApi.reducerPath]: eventsApi.reducer,
  },
  middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(eventsApi.middleware),
})

export type RootState = ReturnType<typeof store.getState>
