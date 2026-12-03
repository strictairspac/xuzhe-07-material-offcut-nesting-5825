// 端到端冒烟二：只点「交班演练脚本」的 8 个向导按钮，验证向导串联与步骤完成态。
import puppeteer from 'puppeteer-core'

const BASE = process.env.SMOKE_BASE ?? 'http://127.0.0.1:4173'
const failures = []
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`)
  if (!cond) failures.push(name)
}
const sleep = ms => new Promise(r => setTimeout(r, ms))

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/chromium', headless: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
})
const page = await browser.newPage()
await page.setViewport({ width: 1440, height: 1000 })
const consoleErrors = []
page.on('pageerror', err => consoleErrors.push('PAGEERROR: ' + err.message))
page.on('console', msg => { if (msg.type() === 'error' && !msg.text().includes('favicon')) consoleErrors.push(msg.text()) })

try {
  await page.goto(`${BASE}/handoff`, { waitUntil: 'networkidle0' })

  async function guided(testid, expectNotice) {
    await page.click(`[data-testid="${testid}"]`)
    if (expectNotice) {
      await page.waitForFunction(
        (text) => [...document.querySelectorAll('.notice')].some(el => el.textContent?.includes(text)),
        { timeout: 8000 }, expectNotice)
    }
    await sleep(150)
  }
  const backToMerge = async () => {
    if (!(await page.$('[data-testid="guided-import-a"]'))) {
      await page.click('[data-testid="tab-merge"]')
      await page.waitForSelector('[data-testid="guided-import-a"]', { timeout: 5000 })
    }
  }

  await guided('guided-import-a', '新增 4 张')
  await guided('guided-retry-a', '重复跳过 4 张')
  await guided('guided-import-b', '新增 5 张')
  await guided('guided-view-conflict') // 跳到复核页
  await page.waitForSelector('[data-testid="review-scrap"]', { timeout: 5000 }).catch(() => {})
  // 向导第 5 步在合并页，且会自动切复核员
  await backToMerge()
  await guided('guided-review-scrap') // 该步成功后会跳到复核页，向导内通知随页签卸载
  await page.waitForSelector('[data-testid^="recut-card-BC-"]', { timeout: 8000 })
  check('向导第 5 步签发了补切单', await page.$('[data-testid^="recut-card-BC-"]') !== null)

  await backToMerge()
  await guided('guided-pickup', '领工记录已留存')

  await guided('guided-import-late', '新增 1 张')

  await guided('guided-review-final') // 自动切复核员、复核并跳到台账
  await page.waitForSelector('[data-testid="group-row-QF-07-1203-A-WO-A01-1"] td.q-num', { timeout: 8000 })
  const q = await page.$eval('[data-testid="group-row-QF-07-1203-A-WO-A01-1"] td.q-num', el => el.textContent.trim())
  check('向导终态冲突件合格计=1', q === '1', `q=${q}`)

  await page.click('[data-testid="tab-merge"]')
  await page.waitForSelector('.guided-step', { timeout: 5000 })
  const doneCount = await page.$$eval('.guided-step.done', nodes => nodes.length)
  check('8 个向导步骤全部标记完成', doneCount === 8, `done=${doneCount}`)

  const stored = JSON.parse(await page.evaluate(() => localStorage.getItem('xuzhe-07-material-offcut-nesting:workspace:v1')))
  check('向导链路持久化 10 张回单', stored.ledger.receipts.length === 10)
  check('向导链路 2 条复核 + 1 张已领补切',
    stored.ledger.reviews.length === 2 && stored.ledger.recuts[0]?.status === 'picked')

  await page.screenshot({ path: '/tmp/handoff-guided-done.png', fullPage: true })
  check('无页面脚本错误', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '))
} catch (err) {
  failures.push('脚本异常: ' + err.message)
  console.error(err)
  await page.screenshot({ path: '/tmp/handoff-guided-error.png', fullPage: true }).catch(() => {})
} finally {
  await browser.close()
}

console.log(`\n${failures.length ? 'GUIDED SMOKE FAILED: ' + failures.length : 'GUIDED SMOKE ALL PASSED'}`)
process.exit(failures.length ? 1 : 0)
