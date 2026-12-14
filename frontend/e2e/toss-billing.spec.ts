import { execFileSync } from 'node:child_process'
import { test, expect } from '@playwright/test'
import type {
  AdminBillingRequest,
  AdminBillingView,
  AdminRefundPreview,
} from '../src/api/adminBillingTypes'
import type { AdminWorkspaceListResponse, UserResponse } from '../src/api/types'
import type { AdminOperationsResponse } from '../src/api/adminOperationsTypes'
import {
  API_BASE_URL,
  newAccount,
  submitCredentials,
  verifyEmail,
  verifyPhone,
  storedToken,
} from './support/app'

test.use({ trace: 'off', screenshot: 'off', video: 'off' })

test.describe('Toss test billing', () => {
  test.skip(process.env.E2E_TOSS_TEST !== '1', 'Explicit Toss test mode and test keys required')
  test('card registration and subscription approval', async ({ page, request }) => {
    test.setTimeout(240_000)
    page.setDefaultTimeout(30_000)
    const account = newAccount()
    const signup = await request.post(`${API_BASE_URL}/auth/signup`, { data: account })
    expect(signup.status()).toBe(201)
    await page.goto('/login')
    await submitCredentials(page, account, '로그인')
    await expect(page.getByRole('heading', { name: '문서 변환하기' })).toBeVisible()
    await verifyEmail(page, account)
    // Toss 카드 등록(`TossBillingService.beginBilling`)도 계약 2.37.0 부터 휴대폰 인증을
    // 전제한다 — 인증 없이는 아래 "Start 월 99,000원 정기결제 시작" 클릭이 403 으로 막힌다.
    await verifyPhone(page, account)
    await page.goto('/usage')
    await page
      .getByLabel('금액, 제공량, 매월 자동결제, 갱신 중단 및 환불 조건을 확인하고 동의합니다.')
      .check()
    await page.getByRole('button', { name: 'Start 월 99,000원 정기결제 시작', exact: true }).click()
    await expect.poll(() => page.frames().length).toBeGreaterThan(1)
    // The hosted provider UI must load; synthetic-card interactions are added from observed labels.
    await expect
      .poll(async () =>
        (
          await Promise.all(
            page
              .frames()
              .slice(1)
              .map((f) =>
                f
                  .locator('body')
                  .innerText()
                  .catch(() => ''),
              ),
          )
        ).join(''),
      )
      .toContain('카드')
    const frame = page.frames().find((f) => f.parentFrame() !== null)!
    await frame.getByLabel('카드번호 1 ~ 4 자리', { exact: true }).fill('9410')
    await frame.getByLabel('카드번호 5 ~ 8 자리', { exact: true }).fill('8800')
    await frame.getByLabel('카드번호 9 ~ 12 자리', { exact: true }).fill('0000')
    await frame.getByLabel('카드번호 13 ~ 16 자리', { exact: true }).fill('0000')
    await frame.getByLabel('카드 유효기간', { exact: true }).fill('1230')
    // The hosted form differs by test MID. Toss's public sample MID asks for identity
    // fragments, while an automatic-billing merchant test MID can omit them.
    const birthDate = frame.getByLabel('주민등록번호 생년월일', { exact: true })
    if ((await birthDate.count()) > 0) {
      await birthDate.fill('900101')
      await frame.getByLabel('주민등록번호 성별', { exact: true }).fill('1')
    }
    await frame
      .getByRole('checkbox', { name: '[필수] 서비스 이용 약관, 개인정보 처리 동의', exact: true })
      .check()
    await frame.getByRole('button', { name: '다음', exact: true }).click()
    await expect
      .poll(
        () =>
          page.url().includes('/billing/callback') ||
          page.frames().some((current) => current.url().includes('sms-authentication')),
      )
      .toBe(true)
    const verification = page
      .frames()
      .find((current) => current.url().includes('sms-authentication'))
    if (verification) {
      // Merchant test MIDs can add Toss's sandbox identity step. The documented
      // test code is accepted without sending an SMS, so no personal data is used.
      await verification.locator('input[name="customerName"]').fill('김토스')
      await verification.getByLabel('주민등록번호 생년월일', { exact: true }).fill('900101')
      await verification.getByLabel('주민등록번호 성별', { exact: true }).fill('1')
      await verification.locator('button[aria-label="통신사 선택"]').click()
      await verification.getByText('SKT', { exact: true }).click()
      await verification.locator('input[name="phoneNumber"]').fill('01012345678')
      await verification.locator('button[aria-label="인증번호 받기"]').click()
      await verification.getByLabel('인증번호', { exact: true }).fill('000000')
      await verification.getByRole('button', { name: '확인', exact: true }).click()
    }
    await expect(page.getByRole('status')).not.toContainText(
      '카드 등록과 결제 결과를 확인하고 있습니다',
      { timeout: 90_000 },
    )
    await expect(page.getByRole('status')).toContainText('구독이 적용되었습니다', {
      timeout: 90_000,
    })
    expect(new URL(page.url()).search).toBe('')
    await page.getByRole('link', { name: '플랜·사용량으로 돌아가기' }).click()
    await expect(page.getByText('월 99,000원 · 50크레딧', { exact: true })).toBeVisible()
    const token = await storedToken(page)
    const headers = { Authorization: `Bearer ${token}` }
    const workspaces = await (await request.get(`${API_BASE_URL}/workspaces`, { headers })).json()
    const workspace = workspaces.items[0].id as string
    const base = `${API_BASE_URL}/workspaces/${workspace}/subscription`
    const read = async () => (await request.get(base, { headers })).json()
    const initial = await read()
    expect(initial.payments).toHaveLength(1)
    expect(initial.payments[0].provider).toBe('toss_test')
    const receipt = await request.get(
      `${API_BASE_URL}/workspaces/${workspace}/payments/${initial.payments[0].id}/receipt`,
      { headers },
    )
    expect(receipt.status()).toBe(200)
    expect(new URL((await receipt.json()).receipt_url).protocol).toBe('https:')
    // Only the disposable runner database is eligible for accelerated time and synthetic administrator fixtures.
    const container = process.env.E2E_PG_CONTAINER
    if (container !== 'easydoc-toss-e2e' || !/^[0-9a-f-]{36}$/.test(workspace))
      throw new Error('Isolated Toss E2E database required')
    const sql = (statement: string) =>
      execFileSync(
        'docker',
        [
          'exec',
          container,
          'psql',
          '-U',
          'postgres',
          '-d',
          'easydoc',
          '-v',
          'ON_ERROR_STOP=1',
          '-c',
          statement,
        ],
        { stdio: 'pipe' },
      )
    sql(
      `UPDATE workspace_subscriptions SET cycle_ends_at=now()-interval '1 day' WHERE workspace_id='${workspace}'`,
    )
    await expect
      .poll(async () => (await read()).payments.length, { timeout: 90_000, intervals: [1000] })
      .toBe(2)
    const renewed = await read()
    expect(renewed.subscription.status).toBe('active')
    expect(renewed.payments.every((p: { status: string }) => p.status === 'paid')).toBe(true)
    await page.reload()
    await page.getByRole('button', { name: '구독 갱신 중단', exact: true }).click()
    await expect(page.getByRole('status')).toContainText('다음 자동결제가 중단되었습니다.')
    const canceled = await read()
    expect(canceled.subscription.status).toBe('canceling')
    expect(canceled.payments.every((p: { status: string }) => p.status === 'paid')).toBe(true)
    const creditsUrl = `${API_BASE_URL}/workspaces/${workspace}/credits`
    const creditsBeforeRefund = await request.get(creditsUrl, { headers })
    expect(creditsBeforeRefund.status()).toBe(200)
    expect(await creditsBeforeRefund.json()).toMatchObject({ balance: 50, available: 50 })
    sql(
      `UPDATE users SET is_admin=true WHERE id=(SELECT user_id FROM workspaces WHERE id='${workspace}')`,
    )
    const adminIdentity = await request.get(`${API_BASE_URL}/auth/me`, { headers })
    expect(adminIdentity.status()).toBe(200)
    const adminUser = (await adminIdentity.json()) as UserResponse
    expect(adminUser.is_admin).toBe(true)
    const month = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
    }).format(new Date())
    // Only the payment associated with the current credit cycle can be refunded automatically.
    const oldPayment = initial.payments[0].id as string
    const currentPayment = renewed.payments.find((p: { id: string }) => p.id !== oldPayment)
      .id as string
    const refundPath = (payment: string) =>
      `${API_BASE_URL}/admin/workspaces/${workspace}/payments/${payment}/refund`
    const oldPreviewResponse = await request.get(`${refundPath(oldPayment)}-preview`, { headers })
    expect(oldPreviewResponse.status()).toBe(200)
    const oldPreview = (await oldPreviewResponse.json()) as AdminRefundPreview
    expect(oldPreview).toMatchObject({ allowed: false, amount: 0, recovery_credits: 0 })
    expect(oldPreview.blocked_reason).toBeTruthy()

    const previewResponse = await request.get(`${refundPath(currentPayment)}-preview`, { headers })
    expect(previewResponse.status()).toBe(200)
    const preview = (await previewResponse.json()) as AdminRefundPreview
    expect(preview).toMatchObject({
      allowed: true,
      granted_credits: 50,
      used_credits: 0,
      amount: 99_000,
      recovery_credits: 50,
      stop_renewal: true,
    })
    const data = {
      operation_id: crypto.randomUUID(),
      amount: preview.amount,
      recovery_credits: preview.recovery_credits,
      stop_renewal: preview.stop_renewal,
      reason: '격리된 Toss 테스트 환불',
      expected_revision: preview.expected_revision,
    }
    expect((await request.post(refundPath(oldPayment), { headers, data })).status()).toBe(409)
    expect((await request.post(refundPath(currentPayment), { headers, data })).status()).toBe(200)
    expect((await request.post(refundPath(currentPayment), { headers, data })).status()).toBe(200)
    const recovered = await request.get(
      `${API_BASE_URL}/admin/workspaces/${workspace}/billing/requests/${data.operation_id}`,
      { headers },
    )
    expect(recovered.status()).toBe(200)
    const operation = (await recovered.json()) as AdminBillingRequest
    expect(operation).toMatchObject({
      operation_id: data.operation_id,
      kind: 'refund',
      status: 'completed',
    })
    expect(Number.isFinite(Date.parse(operation.created_at))).toBe(true)
    expect(Number.isFinite(Date.parse(operation.updated_at))).toBe(true)
    const refunded = await read()
    expect(refunded.payments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: oldPayment, status: 'paid', refunded_amount: 0 }),
        expect.objectContaining({
          id: currentPayment,
          status: 'refunded',
          refunded_amount: 99_000,
        }),
      ]),
    )
    const credits = await request.get(creditsUrl, { headers })
    expect(credits.status()).toBe(200)
    expect(await credits.json()).toMatchObject({ balance: 0, available: 0 })
    expect(refunded.subscription.status).toBe('canceling')
    const billingResponse = await request.get(
      `${API_BASE_URL}/admin/workspaces/${workspace}/billing`,
      { headers },
    )
    expect(billingResponse.status()).toBe(200)
    const billing = (await billingResponse.json()) as AdminBillingView
    const refundAudit =
      billing.audit?.filter((entry) => entry.operation_id === data.operation_id) ?? []
    expect(refundAudit).toHaveLength(1)
    expect(refundAudit[0]).toMatchObject({
      actor_user_id: adminUser.id,
      action: 'refund',
      status: 'completed',
      reason: '격리된 Toss 테스트 환불',
      target_id: currentPayment,
    })
    expect(Number.isFinite(Date.parse(refundAudit[0]!.created_at))).toBe(true)
    expect(JSON.stringify(billing)).not.toMatch(
      /"(?:billing_key|payment_key|customer_key|raw_response|provider_response|encrypted_key)"/,
    )
    const queueResponse = await request.get(
      `${API_BASE_URL}/admin/operations?kind=refund&environment=toss_test&state=pending`,
      { headers },
    )
    expect(queueResponse.status()).toBe(200)
    const queue = (await queueResponse.json()) as AdminOperationsResponse
    expect(queue.items).toEqual([])
    expect(queue.total).toBe(0)
    expect(Object.values(queue.counts).reduce((sum, count) => sum + count, 0)).toBe(0)
    const listResponse = await request.get(
      `${API_BASE_URL}/admin/workspaces?month=${month}&q=${encodeURIComponent(account.email)}`,
      { headers },
    )
    expect(listResponse.status()).toBe(200)
    const listing = (await listResponse.json()) as AdminWorkspaceListResponse
    const listedWorkspace = listing.items.find((item) => item.workspace_id === workspace)
    // The list's real-money summaries must never count Toss sandbox approvals or refunds.
    expect(listedWorkspace?.selected_month).toMatchObject({
      month,
      paid_krw: 0,
      refunded_krw: 0,
      recent_events: [],
    })
    await expect.poll(async () => (await read()).billing_state, { timeout: 90_000 }).toBe('revoked')
    await page.reload()
    await expect(page.getByText(/구독 종료 예정/)).toBeVisible()
    await expect(page.getByRole('button', { name: '결제 카드 변경' })).toHaveCount(0)
    await page.goto(`/admin?tab=workspaces&workspace=${workspace}&month=${month}`)
    await expect(page.getByRole('region', { name: '결제 운영 관리' })).toBeVisible()
    await expect(page.getByLabel('조회 월', { exact: true })).toHaveValue(month)
    const refundDetails = page
      .locator('details')
      .filter({ has: page.getByText('환불 관리 작업 1건', { exact: true }) })
    await refundDetails.locator('summary').click()
    await expect(refundDetails.getByText(new RegExp(data.operation_id))).toBeVisible()
    await page.reload()
    await expect(page.getByRole('region', { name: '결제 운영 관리' })).toBeVisible()
    await expect(page.getByLabel('조회 월', { exact: true })).toHaveValue(month)
  })
})
