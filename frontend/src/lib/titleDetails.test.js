import { describe, it, expect } from 'vitest'
import { runtimeLabel, detailsLine, castFromPortal, trailerUrl } from './titleDetails'

describe('titleDetails', () => {
  it('runtime reads as minutes or hours', () => {
    expect([runtimeLabel(0), runtimeLabel(45), runtimeLabel(120), runtimeLabel(112)]).toEqual(['', '45m', '2h', '1h 52m'])
  })

  it('a show: year, seasons, episodes, status — TMDB over the portal', () => {
    const l = detailsLine({ item: { year: '2020', rating: 5, episodes: [{}, {}] }, details: { year: 2023, rating: 6.6, seasons: 1, episodes: 13, status: 'Ended' }, series: true })
    expect(l).toEqual({ rating: 6.6, parts: ['2023', '1 Season', '13 Episodes', 'Ended'] })
  })

  it('without TMDB it uses the portal, counting the seasons it loaded', () => {
    expect(detailsLine({ item: { year: '2020', rating: 0, episodes: [{}] }, details: null, seasons: 2, series: true }))
      .toEqual({ rating: 0, parts: ['2020', '2 Seasons', '1 Episode'] })
    expect(detailsLine({ item: { year: '1995', durationMin: 170, rating: 8 }, details: null, series: false }))
      .toEqual({ rating: 8, parts: ['1995', '2h 50m'] })
  })

  it('the portal cast has names only; the trailer is a YouTube link', () => {
    expect(castFromPortal('A B, C D,, ')).toEqual([{ name: 'A B', character: '', photoUrl: null }, { name: 'C D', character: '', photoUrl: null }])
    expect(trailerUrl({ site: 'YouTube', key: 'x y' })).toBe('https://www.youtube.com/watch?v=x%20y')
    expect(trailerUrl(null)).toBeNull()
  })
})
