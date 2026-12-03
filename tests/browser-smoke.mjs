// 端到端冒烟：用系统 Chromium + puppeteer-core 走一遍锯房交接完整业务链。
// 运行：node tests/browser-smoke.mjs （需 npm i --no-save puppeteer-core，且 /usr/bin/chromium 存在）
import puppeteer from 'puppeteer-core'

const BASE = process.env.SMOKE_BASE ?? 'http://127.0.0.1:4173'
const failures = []
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`)
  if (!cond) failures.push(name + (extra ? ` — ${extra}` : ''))
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function clickTest(page, testid, timeout = 5000) {
  const handle = await page.waitForSelector(`[data-testid="${testid}"]`, { timeout })
  await handle.click()
}
async function textOf(page, selector) {
  const handle = await page.waitForSelector(selector, { timeout: 5000 })
  return (await handle.evaluate(el => el.textContent))?.replace(/\s+/g, ' ').trim() ?? ''
}

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/chromium',
  headless: true,
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
})
const page = await browser.newPage()
await page.setViewport({ width: 1440, height: 1100 })
const consoleErrors = []
page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()) })
page.on('pageerror', err => consoleErrors.push('PAGEERROR: ' + err.message))

try {
  await page.goto(`${BASE}/handoff`, { waitUntil: 'networkidle0' })
  await sleep(300)
  check('锯房交接标题渲染', (await textOf(page, 'h1')) === '锯房交接', await textOf(page, 'h1'))
  check('默认在回单合并页签', await page.$('[data-testid="tab-merge"].active') !== null)
  const chips0 = await textOf(page, '.stat-chips')
  check('初始签发 9 件', chips0.includes('9') && chips0.includes('签发件数'), chips0.slice(0, 120))
  check('初始无已合并回单', chips0.includes('已合并回单（去重）') && /0/.test(chips0))

  // 一号台导入 + 重试幂等
  await clickTest(page, 'import-batch-a')
  await page.waitForFunction(() => document.querySelector('.notice')?.textContent?.includes('新增 4 张'))
  let notice = await textOf(page, '.notice')
  check('一号台首批导入新增 4 张', notice.includes('新增 4 张'), notice)
  await page.screenshot({ path: '/tmp/handoff-1-merged.png', fullPage: false })

  await clickTest(page, 'retry-batch-a')
  await page.waitForFunction(() => document.querySelector('.notice')?.textContent?.includes('重复跳过 4 张'))
  notice = await textOf(page, '.notice')
  check('重试同批 4 张全部去重', notice.includes('重复跳过 4 张'), notice)
  const receiptRowsAfterRetry = await page.$$eval('[data-testid^="receipt-row-"]', rows => rows.length)
  check('明细表仍只有 4 张回单', receiptRowsAfterRetry === 4, `rows=${receiptRowsAfterRetry}`)

  // 二号台导入（含冲突）
  await clickTest(page, 'import-batch-b')
  await page.waitForFunction(() => document.querySelector('.notice')?.textContent?.includes('新增 5 张'))
  notice = await textOf(page, '.notice')
  check('二号台批次导入新增 5 张', notice.includes('新增 5 张'), notice)
  const chipText = await textOf(page, '.stat-chips')
  check('合并后已导入 9 张', chipText.includes('9') && chipText.includes('已合并回单'), chipText.slice(0, 200))
  check('冲突挂起计数为 1', chipText.includes('1') && chipText.includes('挂起 / 暂停件'), chipText)
  const alertText = await textOf(page, '[data-testid="handoff-alert"]')
  check('页头告警 1 件待复核', alertText.includes('1 件'), alertText)

  // 复核页：冲突卡与两张对立回单（默认录入员身份，先切换复核员）
  await clickTest(page, 'tab-review')
  await page.waitForSelector('.group-card', { timeout: 5000 })
  const reviewCardText = await textOf(page, '.group-card')
  check('冲突卡含 HD-A-001 合格单', reviewCardText.includes('HD-A-001') && reviewCardText.includes('合格'))
  check('冲突卡含 HD-B-003 报废单', reviewCardText.includes('HD-B-003') && reviewCardText.includes('报废'))
  check('冲突状态为挂起待复核', reviewCardText.includes('挂起待复核'), reviewCardText.slice(0, 80))
  await page.screenshot({ path: '/tmp/handoff-2-conflict.png' })

  // 默认录入员身份 → 切换复核员 → 确认报废签发补切
  await clickTest(page, 'switch-reviewer')
  await page.waitForSelector('[data-testid="review-scrap"]', { timeout: 5000 })
  await clickTest(page, 'review-scrap')
  await page.waitForFunction(() => document.body.textContent?.includes('补切单 BC-'))
  await sleep(300)
  const reviewViewText = await textOf(page, '.review-view')
  check('报废复核后出现补切单', /BC-[A-Z0-9]{8}/.test(reviewViewText), reviewViewText.match(/BC-[A-Z0-9]{8}/g)?.join(','))
  check('冲突件离开待复核队列', (await page.$$('.review-grid .group-card')).length === 0)
  check('补切卡显示待领取', reviewViewText.includes('已签发待领取') || reviewViewText.includes('待领取'))
  await page.screenshot({ path: '/tmp/handoff-3-recut.png' })

  // 切换回录入员登记领工
  await clickTest(page, 'pickup-switch-operator')
  await sleep(200)
  await page.waitForSelector('[data-testid="pickup-picker"]', { timeout: 5000 })
  await page.type('[data-testid="pickup-picker"]', '林阿满')
  await clickTest(page, 'pickup-submit')
  await page.waitForSelector('[data-testid="pickup-record"]', { timeout: 5000 })
  const kept = await textOf(page, '[data-testid="pickup-record"]')
  check('领工记录留存且含锯工', kept.includes('林阿满') && kept.includes('领工记录已留存'), kept.slice(0, 100))

  // 回合并页导入交班后相反回单
  await clickTest(page, 'tab-merge')
  await clickTest(page, 'import-batch-a-late')
  await page.waitForFunction(() => document.querySelector('.notice')?.textContent?.includes('新增 1 张'))
  notice = await textOf(page, '.notice')
  check('补记相反回单导入 1 张', notice.includes('新增 1 张'), notice)
  const alert2 = await textOf(page, '[data-testid="handoff-alert"]')
  check('相反回单后暂停计数恢复为 1', alert2.includes('1 件'), alert2)

  // 二次复核裁定合格（领工登记后身份是录入员，先切复核员）
  await clickTest(page, 'tab-review')
  await page.waitForSelector('.group-card', { timeout: 5000 })
  await clickTest(page, 'switch-reviewer')
  await page.waitForSelector('[data-testid="review-final-qualified"]', { timeout: 5000 })
  await clickTest(page, 'review-final-qualified')
  await page.waitForFunction(() => document.body.textContent?.includes('已复核结案'))
  await sleep(300)
  const resolvedText = (await textOf(page, '.resolved-details')).replace(/\s+/g, ' ')
  check('结案列表含冲突件且合格计 1', resolvedText.includes('QF-07-1203-A') && resolvedText.includes('合格计 1'), resolvedText.slice(0, 220))
  check('复核页无待处理卡', (await page.$$('.review-grid .group-card')).length === 0)
  await page.screenshot({ path: '/tmp/handoff-4-resolved.png', fullPage: true })

  // 记工台账：两张单分别 4 / 4，冲突件行合格计为 1（封顶）
  await clickTest(page, 'tab-accounts')
  await sleep(300)
  const orderA = await textOf(page, '[data-testid="order-card-QF-07-1203-A"] .order-head')
  const orderB = await textOf(page, '[data-testid="order-card-QF-07-1203-B"] .order-head')
  check('A 单合格计 4 件', orderA.includes('合格计 4 件'), orderA.replace(/\s+/g, ' '))
  check('B 单合格计 4 件（跨单 WO-A01 分别记工）', orderB.includes('合格计 4 件'), orderB.replace(/\s+/g, ' '))
  const conflictQ = await page.$eval('[data-testid="group-row-QF-07-1203-A-WO-A01-1"] td.q-num', el => el.textContent.trim())
  check('冲突件最终合格计件=1（原件+补切封顶）', conflictQ === '1', `q=${conflictQ}`)
  check('台账展示封顶说明', (await textOf(page, '[data-testid="order-card-QF-07-1203-A"]')).includes('最多计 1 件合格'))
  await page.screenshot({ path: '/tmp/handoff-5-accounts.png', fullPage: true })

  // 持久化：刷新后状态保留且无挂起
  await page.reload({ waitUntil: 'networkidle0' })
  await sleep(300)
  const stored = JSON.parse(await page.evaluate(() => localStorage.getItem('xuzhe-07-material-offcut-nesting:workspace:v1')))
  check('localStorage 台账 10 张回单', stored.ledger.receipts.length === 10, `receipts=${stored.ledger.receipts.length}`)
  check('localStorage 2 条复核', stored.ledger.reviews.length === 2)
  check('localStorage 1 张已领补切', stored.ledger.recuts.length === 1 && stored.ledger.recuts[0].status === 'picked')
  check('localStorage 4 条合并记录', stored.ledger.merges.length === 4, `merges=${stored.ledger.merges.length}`)
  const alertAfterReload = await textOf(page, '[data-testid="handoff-alert"]')
  check('刷新后页头显示无挂起', alertAfterReload.includes('无挂起'), alertAfterReload)

  // 访客身份只读：切访客后导入按钮禁用
  await page.select('.switch-role select', 'reader')
  await sleep(200)
  const importDisabled = await page.$eval('[data-testid="import-batch-a"]', el => el.disabled)
  check('访客不能导入回单（按钮禁用）', importDisabled === true)

  check('浏览器控制台无错误', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '))
} catch (err) {
  failures.push('脚本异常: ' + err.message)
  console.error(err)
  await page.screenshot({ path: '/tmp/handoff-error.png', fullPage: true }).catch(() => {})
} finally {
  await browser.close()
}

console.log(`\n${failures.length ? 'SMOKE FAILED: ' + failures.length + ' 项' : 'SMOKE ALL PASSED'}`)
for (const item of failures) console.log(' - ' + item)
process.exit(failures.length ? 1 : 0)
