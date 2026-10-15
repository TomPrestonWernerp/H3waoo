import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('Docker local media fetch address', () => {
  beforeEach(() => { vi.resetModules(); vi.stubEnv('STORAGE_TYPE', 'local'); vi.stubEnv('NEXTAUTH_URL', 'http://127.0.0.1:13000'); vi.stubEnv('INTERNAL_APP_URL', 'http://127.0.0.1:3000') })
  afterEach(() => vi.unstubAllEnvs())
  it('local signed image or public app media URL -> workers fetch container port 3000 instead of absent port 13000', async () => {
    const { toFetchableUrl } = await import('@/lib/cos')
    expect(toFetchableUrl('/api/files/images%2Fface.png')).toBe('http://127.0.0.1:3000/api/files/images%2Fface.png')
    expect(toFetchableUrl('http://127.0.0.1:13000/api/files/video%2Fshot.mp4?x=1')).toBe('http://127.0.0.1:3000/api/files/video%2Fshot.mp4?x=1')
    expect(toFetchableUrl('http://127.0.0.1:13000/m/asset-1')).toBe('http://127.0.0.1:3000/m/asset-1')
  })
  it('external media, data URI or nonmedia app URL -> preserves the original address', async () => {
    const { toFetchableUrl } = await import('@/lib/cos')
    expect(toFetchableUrl('https://example.test/picture.png')).toBe('https://example.test/picture.png')
    expect(toFetchableUrl('data:image/png;base64,aGVsbG8=')).toBe('data:image/png;base64,aGVsbG8=')
    expect(toFetchableUrl('http://127.0.0.1:13000/zh/profile')).toBe('http://127.0.0.1:13000/zh/profile')
  })
})
