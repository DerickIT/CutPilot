import '@testing-library/jest-dom/vitest'

const activeIntervals = new Set<number>()
const nativeSetInterval = window.setInterval.bind(window)
const nativeClearInterval = window.clearInterval.bind(window)

window.setInterval = ((handler: TimerHandler, timeout?: number) => {
  const id = nativeSetInterval(handler, timeout)
  activeIntervals.add(id)
  return id
}) as typeof window.setInterval

window.clearInterval = ((id?: number) => {
  if (id !== undefined) activeIntervals.delete(id)
  nativeClearInterval(id)
}) as typeof window.clearInterval

afterAll(() => {
  for (const id of activeIntervals) nativeClearInterval(id)
  activeIntervals.clear()
})
