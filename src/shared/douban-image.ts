/**
 * Douban's rexxar API serves medium thumbnails (`/view/photo/m/`, 540px wide) for
 * both backdrops and posters, which look blurry in the full-width home carousel.
 * The `l` tier of the same photo is 1500–1700px wide and needs no extra request.
 * Signed/processed URLs (with query parameters) are left untouched.
 */
export function upgradeDoubanImage(raw: string): string {
  try {
    const url = new URL(raw)
    if (!/^img\d*\.doubanio\.com$/.test(url.hostname) || url.search || url.hash) return raw
    const pathname = url.pathname
      .replace(/^\/view\/photo\/m_ratio_poster\//, '/view/photo/l_ratio_poster/')
      .replace(/^\/view\/photo\/m\//, '/view/photo/l/')
    if (pathname === url.pathname) return raw
    url.pathname = pathname
    return url.href
  } catch {
    return raw
  }
}
