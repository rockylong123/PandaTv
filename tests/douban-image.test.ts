import { expect, it } from 'vitest'
import { upgradeDoubanImage } from '../src/shared/douban-image'

it('upgrades Douban medium backdrops and posters to the large tier', () => {
  expect(upgradeDoubanImage('https://img9.doubanio.com/view/photo/m/public/p2935149986.jpg'))
    .toBe('https://img9.doubanio.com/view/photo/l/public/p2935149986.jpg')
  expect(upgradeDoubanImage('https://img3.doubanio.com/view/photo/m_ratio_poster/public/p2936060033.jpg'))
    .toBe('https://img3.doubanio.com/view/photo/l_ratio_poster/public/p2936060033.jpg')
})

it('leaves already-large, signed and non-Douban URLs untouched', () => {
  const large = 'https://img9.doubanio.com/view/photo/l/public/p2935149986.jpg'
  const signed = 'https://qnmob3-sign.doubanio.com/view/photo/large/public/p2508608826.jpg?sa_cv=abc&imageView2/0/q/80/h/120'
  const other = 'https://example.com/view/photo/m/public/p1.jpg'
  for (const url of [large, signed, other, 'not-a-url']) expect(upgradeDoubanImage(url)).toBe(url)
})
