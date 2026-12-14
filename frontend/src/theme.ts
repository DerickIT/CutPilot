export type Theme = 'light' | 'dark'
const storageKey = 'cutpilot.theme'

export function readTheme(): Theme {
  try {
    const saved = localStorage.getItem(storageKey)
    if (saved === 'light' || saved === 'dark') return saved
  } catch { /* UI preferences are optional when storage is unavailable. */ }
  try {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.mode = theme
  document.documentElement.classList.toggle('dark', theme === 'dark')
  document.documentElement.style.colorScheme = theme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f5f7fb' : '#101724')
}

export function saveTheme(theme: Theme): void {
  applyTheme(theme)
  try { localStorage.setItem(storageKey, theme) } catch { /* Keep switching usable without storage. */ }
}
