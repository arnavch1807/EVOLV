import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'

const FRONTEND_URL = process.env.E2E_FRONTEND_URL || 'http://127.0.0.1:5173'
const SCREENSHOT_DIR =
  process.env.E2E_SCREENSHOT_DIR ||
  path.resolve(process.cwd(), '.e2e-screenshots')
const CHROME_PATH =
  process.env.E2E_CHROME_PATH ||
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'

mkdirSync(SCREENSHOT_DIR, { recursive: true })

function assert(condition, message) {
  if (!condition) {
    throw new Error(`QA Assertion Failed: ${message}`)
  }
}

async function navigateTo(page, label) {
  await page.locator('nav:visible').getByRole('link', { name: label }).click()
}

async function checkNoHorizontalOverflow(page, label) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  assert(
    dims.scrollWidth <= dims.innerWidth,
    `Horizontal overflow on ${label}: scrollWidth=${dims.scrollWidth} > innerWidth=${dims.innerWidth}`
  )
}

async function run() {
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
  })

  const consoleErrors = []
  const pageErrors = []
  const serverErrors = []
  const clientErrors = []
  let expectedValidation400 = false

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
  })
  const page = await context.newPage()

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      if (expectedValidation400 && msg.text().includes('400 (Bad Request)')) {
        return
      }
      consoleErrors.push(msg.text())
    }
  })
  page.on('pageerror', (err) => {
    pageErrors.push(err.message)
  })
  page.on('response', (res) => {
    if (res.status() >= 500) {
      serverErrors.push(`${res.status()} ${res.url()}`)
    } else if (res.status() >= 400) {
      if (expectedValidation400 && res.status() === 400 && res.url().includes('/complete')) {
        return
      }
      clientErrors.push(`${res.status()} ${res.url()}`)
    }
  })

  try {
    // 1. Dashboard empty state (Desktop 1440x900)
    await page.goto(FRONTEND_URL, { waitUntil: 'networkidle' })
    await page.getByRole('heading', { name: /Arnav/i }).waitFor()
    const dashText0 = await page.locator('main').innerText()
    assert(dashText0.includes('0 XP'), 'Empty dashboard should show 0 XP')
    assert(/pending/i.test(dashText0), 'Empty dashboard should show Pending')
    await checkNoHorizontalOverflow(page, 'Dashboard 1440x900')
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'dashboard-desktop.png'),
      fullPage: true,
    })

    // 2. Workout workflow
    await navigateTo(page, 'Workouts')
    await page.getByRole('heading', { name: 'Workouts' }).waitFor()
    await page.getByRole('button', { name: 'Start Workout' }).click()

    // Empty workout completion should show validation error (not complete)
    expectedValidation400 = true
    await page.getByRole('button', { name: 'Finish Workout' }).click()
    await page
      .getByText(/Add at least one exercise/i)
      .waitFor({ timeout: 5000 })
    expectedValidation400 = false

    // Add Barbell Bench Press
    await page.getByRole('button', { name: /Add Exercise/i }).first().click()
    await page.getByRole('dialog').waitFor()
    await page.getByRole('button', { name: /Barbell Bench Press/i }).click()
    await page.getByRole('heading', { name: 'Barbell Bench Press' }).waitFor()

    // Add a second set, edit set #1 reps & weight, mark set #1 complete, delete set #2
    await page.getByRole('button', { name: /\+ Add Set/i }).click()
    const repsInputs = page.locator('input[aria-label*="repetitions" i]')
    const weightInputs = page.locator('input[aria-label*="weight" i]')
    await repsInputs.nth(0).fill('8')
    await repsInputs.nth(0).blur()
    await weightInputs.nth(0).fill('82.5')
    await weightInputs.nth(0).blur()
    await page
      .getByRole('button', { name: 'Complete Barbell Bench Press set 1' })
      .click()

    // Delete set #2
    await page
      .getByRole('button', { name: 'Remove Barbell Bench Press set 2' })
      .click()

    // Add second exercise (Push-Up bodyweight) and complete its set
    await page.getByRole('button', { name: /Add Exercise/i }).first().click()
    await page.getByRole('dialog').waitFor()
    await page.getByRole('button', { name: /Push-Up/i }).click()
    await page.getByRole('heading', { name: 'Push-Up' }).waitFor()
    await page
      .getByRole('button', { name: 'Complete Push-Up set 1' })
      .click()

    // Mobile viewport check during active workout (390x844)
    await page.setViewportSize({ width: 390, height: 844 })
    await checkNoHorizontalOverflow(page, 'Active Workout 390x844')
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'active-workout-mobile.png'),
      fullPage: true,
    })
    await page.setViewportSize({ width: 1440, height: 900 })

    // Complete workout & verify +10 XP modal
    await page.getByRole('button', { name: 'Finish Workout' }).click()
    await page.getByText(/\+10 XP/i).first().waitFor({ timeout: 5000 })
    await page.keyboard.press('Escape')

    // Verify persistence after reload
    await page.reload({ waitUntil: 'networkidle' })
    await navigateTo(page, 'Workouts')
    await page.getByText('Training Session').first().waitFor()

    // Cancel workout test
    await page.getByRole('button', { name: 'Start Workout' }).click()
    await page.getByRole('button', { name: /Cancel/i }).click()
    await page.getByRole('button', { name: 'Discard' }).click()
    await page.getByRole('button', { name: 'Start Workout' }).waitFor()

    // 3. Nutrition workflow
    await navigateTo(page, 'Nutrition')
    await page.getByRole('heading', { name: 'Nutrition' }).waitFor()
    await page.getByRole('button', { name: '+ Add Food' }).first().click()
    await page.getByLabel(/Food Name/i).fill('Rolled Oats')
    await page.getByLabel(/Quantity/i).fill('80')
    await page.getByLabel(/Calories/i).fill('304')
    await page.getByLabel(/Protein/i).fill('10.4')
    await page.getByLabel(/Carbohydrates/i).fill('54')
    await page.getByLabel(/Fat \(g\)/i).fill('5.2')
    await page.getByRole('button', { name: /Add to Breakfast/i }).click()
    await page.getByText('Rolled Oats', { exact: true }).waitFor()

    // Add second entry & verify totals
    await page.getByRole('button', { name: '+ Add Food' }).first().click()
    await page.getByLabel(/Food Name/i).fill('Whey Isolate')
    await page.getByLabel(/Quantity/i).fill('1')
    await page.getByLabel(/Calories/i).fill('120')
    await page.getByLabel(/Protein/i).fill('25')
    await page.getByLabel(/Carbohydrates/i).fill('2')
    await page.getByLabel(/Fat \(g\)/i).fill('1')
    await page.getByRole('button', { name: /Add to Breakfast/i }).click()
    await page.getByText('Whey Isolate', { exact: true }).waitFor()
    await page.getByText('424').first().waitFor()

    // Set targets & reload to verify persistence
    await page.getByRole('button', { name: 'Targets' }).click()
    await page.getByLabel(/Calories \(kcal\)/i).fill('2400')
    await page.getByRole('button', { name: /Save Targets/i }).click()
    await page.reload({ waitUntil: 'networkidle' })
    await navigateTo(page, 'Nutrition')
    await page.getByText('Rolled Oats', { exact: true }).waitFor()
    await page.getByText('2,400').first().waitFor()
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'nutrition-desktop.png'),
      fullPage: true,
    })

    // 4. Dashboard populated check
    await navigateTo(page, 'Dashboard')
    await page.getByText('12 XP').first().waitFor()
    await page.getByText('Completed').first().waitFor()

    // 5. Progress workflow & responsive checks
    await navigateTo(page, 'Progress')
    await page.getByRole('heading', { name: 'Progress' }).waitFor()
    await page.getByText('Barbell Bench Press').first().waitFor()
    await page.getByRole('button', { name: '7 Days' }).click()
    await page.getByRole('button', { name: '30 Days' }).click()
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'progress-desktop.png'),
      fullPage: true,
    })

    // 6. Profile & Legacy Migration workflow
    await navigateTo(page, 'Profile')
    await page.getByRole('heading', { name: 'Profile' }).waitFor()
    await page.getByText('12 XP').first().waitFor()

    // Seed disposable legacy localStorage record and reload Profile
    await page.evaluate(() => {
      window.localStorage.setItem(
        'evolv_workout_history_v1',
        JSON.stringify([
          {
            id: 'legacy-w-1',
            title: 'Legacy Back Day',
            startedAt: '2026-11-20T09:00:00Z',
            completedAt: '2026-11-20T09:40:00Z',
            durationSeconds: 2400,
            exercises: [],
            totalSets: 0,
            completedSets: 0,
            totalVolumeKg: 0,
          },
        ])
      )
      window.localStorage.setItem(
        'evolv_xp_ledger_v1',
        JSON.stringify([
          {
            id: 'workout:legacy-w-1',
            type: 'workout_completed',
            xpAmount: 10,
            sourceKey: 'legacy-w-1',
            description: 'Completed workout: Legacy Back Day',
            activityTimestamp: '2026-11-20T09:40:00Z',
            awardedAt: '2026-11-20T09:40:05Z',
          },
        ])
      )
    })
    await page.reload({ waitUntil: 'networkidle' })
    await navigateTo(page, 'Profile')
    await page.getByRole('button', { name: /Review Migration Preview/i }).click()
    await page.getByRole('button', { name: /Backup & Import to Backend/i }).click()
    await page.getByRole('button', { name: /Clear Legacy Local Data/i }).waitFor({
      timeout: 10000,
    })
    await page.getByRole('button', { name: /Clear Legacy Local Data/i }).click()
    await page.getByText('Legacy Data Migrated').waitFor()
    await page.getByText('22 XP').first().waitFor()

    // 7. Responsive overflow sweep across Tablet (768x1024), Mobile (390x844), Narrow (360x800)
    const viewports = [
      { name: 'tablet', width: 768, height: 1024 },
      { name: 'mobile', width: 390, height: 844 },
      { name: 'narrow', width: 360, height: 800 },
    ]
    const routes = ['Dashboard', 'Workouts', 'Nutrition', 'Progress', 'Profile']
    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height })
      for (const route of routes) {
        await navigateTo(page, route)
        await page.waitForTimeout(200)
        await checkNoHorizontalOverflow(page, `${route} ${vp.width}x${vp.height}`)
      }
    }

    assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(' | ')}`)
    assert(pageErrors.length === 0, `Uncaught page errors: ${pageErrors.join(' | ')}`)
    assert(clientErrors.length === 0, `Unexpected 4xx errors: ${clientErrors.join(' | ')}`)
    assert(serverErrors.length === 0, `Server 5xx errors: ${serverErrors.join(' | ')}`)

    console.log('BROWSER QA PASSED: All viewports, workflows, and assertions succeeded with 0 console/page/5xx errors.')
  } finally {
    await context.close()
    await browser.close()
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
