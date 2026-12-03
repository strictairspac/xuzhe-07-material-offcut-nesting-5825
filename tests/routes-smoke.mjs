// 路由回归：访问四个页面与一个未知路由，确认无脚本错误、关键标题渲染。
import puppeteer from 'puppeteer-core'

const BASE = process.env.SMOKE_BASE ?? 'http://127.0.0.1:4173'
const routes = [
  { path: '/', title: '余料套裁' },
  { path: '/records', title: '零件清单' },
  { path: '/workbench', title: '余板试排' },
  { path: '/handoff', title: '锯房交接' },
  { path: '/no-such-route', title: '余料套裁' },
]
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/chromium', headless: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
})
const page = await browser.newPage()
const errors = []
page.on('pageerror', e => errors.push(e.message))
page.on('console', m => { if (m.type() === 'error' && !m.text().includes('favicon')) errors.push(m.text()) })
let failed = 0
for (const route of routes) {
  await page.goto(BASE + route.path, { waitUntil: 'networkidle0' })
  await new Promise(r => setTimeout(r, 250))
  const h1 = (await page.$eval('h1', el => el.textContent).catch(() => '')).replace(/\s+/g, '').trim()
  const ok = h1.includes(route.title)
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${route.path} h1="${h1}"`)
  if (!ok) failed += 1
}
// 开料台跑一次演算，确认既有功能未被台账改造影响
await page.goto(BASE + '/workbench', { waitUntil: 'networkidle0' })
await page.click('button.primary')
await page.waitForSelector('.result-panel, .plot, [class*="result"]', { timeout: 8000 }).catch(() => {})
await new Promise(r => setTimeout(r, 500))
const bodyHasMetrics = await page.evaluate(() => document.body.textContent?.includes('入版数量'))
console.log(`${bodyHasMetrics ? 'PASS' : 'FAIL'}  开料台演算仍可生成结果（入版数量）`)
if (!bodyHasMetrics) failed += 1
console.log(errors.length ? 'CONSOLE ERRORS:\n' + errors.join('\n') : 'PASS  无控制台错误')
if (errors.length) failed += 1
await browser.close()
process.exit(failed ? 1 : 0)
