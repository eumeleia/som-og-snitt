import { describe, it, expect } from 'vitest'
import { FINDING_SCHEMA, checkAllocations, freeSkeins, mergeAllocations, mergeStashData, normalizeFinding, parseAllocations, skeinsText, stashStatuses, stashThumbnailUrl } from './stash'
import { schemaErrors } from './extraction'

describe('normalizeFinding', () => {
  it('fills in a full finding', () => {
    const f = normalizeFinding({
      brand: 'DROPS', name: 'Lima', color_number: '0518', color_name: 'Mørk gråmelert',
      skein_count: 5, leftover_g: 0, images: ['IMG_3850.HEIC', 'IMG_3851.HEIC'],
      thumbnail_image: 'IMG_3850.HEIC', note: '',
      uncertain: [{ field: 'color_number', reason: 'Delvis skjult av hånden' }],
    })
    expect(f).toEqual({
      brand: 'DROPS', name: 'Lima', color_number: '0518', color_name: 'Mørk gråmelert',
      skein_count: 5, leftover_g: 0, images: ['IMG_3850.HEIC', 'IMG_3851.HEIC'],
      thumbnail_image: 'IMG_3850.HEIC', note: null,
      uncertain_fields: ['color_number'], uncertain_reasons: { color_number: 'Delvis skjult av hånden' },
    })
  })
  it('defaults an empty finding to zero counts and no colour', () => {
    const f = normalizeFinding({ brand: 'House of Yarn', name: 'Solid', images: [] })
    expect(f.color_number).toBeNull()
    expect(f.leftover_g).toBeNull()
    expect(f.skein_count).toBe(0)
    expect(f.uncertain_fields).toEqual([])
  })
  it('matches FINDING_SCHEMA', () => {
    const answer = {
      brand: 'DROPS', name: 'Lima', color_number: '0518', color_name: '', skein_count: 5, leftover_g: 0,
      images: ['IMG_3850.HEIC'], thumbnail_image: 'IMG_3850.HEIC', note: '', uncertain: [],
    }
    expect(schemaErrors(FINDING_SCHEMA, answer)).toEqual([])
  })
})

describe('mergeStashData', () => {
  it('adds counts and keeps the first non-empty colour', () => {
    const a = { color_number: '0518', color_name: null, skein_count: 3, leftover_g: null, note: 'Fra kurven', uncertain_fields: ['color_name'], uncertain_reasons: { color_name: 'Ikke lesbart' }, source_images: ['IMG_3850.HEIC'] }
    const b = { color_number: null, color_name: 'Grå', skein_count: 2, leftover_g: 20, note: null, uncertain_fields: [], uncertain_reasons: {}, source_images: ['IMG_3920.HEIC'] }
    expect(mergeStashData(a, b)).toEqual({
      color_number: '0518', color_name: 'Grå', skein_count: 5, leftover_g: 20, note: 'Fra kurven',
      uncertain_fields: ['color_name'], uncertain_reasons: { color_name: 'Ikke lesbart' },
      source_images: ['IMG_3850.HEIC', 'IMG_3920.HEIC'],
    })
  })
  it('keeps leftover_g null when neither row has any', () => {
    const empty = { color_number: null, color_name: null, skein_count: 1, leftover_g: null, note: null, uncertain_fields: [], uncertain_reasons: {}, source_images: [] }
    expect(mergeStashData(empty, empty).leftover_g).toBeNull()
  })
})

const share = (skeins: number | null, status = 'planned', project_id = 'p') =>
  ({ project_id, skeins, strikk_project: { id: project_id, name: 'Genser', status } })

describe('stashStatuses', () => {
  it('is ledig when not tied to any project', () => {
    expect(stashStatuses({ skein_count: 3, leftover_g: null, allocations: [] })).toEqual(['ledig'])
  })
  it('is planlagt or brukes for the whole row', () => {
    expect(stashStatuses({ skein_count: 3, leftover_g: null, allocations: [share(null)] })).toEqual(['planlagt'])
    expect(stashStatuses({ skein_count: 3, leftover_g: null, allocations: [share(null, 'in_progress')] })).toEqual(['brukes'])
  })
  it('has every part of a row split between projects and free skeins', () => {
    const row = { skein_count: 8, leftover_g: null, allocations: [share(1, 'planned', 'a'), share(2, 'in_progress', 'b')] }
    expect(stashStatuses(row)).toEqual(['ledig', 'planlagt', 'brukes'])
    expect(stashStatuses({ ...row, allocations: [share(1, 'planned', 'a'), share(1, 'planned', 'b'), share(6, 'planned', 'c')] })).toEqual(['planlagt'])
  })
  it('hides a row used up by done projects, and shows what a done project left', () => {
    expect(stashStatuses({ skein_count: 0, leftover_g: null, allocations: [share(null, 'done')] })).toEqual([])
    expect(stashStatuses({ skein_count: 2, leftover_g: null, allocations: [share(3, 'done')] })).toEqual(['ledig'])
  })
  it('keeps a used-up row used up when its done project is deleted (the share goes with it)', () => {
    expect(stashStatuses({ skein_count: 0, leftover_g: null, allocations: [] })).toEqual([])
    expect(stashStatuses({ skein_count: 0, leftover_g: 30, allocations: [] })).toEqual(['ledig'])
  })
})

describe('stashThumbnailUrl', () => {
  it('builds the public storage URL', () => {
    expect(stashThumbnailUrl('garnlager/abc.jpg', 'https://x.supabase.co')).toBe('https://x.supabase.co/storage/v1/object/public/strikk-thumbnails/garnlager%2Fabc.jpg')
  })
  it('is null without a path or a base URL', () => {
    expect(stashThumbnailUrl(null, 'https://x.supabase.co')).toBeNull()
    expect(stashThumbnailUrl('garnlager/abc.jpg', '')).toBeNull()
  })
})

describe('skeins set aside for projects', () => {
  it('leaves free what no active project has', () => {
    expect(freeSkeins({ skein_count: 5, allocations: [share(3)] })).toBe(2)
    expect(freeSkeins({ skein_count: 8, allocations: [share(1, 'planned', 'a'), share(1, 'planned', 'b'), share(6, 'in_progress', 'c')] })).toBe(0)
    expect(freeSkeins({ skein_count: 5, allocations: [share(null)] })).toBe(0)
    expect(freeSkeins({ skein_count: 5, allocations: [share(3, 'done')] })).toBe(5)
    expect(freeSkeins({ skein_count: 5, allocations: [] })).toBe(5)
    expect(skeinsText(1)).toBe('1 nøste')
    expect(skeinsText(2.5)).toBe('2,5 nøster')
  })
})

describe('parseAllocations', () => {
  it('reads a list of shares', () => {
    expect(parseAllocations([{ project_id: 'a', skeins: 2 }, { project_id: 'b', skeins: null }]))
      .toEqual([{ project_id: 'a', skeins: 2 }, { project_id: 'b', skeins: null }])
  })
  it('refuses what is not a list of shares', () => {
    expect(parseAllocations('a')).toHaveProperty('error')
    expect(parseAllocations([{ skeins: 2 }])).toHaveProperty('error')
    expect(parseAllocations([{ project_id: 'a', skeins: '2' }])).toHaveProperty('error')
  })
})

describe('checkAllocations', () => {
  it('lets several projects share a row up to its skeins', () => {
    const allocs = [{ project_id: 'a', skeins: 1 }, { project_id: 'b', skeins: 1 }, { project_id: 'c', skeins: 6 }]
    expect(checkAllocations(8, allocs)).toEqual({ allocs })
    expect(checkAllocations(7, allocs)).toEqual({ error: 'Prosjektene får 8 nøster, men raden har 7' })
  })
  it('makes one share of every skein the whole row', () => {
    expect(checkAllocations(3, [{ project_id: 'a', skeins: 3 }])).toEqual({ allocs: [{ project_id: 'a', skeins: null }] })
  })
  it('refuses a whole row next to another project, a project twice, and zero skeins', () => {
    expect(checkAllocations(8, [{ project_id: 'a', skeins: null }, { project_id: 'b', skeins: 1 }])).toHaveProperty('error')
    expect(checkAllocations(8, [{ project_id: 'a', skeins: 1 }, { project_id: 'a', skeins: 1 }])).toHaveProperty('error')
    expect(checkAllocations(8, [{ project_id: 'a', skeins: 0 }])).toHaveProperty('error')
  })
  it('accepts no shares at all', () => {
    expect(checkAllocations(0, [])).toEqual({ allocs: [] })
  })
})

describe('mergeAllocations', () => {
  it('keeps every project when the split Daisy rows become one', () => {
    const merged = mergeAllocations(
      { skein_count: 1, shares: [{ project_id: 'teodor', skeins: null }] },
      { skein_count: 6, shares: [{ project_id: 'minny', skeins: null }] },
    )
    expect(merged).toEqual([{ project_id: 'teodor', skeins: 1 }, { project_id: 'minny', skeins: 6 }])
  })
  it('adds up two shares in the same project', () => {
    expect(mergeAllocations(
      { skein_count: 5, shares: [{ project_id: 'a', skeins: 2 }] },
      { skein_count: 3, shares: [{ project_id: 'a', skeins: null }] },
    )).toEqual([{ project_id: 'a', skeins: 5 }])
  })
  it('refuses two leftover-only rows in the same project', () => {
    expect(mergeAllocations(
      { skein_count: 0, shares: [{ project_id: 'a', skeins: null }] },
      { skein_count: 0, shares: [{ project_id: 'a', skeins: null }] },
    )).toHaveProperty('error')
  })
})
