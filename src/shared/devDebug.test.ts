import { describe, expect, it } from 'vitest'
import { breakpointUrlRegex, DEBUGGABLE, fileFromUrl, formatValue, inspectorUrl, isInspectorNoise } from './devDebug'

describe('devDebug', () => {
  it('finds the inspector address and its chatter', () => {
    expect(inspectorUrl('Debugger listening on ws://127.0.0.1:53211/1f2e-aa\nFor help, see: https://nodejs.org/en/docs/inspector')).toBe('ws://127.0.0.1:53211/1f2e-aa')
    expect(inspectorUrl('hello')).toBeNull()
    expect(isInspectorNoise('Debugger attached.')).toBe(true)
    expect(isInspectorNoise('Waiting for the debugger to disconnect...')).toBe(true)
    expect(isInspectorNoise('total: 121')).toBe(false)
  })

  it('formats values like a Variables pane', () => {
    expect(formatValue({ type: 'string', value: 'a"b' })).toBe('"a\\"b"')
    expect(formatValue({ type: 'number', value: 121 })).toBe('121')
    expect(formatValue({ type: 'number', unserializableValue: 'NaN' })).toBe('NaN')
    expect(formatValue({ type: 'object', subtype: 'null', value: null })).toBe('null')
    expect(formatValue({ type: 'object', subtype: 'array', className: 'Array', description: 'Array(3)', objectId: '1' })).toBe('Array(3)')
    expect(formatValue({ type: 'function', description: 'function withVat(net) {\n  return net\n}' })).toBe('ƒ withVat(net)')
    expect(formatValue({ type: 'undefined' })).toBe('undefined')
    expect(formatValue({ type: 'string', value: 'x'.repeat(500) })).toHaveLength(200)
  })

  it('maps file URLs and matches breakpoints both ways', () => {
    expect(fileFromUrl('file:///Users/me/my%20app/a.js')).toBe('/Users/me/my app/a.js')
    expect(fileFromUrl('file:///C:/app/a.js')).toBe('C:/app/a.js')
    expect(fileFromUrl('node:internal/x')).toBe('node:internal/x')
    const re = new RegExp(breakpointUrlRegex('/Users/me/my app/a.js'))
    expect(re.test('file:///Users/me/my%20app/a.js')).toBe(true)
    expect(re.test('/Users/me/my app/a.js')).toBe(true)
    expect(re.test('file:///Users/me/my%20app/a.jsx')).toBe(false)
    expect(new RegExp(breakpointUrlRegex('C:\\app\\a.js')).test('file:///C:/app/a.js')).toBe(true)
    expect(['a.js', 'b.mjs', 'c.cts', 'd.ts'].every((f) => DEBUGGABLE.test(f)) && !DEBUGGABLE.test('e.py')).toBe(true)
  })
})
