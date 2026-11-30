import { describe, expect, it } from 'vitest'
import { devUrl } from './devBrowser'

describe('devUrl', () => {
  it('turns ports and hosts into local addresses', () => {
    expect(devUrl('5173')).toBe('http://localhost:5173/')
    expect(devUrl('3000/admin?x=1')).toBe('http://localhost:3000/admin?x=1')
    expect(devUrl('localhost:8080')).toBe('http://localhost:8080/')
    expect(devUrl(' http://127.0.0.1:8000/a ')).toBe('http://127.0.0.1:8000/a')
  })

  it('refuses anything that is not a local dev server', () => {
    for (const bad of ['', 'example.com', 'https://localhost:5173', 'http://localhost', 'http://evil.com:3000', 'file:///etc/passwd', 'javascript:alert(1)', 'http://localhost.evil.com:3000']) expect(devUrl(bad)).toBeNull()
  })
})
