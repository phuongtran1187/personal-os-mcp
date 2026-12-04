# Phase 1: Data model, scaffold, service subscriptions

## Context

- `src/finance/transfers.ts` (mẫu service finance riêng), `src/finance/common.ts` (`loadAccounts`, `resolveAccount`, `matchOne`, `str`)
- `src/scaffold/templates.ts` (`FOLDERS`, `VAULT_FILES`, `PROPERTY_TYPES`), `src/lib/dates.ts`, `src/vault/paths.ts`
- `docs/code-standards.md`

## Files

- Sửa: `src/scaffold/templates.ts`, `src/lib/dates.ts`, `src/finance/service.ts` (export `resolveCategory`, `quote`, `loadTransactions` hoặc chuyển sang `common.ts`)
- Tạo: `src/finance/subscriptions.ts`

## Steps

1. **Scaffold** (`templates.ts`):
   - `FOLDERS.subscriptions = "Finance/Subscriptions"`.
   - `subscriptionsBase` với view `Active` và `Payments` (xem plan.md); `Payments` khai báo lại formula `vnd: '(amount * if(fx_rate, fx_rate, 1)).round()'`.
   - `subscriptionTemplate`: `amount`, `currency: VND`, `cycle: monthly`, `next_due`, `account`, `category`, `active: true`, `started: "{{date:YYYY-MM-DD}}"`, `cancelled_at`.
   - Thêm vào `VAULT_FILES`, Home template, `PROPERTY_TYPES` (`next_due`, `started`, `cancelled_at` = date).
2. **Dates** (`lib/dates.ts`): `addMonths(date, n, anchorDay?)` thuần UTC-calendar, kẹp ngày cuối tháng; `addCycle(date, cycle, anchorDay)` map `monthly→1, quarterly→3, yearly→12`.
3. **Service** (`subscriptions.ts`):
   - `type Cycle = "monthly" | "quarterly" | "yearly"`; `interface Subscription { path, name, amount, currency, cycle, next_due, account?, category, active, started?, cancelled_at? }`.
   - `toSubscription(r)` → `Subscription | string` (lý do invalid), `loadSubscriptions(ctx)` → `{ subs, incomplete }` (giống `loadTransfers`).
   - `resolveSubscription(ctx, name, { activeOnly })`: match không phân biệt hoa thường; sub đã hủy + `activeOnly` → `UserError` hướng dẫn `update_subscription active=true`.
   - `addSubscription`: validate amount > 0, `assertIsoDate(next_due)`, `resolveAccount`, category expense qua `resolveCategory`, currency mặc định = account currency, `roundAmount`; tên trùng → `UserError`; `vault.create` (fail nếu tồn tại).
   - `updateSubscription`: `setFields` chỉ field truyền vào; `active=false` & không có `cancelled_at` → `today(ctx)`; `active=true` → `cancelled_at: null`.
   - `monthlyEstimateVnd(ctx, sub, lastTx?)`: `amount / months(cycle)` × rate (VND = 1; còn lại `lastTx.fx_rate` hoặc `ctx.rateToVnd(currency, today)`); làm tròn integer.
   - `listSubscriptions`, `recordSubscriptionPayment` — xem phase 2 (cần field `subscription` trên Transaction).

## Validation

- `pnpm typecheck`.
- Unit test `addMonths`/`addCycle` (31/01 → 28/02 → 31/03 với anchor 31; 29/02 năm nhuận; chuyển năm 2026-12 → 2027-01).

## Risks

- Đặt `resolveCategory`/`quote` dùng chung: chuyển sang `common.ts` thay vì import vòng `service.ts` ↔ `subscriptions.ts` (service.ts đã import transfers.ts).
- Tên property `active` dùng chung với Habits (checkbox) — tương thích, không đổi kiểu.
