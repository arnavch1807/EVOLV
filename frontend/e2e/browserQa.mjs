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
  let allowed4xxMatcher = null

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
  })
  const page = await context.newPage()

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      if (allowed4xxMatcher && /40[019]/.test(msg.text())) {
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
      if (allowed4xxMatcher && allowed4xxMatcher(res)) {
        return
      }
      clientErrors.push(`${res.status()} ${res.url()}`)
    }
  })

  try {
    // 1. Unauthenticated visit to protected /workouts redirects to /login (initial /auth/refresh 401 is expected)
    allowed4xxMatcher = (res) => res.status() === 401 && res.url().includes('/auth/refresh')
    await page.goto(`${FRONTEND_URL}/workouts`, { waitUntil: 'networkidle' })
    await page.getByRole('heading', { name: 'Sign in' }).waitFor()
    allowed4xxMatcher = null
    await checkNoHorizontalOverflow(page, 'Login 1440x900')
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'auth-login-desktop.png'),
      fullPage: true,
    })

    // Invalid login shows generic error without leaking existence
    allowed4xxMatcher = (res) => res.status() === 401 && res.url().includes('/auth/login')
    await page.getByLabel(/^Email$/i).fill('nobody@evolv.fit')
    await page.getByLabel(/^Password$/i).fill('WrongPass!123')
    await page.getByRole('button', { name: 'Sign In' }).click()
    await page.getByText('Invalid email or password.').waitFor()
    allowed4xxMatcher = null

    // Navigate to Register & verify client validation + registration -> intended /workouts
    await page.getByRole('link', { name: 'Create account' }).click()
    await page.getByRole('heading', { name: 'Create account' }).waitFor()
    await checkNoHorizontalOverflow(page, 'Register 1440x900')
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'auth-register-desktop.png'),
      fullPage: true,
    })

    await page.getByLabel(/Display Name/i).fill('Athlete QA')
    await page.getByLabel(/^Email$/i).fill('athlete.qa@evolv.fit')
    await page.getByLabel(/^Password \(minimum/i).fill('StrongPass!123')
    await page.getByLabel(/Confirm Password/i).fill('Mismatch!123')
    await page.getByRole('button', { name: 'Create Account' }).click()
    await page.getByText('Passwords do not match.').waitFor()

    await page.getByLabel(/Confirm Password/i).fill('StrongPass!123')
    await page.getByRole('button', { name: 'Create Account' }).click()

    // Should return to intended /workouts route
    await page.getByRole('heading', { name: 'Workouts' }).waitFor({ timeout: 10000 })

    // Verify no tokens stored in localStorage or sessionStorage
    const storageDump = await page.evaluate(() => ({
      localKeys: Object.keys(window.localStorage),
      sessionKeys: Object.keys(window.sessionStorage),
      localText: JSON.stringify(window.localStorage),
      sessionText: JSON.stringify(window.sessionStorage),
    }))
    assert(
      !storageDump.localText.includes('eyJ') && !storageDump.sessionText.includes('eyJ'),
      'Access JWT must never be stored in localStorage or sessionStorage'
    )

    // 2. Workout workflow
    await page.getByRole('button', { name: 'Start Workout' }).click()

    allowed4xxMatcher = (res) => res.status() === 400 && res.url().includes('/complete')
    await page.getByRole('button', { name: 'Finish Workout' }).click()
    await page.getByText(/Add at least one exercise/i).waitFor({ timeout: 5000 })
    allowed4xxMatcher = null

    await page.getByRole('button', { name: /Add Exercise/i }).first().click()
    await page.getByRole('dialog').waitFor()
    await page.getByRole('button', { name: /Barbell Bench Press/i }).click()
    await page.getByRole('heading', { name: 'Barbell Bench Press' }).waitFor()

    await page.getByRole('button', { name: /\+ Add Set/i }).click()
    const repsInputs = page.locator('input[aria-label*="repetitions" i]')
    const weightInputs = page.locator('input[aria-label*="weight" i]')
    await repsInputs.nth(0).fill('8')
    await repsInputs.nth(0).blur()
    await weightInputs.nth(0).fill('82.5')
    await weightInputs.nth(0).blur()
    await page.getByRole('button', { name: 'Complete Barbell Bench Press set 1' }).click()
    await page.getByRole('button', { name: 'Remove Barbell Bench Press set 2' }).click()

    await page.getByRole('button', { name: /Add Exercise/i }).first().click()
    await page.getByRole('dialog').waitFor()
    await page.getByRole('button', { name: /Push-Up/i }).click()
    await page.getByRole('heading', { name: 'Push-Up' }).waitFor()
    await page.getByRole('button', { name: 'Complete Push-Up set 1' }).click()

    // Mobile viewport check during active workout (390x844)
    await page.setViewportSize({ width: 390, height: 844 })
    await checkNoHorizontalOverflow(page, 'Active Workout 390x844')
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'active-workout-mobile.png'),
      fullPage: true,
    })
    await page.setViewportSize({ width: 1440, height: 900 })

    await page.getByRole('button', { name: 'Finish Workout' }).click()
    await page.getByText(/\+10 XP/i).first().waitFor({ timeout: 5000 })
    await page.keyboard.press('Escape')

    // 3. Reload browser & verify HttpOnly refresh cookie restores session cleanly
    await page.reload({ waitUntil: 'networkidle' })
    await page.getByRole('heading', { name: 'Workouts' }).waitFor({ timeout: 10000 })
    await page.getByText('Training Session').first().waitFor()

    // 4. Nutrition workflow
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

    await page.getByRole('button', { name: 'Targets' }).click()
    await page.getByLabel(/Calories \(kcal\)/i).fill('2400')
    await page.getByRole('button', { name: /Save Targets/i }).click()
    await page.getByText('2,400').first().waitFor()

    // 5. Dashboard & Progress
    await navigateTo(page, 'Dashboard')
    await page.getByText('12 XP').first().waitFor()
    await page.getByText('Completed').first().waitFor()
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'dashboard-desktop.png'),
      fullPage: true,
    })

    await navigateTo(page, 'Progress')
    await page.getByRole('heading', { name: 'Progress' }).waitFor()
    await page.getByText('Barbell Bench Press').first().waitFor()

    // 6. Responsive sweep across 360x800, 390x844, 768x1024 while authenticated
    const viewports = [
      { width: 768, height: 1024 },
      { width: 390, height: 844 },
      { width: 360, height: 800 },
    ]
    const routes = ['Dashboard', 'Workouts', 'Nutrition', 'Progress', 'Profile']
    for (const vp of viewports) {
      await page.setViewportSize(vp)
      for (const route of routes) {
        await navigateTo(page, route)
        await page.waitForTimeout(150)
        await checkNoHorizontalOverflow(page, `${route} ${vp.width}x${vp.height}`)
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 })

    // 7. Independent User B browser context isolation check (while User A remains logged in)
    const contextB = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    })
    const pageB = await contextB.newPage()
    try {
      await pageB.goto(`${FRONTEND_URL}/register`, { waitUntil: 'networkidle' })
      await pageB.getByLabel(/Display Name/i).fill('Athlete B')
      await pageB.getByLabel(/^Email$/i).fill('athlete.b@evolv.fit')
      await pageB.getByLabel(/^Password \(minimum/i).fill('StrongPassB!123')
      await pageB.getByLabel(/Confirm Password/i).fill('StrongPassB!123')
      await pageB.getByRole('button', { name: 'Create Account' }).click()
      await pageB.getByRole('heading', { name: /Athlete B/i }).waitFor({ timeout: 10000 })

      const dashB = await pageB.locator('main').innerText()
      assert(dashB.includes('0 XP'), 'User B dashboard must show 0 XP (isolated from User A)')
      assert(/pending/i.test(dashB), 'User B dashboard must show Pending (isolated from User A)')

      // Logging out User B must NOT log out User A
      await navigateTo(pageB, 'Profile')
      await pageB.getByText('athlete.b@evolv.fit').waitFor()
      await pageB.getByRole('button', { name: 'Log Out' }).click()
      await pageB.getByRole('heading', { name: 'Sign in' }).waitFor()
    } finally {
      await contextB.close()
    }

    // Verify User A is still authenticated with 12 XP after User B logged out
    await page.reload({ waitUntil: 'networkidle' })
    await navigateTo(page, 'Dashboard')
    await page.getByText('12 XP').first().waitFor()

    // 8. Profile Sessions, Logout, Login, and Revoke-All for User A
    await navigateTo(page, 'Profile')
    await page.getByRole('heading', { name: 'Profile' }).waitFor()
    await page.getByText('athlete.qa@evolv.fit').waitFor()
    await page.getByText('Current session').waitFor()
    await page.getByRole('button', { name: 'Log Out' }).click()
    await page.getByRole('heading', { name: 'Sign in' }).waitFor()

    // Visiting protected route after logout redirects to /login (401 on /auth/refresh expected)
    allowed4xxMatcher = (res) => res.status() === 401 && res.url().includes('/auth/refresh')
    await page.goto(`${FRONTEND_URL}/profile`, { waitUntil: 'networkidle' })
    await page.getByRole('heading', { name: 'Sign in' }).waitFor()
    allowed4xxMatcher = null

    // Log back in and verify revoke-all
    await page.getByLabel(/^Email$/i).fill('athlete.qa@evolv.fit')
    await page.getByLabel(/^Password$/i).fill('StrongPass!123')
    await page.getByRole('button', { name: 'Sign In' }).click()
    await page.getByRole('heading', { name: 'Profile' }).waitFor({ timeout: 10000 })
    await page.getByRole('button', { name: 'Sign Out All Devices' }).click()
    await page.getByRole('button', { name: 'Confirm Sign Out All' }).click()
    await page.getByRole('heading', { name: 'Sign in' }).waitFor()

    // Responsive check on /login at 360x800
    await page.setViewportSize({ width: 360, height: 800 })
    await checkNoHorizontalOverflow(page, 'Login 360x800')

    assert(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(' | ')}`)
    assert(pageErrors.length === 0, `Uncaught page errors: ${pageErrors.join(' | ')}`)
    assert(clientErrors.length === 0, `Unexpected 4xx errors: ${clientErrors.join(' | ')}`)
    assert(serverErrors.length === 0, `Server 5xx errors: ${serverErrors.join(' | ')}`)

    console.log(
      'BROWSER QA PASSED: Full Auth, Session Restore, Refresh, Logout, Revoke-All, and Responsive Workflows Succeeded.'
    )
  } catch (err) {
    console.error('DIAGNOSTIC URL:', page.url())
    console.error('DIAGNOSTIC clientErrors:', clientErrors)
    console.error('DIAGNOSTIC serverErrors:', serverErrors)
    console.error('DIAGNOSTIC consoleErrors:', consoleErrors)
    console.error('DIAGNOSTIC pageErrors:', pageErrors)
    throw err
  } finally {
    await context.close()
    await browser.close()
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
