import { describe, expect, it } from 'vitest'
import { validBrowserOrigin } from './browser-origin'

describe('validBrowserOrigin', () => {
  it('accepts empty values and exact matches with the current origin', () => {
    expect(validBrowserOrigin('', 'https://suma.example.com')).toBe(true)
    expect(validBrowserOrigin('   ', 'https://suma.example.com')).toBe(true)
    expect(validBrowserOrigin('https://suma.example.com', 'https://suma.example.com')).toBe(true)
    expect(validBrowserOrigin('  http://localhost:5173  ', 'http://localhost:5173')).toBe(true)
  })

  it('rejects paths, unsupported schemes, and origins mismatched with current page', () => {
    expect(validBrowserOrigin('https://suma.example.com/', 'https://suma.example.com')).toBe(false)
    expect(validBrowserOrigin('https://suma.example.com/settings', 'https://suma.example.com')).toBe(false)
    expect(validBrowserOrigin('http://suma.example.com', 'https://suma.example.com')).toBe(false)
    expect(validBrowserOrigin('https://other.example.com', 'https://suma.example.com')).toBe(false)
    expect(validBrowserOrigin('ftp://suma.example.com', 'ftp://suma.example.com')).toBe(false)
    expect(validBrowserOrigin('not-a-url', 'https://suma.example.com')).toBe(false)
  })
})
