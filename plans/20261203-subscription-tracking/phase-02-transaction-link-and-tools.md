# Phase 2: Link giao dịch, tool MCP, overview

## Context

- `src/finance/service.ts` (`Transaction`, `toTransaction`, `addTransaction`, `updateTransaction`, `listTransactions`)
- `src/tools/finance.ts`, `src/overview/service.ts`

## Files

- Sửa: `src/finance/service.ts`, `src/finance/subscriptions.ts`, `src/tools/finance.ts`, `src/overview/service.ts`

## Steps

1. **Transaction**:
   - `Transaction.subscription?: string` từ `linkTarget(d.subscription)` trong `toTransaction`.
   - `AddTransactionInput.subscription?`: resolve qua `resolveSubscription` (cho phép sub đã hủy), ghi `wikiLink(FOLDERS.subscriptions, name)`; chỉ hợp lệ khi `kind = expense` (UserError nếu income).
   - `updateTransaction`: `subscription: ''` → `null` (gỡ link), `undefined` → giữ nguyên.
   - `TransactionFilter.subscription?` → so `sameName`.
2. **`recordSubscriptionPayment(ctx, input)`** trong `subscriptions.ts`:
   - `resolveSubscription(..., { activeOnly: true })`.
   - Gọi `addTransaction` với giá trị mặc định từ sub, override từ input; `memo` mặc định `Subscription <Name>` (khớp 2 giao dịch hiện có).
   - Chống trùng: có giao dịch link tới sub với `date` trong `[next_due − 1 chu kỳ, next_due)` hoặc cùng ngày → vẫn tạo nhưng trả `warning` (không chặn, vì giá/ngày có thể đổi).
   - `advance !== false` → `next_due = addCycle(next_due, cycle, anchor)`, `setFields` + `vault.write`.
   - Thứ tự: tạo transaction trước, đẩy hạn sau; nếu bước 2 lỗi, trả lỗi kèm path transaction để sửa tay bằng `update_subscription next_due`.
3. **`listSubscriptions(ctx, { include_cancelled, due_within_days = 30 })`**: một lần `loadTransactions` + `loadSubscriptions`; gom giao dịch theo `subscription` → `paid_count`, `paid_total_vnd`, `last_paid`, `fx` mới nhất; `days_until_due` (âm = quá hạn); tổng `monthly_total_vnd`, `yearly_total_vnd` chỉ sub active; `due_soon`, `overdue` sort theo `next_due`. Giao dịch link tới sub không tồn tại → `incomplete` (reason `unknown subscription`).
4. **Tools** (`tools/finance.ts`): đăng ký `add_subscription`, `update_subscription`, `list_subscriptions` (`readOnlyHint`), `record_subscription_payment`; thêm `subscription` vào schema `add_transaction`, `update_transaction`, `list_transactions`. Description `add_transaction` nhắc: "đã có subscription thì dùng record_subscription_payment để đẩy next_due".
5. **Overview**: `todayOverview` thêm `subscriptions_due` = active, `next_due <= today + 3` (gồm quá hạn), field `name, next_due, amount, currency, account`.

## Validation

- `pnpm typecheck`; test ở phase 3.

## Risks

- Bases/Obsidian lưu lại property dạng `[[Claude]]` (không có folder) khi sửa tay → `linkTarget` đã xử lý basename.
- Thay đổi schema tool (thêm field optional) — tương thích ngược.
