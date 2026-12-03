// 补充 UI 路径：JSON 导入（中英字段）、手工登记弹窗、筛选、导出按钮、权限。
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
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
})
const page = await browser.newPage()
const errors = []
page.on('pageerror', e => errors.push(e.message))
page.on('console', m => { if (m.type() === 'error' && !m.text().includes('favicon')) errors.push(m.text()) })

try {
  await page.goto(`${BASE}/handoff`, { waitUntil: 'networkidle0' })

  // 1) JSON 导入：英文键 + 中文键各一张
  const json = JSON.stringify([
    { receiptNo: 'HD-J-001', tableId: 'saw-2', orderId: 'QF-07-1203-B', partId: 'WO-B03', pieceNo: '1', result: 'qualified' },
    { 回单号: 'HD-J-002', 锯台: '二号锯台', 签发单号: 'QF-07-1203-A', 零件编号: 'WO-A02', 件号: '1', 结果: '报废' },
  ])
  await page.type('[data-testid="json-input"]', json)
  await page.click('[data-testid="import-json"]')
  await page.waitForFunction(() => [...document.querySelectorAll('.notice')].some(el => el.textContent?.includes('新增 2 张')), { timeout: 8000 })
  check('JSON 导入两张（含中文字段）', true)
  check('HD-J-001 出现在明细表', await page.$('[data-testid="receipt-row-HD-J-001"]') !== null)
  check('HD-J-002 出现在明细表', await page.$('[data-testid="receipt-row-HD-J-002"]') !== null)
  const mergeText = await page.$eval('.merge-list', el => el.textContent)
  check('合并记录含 JSON 导入', mergeText.includes('页面粘贴 JSON 合并'))

  // 2) 手工登记弹窗：默认建议回单号 HD-A-006（种子暂存最大 HD-A-005）
  await page.click('[data-testid="manual-entry-saw-1"]')
  await page.waitForSelector('[data-testid="entry-submit"]', { timeout: 5000 })
  const suggestedNo = await page.$eval('[data-testid="entry-receipt-no"]', el => el.value)
  check('手工弹窗建议回单号 HD-A-006', suggestedNo === 'HD-A-006', `got ${suggestedNo}`)
  await page.click('[data-testid="entry-submit"]')
  await page.waitForFunction(() => [...document.querySelectorAll('.notice')].some(el => el.textContent?.includes('手工登记 HD-A-006') && el.textContent?.includes('新增 1 张')), { timeout: 8000 })
  await sleep(200)
  check('手工回单 HD-A-006 已入明细', await page.$('[data-testid="receipt-row-HD-A-006"]') !== null)
  check('弹窗提交后关闭', await page.$('[data-testid="entry-submit"]') === null)

  // 3) 结果筛选：只看报废 → 仅 HD-J-002（当前台账只有 JSON 2 张 + 手工 1 张）
  await page.select('.receipt-filters label:nth-child(4) select', 'scrap')
  await sleep(200)
  const scrapRows = await page.$$eval('[data-testid^="receipt-row-"]', rows => rows.map(r => r.getAttribute('data-testid')))
  check('报废筛选只剩 HD-J-002', scrapRows.length === 1 && scrapRows[0] === 'receipt-row-HD-J-002', JSON.stringify(scrapRows))
  await page.select('.receipt-filters label:nth-child(4) select', '')
  await page.select('.receipt-filters label:nth-child(2) select', 'saw-2')
  await sleep(200)
  const saw2Rows = await page.$$eval('[data-testid^="receipt-row-"]', rows => rows.length)
  check('锯台筛选二号台 = HD-J-001 + HD-J-002', saw2Rows === 2, `rows=${saw2Rows}`)

  // 4) 导出台账按钮可点击并触发下载（下载行为交给浏览器）
  const downloadPromise = new Promise(resolve => page.once('download', download => resolve(download)))
  await page.click('[data-testid="export-ledger"]')
  const download = await Promise.race([downloadPromise, sleep(6000).then(() => null)])
  check('导出回单台账触发下载', !!download, download?.suggestedFilename?.() ?? 'no download event')

  // 5) 访客身份下手工入口禁用
  await page.select('.switch-role select', 'reader')
  await sleep(200)
  check('访客手工登记按钮禁用', await page.$eval('[data-testid="manual-entry-saw-1"]', el => el.disabled))
  check('访客 JSON 导入禁用', await page.$eval('[data-testid="import-json"]', el => el.disabled))
  check('无控制台/页面错误', errors.length === 0, errors.slice(0, 3).join(' | '))

  await page.screenshot({ path: '/tmp/handoff-ui-extra.png', fullPage: false })
} catch (err) {
  failures.push('脚本异常: ' + err.message)
  console.error(err)
  await page.screenshot({ path: '/tmp/handoff-ui-extra-error.png', fullPage: true }).catch(() => {})
} finally {
  await browser.close()
}
console.log(`\n${failures.length ? 'UI-EXTRA FAILED: ' + failures.length : 'UI-EXTRA ALL PASSED'}`)
process.exit(failures.length ? 1 : 0)
