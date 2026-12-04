import { describe, it, expect } from 'vitest'
import { parseStoredPins } from './menu-pin'

const ID = '0b6f3c1e-1234-4abc-9def-0123456789ab'

describe('parseStoredPins', () => {
  it('reads the stored pins', () => {
    const pins = [{ kind: 'strikk', projectId: ID, name: 'Glitterbluse mini' }, { kind: 'sy', projectId: ID, name: 'Kjole' }]
    expect(parseStoredPins(JSON.stringify(pins))).toEqual(pins)
  })
  it('drops broken entries and answers [] for anything else', () => {
    const raw = JSON.stringify([
      { kind: 'strikk', projectId: ID, name: 'OK' },
      { kind: 'hekle', projectId: ID, name: 'x' },
      { kind: 'sy', projectId: 'not-a-uuid', name: 'x' },
      { kind: 'sy', projectId: ID },
      null,
    ])
    expect(parseStoredPins(raw)).toEqual([{ kind: 'strikk', projectId: ID, name: 'OK' }])
    expect(parseStoredPins(null)).toEqual([])
    expect(parseStoredPins('{oops')).toEqual([])
    expect(parseStoredPins(JSON.stringify({ kind: 'strikk' }))).toEqual([])
  })
})
