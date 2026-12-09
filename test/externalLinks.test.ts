import { describe, expect, it } from 'vitest'
import { isKnownExternalUrl } from '../src/main/externalLinks'
import { FFMPEG_BUILD } from '../src/shared/ffmpegBuild'
import { MAYHEM_ATTRIBUTION } from '../src/shared/mayhem'

describe('isKnownExternalUrl', () => {
  it('lets through the links the window shows', () => {
    for (const url of [
      'https://developer.riotgames.com/',
      MAYHEM_ATTRIBUTION.url,
      'https://arammayhem.com/champions/ahri',
      FFMPEG_BUILD.licenseUrl,
      FFMPEG_BUILD.sourceUrl
    ])
      expect(isKnownExternalUrl(url), url).toBe(true)
  })

  it('refuses other sites, other protocols and anything that is not a URL', () => {
    for (const url of [
      'http://arammayhem.com/',
      'https://arammayhem.com.evil.example/',
      'https://evil.example/',
      'file:///C:/Windows/System32/calc.exe',
      'ms-settings:privacy',
      'javascript:alert(1)',
      'not a url',
      42,
      null
    ])
      expect(isKnownExternalUrl(url), String(url)).toBe(false)
  })
})
