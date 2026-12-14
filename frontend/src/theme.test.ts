import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyTheme, readTheme, saveTheme } from './theme'

afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('主题偏好', () => {
  it('优先恢复有效用户偏好', () => {
    localStorage.setItem('cutpilot.theme', 'light')
    expect(readTheme()).toBe('light')
    localStorage.setItem('cutpilot.theme', 'dark')
    expect(readTheme()).toBe('dark')
  })
  it('无偏好或非法值时跟随系统', () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })))
    localStorage.setItem('cutpilot.theme', 'invalid')
    expect(readTheme()).toBe('light')
  })
  it('storage 被拒绝时仍可以切换', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied') })
    expect(() => saveTheme('light')).not.toThrow()
    expect(document.documentElement.dataset.mode).toBe('light')
    expect(document.documentElement.style.colorScheme).toBe('light')
  })
  it('同步 color-scheme、dark class 和存储', () => {
    saveTheme('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(localStorage.getItem('cutpilot.theme')).toBe('dark')
    applyTheme('light')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })
})
