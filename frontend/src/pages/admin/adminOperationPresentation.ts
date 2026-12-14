import type { AdminOperationItem } from '../../api/adminOperationsTypes'
import type { AdminQueryValues } from './useAdminQuery'

export const operationKinds = new Map([
  ['payment', '결제'],
  ['refund', '환불'],
  ['card_deletion', '카드 삭제'],
  ['notification', '메일'],
  ['invoice', '세금계산서'],
])

export const operationStates = new Map([
  ['manual_review', '운영자 확인 필요'],
  ['pending', '처리 대기'],
  ['processing', '처리 중'],
  ['scheduled', '예약됨'],
  ['delete_pending', '삭제 대기'],
  ['revoking', '카드 삭제 중'],
  ['requested', '발급 요청'],
  ['uncertain', '결과 미확정'],
  ['sending', '발송 중'],
  ['failed', '실패'],
  ['suspend_pending', '이용 중지 대기'],
  ['failed_definitive', '실패 확정'],
  ['succeeded', '완료'],
  ['sent', '발송 완료'],
  ['issued', '발급 완료'],
  ['rejected', '거절'],
  ['completed', '완료'],
])

export const operationEnvironments = new Map([
  ['toss_live', '실결제'],
  ['toss_test', '테스트'],
  ['unknown', '환경 미상'],
])

const workspaceContextReset: AdminQueryValues = {
  origin: undefined,
  month: undefined,
  workspace_page: undefined,
  credit_page: undefined,
  credit_kind: undefined,
  payment_page: undefined,
}

export function operationTarget(item: AdminOperationItem): AdminQueryValues | undefined {
  if (item.kind === 'notification')
    return {
      tab: 'notifications',
      notification: item.id,
      notifications_page: undefined,
      notifications_state: undefined,
      notifications_environment: undefined,
      notifications_event: undefined,
    }
  if (item.kind === 'invoice')
    return {
      tab: 'invoices',
      invoice: item.id,
      invoice_status: 'all',
      invoice_page: undefined,
    }
  if (!item.workspace_id) return undefined
  return {
    tab: 'workspaces',
    workspace: item.workspace_id,
    operation: item.id,
    operation_kind: item.kind,
    ...workspaceContextReset,
  }
}

export function operationsFilter(severity?: '1' | '2'): AdminQueryValues {
  return {
    tab: 'operations',
    operations_kind: undefined,
    operations_state: undefined,
    operations_environment: undefined,
    operations_severity: severity,
    operations_page: undefined,
  }
}
