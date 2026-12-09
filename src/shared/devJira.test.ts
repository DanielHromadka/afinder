import { describe, expect, it } from 'vitest'
import { jiraIssueUrl, jiraKeyOf, jiraLink, sanitizeDevJira, sanitizeJiraUrl } from './devJira'

describe('jiraKeyOf', () => {
  it('finds the key in usual branch names', () => {
    expect(jiraKeyOf('feature/FID2507-1234-add-export')).toBe('FID2507-1234')
    expect(jiraKeyOf('PROJ-42')).toBe('PROJ-42')
    expect(jiraKeyOf('bugfix/proj-7_fix')).toBe('PROJ-7')
  })
  it('prefers an upper case key and skips branch words', () => {
    expect(jiraKeyOf('release-2/ABC-9')).toBe('ABC-9')
    expect(jiraKeyOf('release-2')).toBeNull()
    expect(jiraKeyOf('main')).toBeNull()
    expect(jiraKeyOf(null)).toBeNull()
  })
})

describe('sanitizeJiraUrl', () => {
  it('makes a base URL', () => {
    expect(sanitizeJiraUrl('firma.atlassian.net/')).toBe('https://firma.atlassian.net')
    expect(sanitizeJiraUrl('https://jira.firma.cz/jira/browse/ABC-1')).toBe('https://jira.firma.cz/jira')
  })
  it('refuses other schemes and credentials', () => {
    expect(sanitizeJiraUrl('javascript:alert(1)')).toBeNull()
    expect(sanitizeJiraUrl('https://u:p@jira.cz')).toBeNull()
    expect(sanitizeJiraUrl('  ')).toBeNull()
  })
  it('builds issue links and cleans the setting', () => {
    expect(jiraIssueUrl('https://j.cz', 'AB-1')).toBe('https://j.cz/browse/AB-1')
    expect(sanitizeDevJira({ '/a': 'j.cz', '/b': 'file:///x', '': 'j.cz' })).toEqual({ '/a': 'https://j.cz' })
    expect(sanitizeDevJira([1])).toEqual({})
  })
})

describe('jiraLink', () => {
  it('opens only valid keys on http(s)', () => {
    expect(jiraLink('j.cz', 'AB-1')).toBe('https://j.cz/browse/AB-1')
    expect(jiraLink('j.cz', 'ab-1')).toBeNull()
    expect(jiraLink('file:///etc', 'AB-1')).toBeNull()
  })
})
