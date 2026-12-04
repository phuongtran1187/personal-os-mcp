# Phase 3: Test, docs, build, migration

## Context

- `test/helpers.ts` (`makeCtx`: clock 2026-11-29T14:32:05, USD = 25,000 VND), `test/finance.test.ts`, `test/init-vault.test.ts`
- `README.md`, `docs/codebase-summary.md`, `docs/system-architecture.md`, `docs/code-standards.md`

## Files

- Tạo: `test/subscriptions.test.ts`
- Sửa: `test/finance.test.ts`, `test/init-vault.test.ts`, `README.md`, `docs/codebase-summary.md`, `docs/system-architecture.md`

## Tests (`test/subscriptions.test.ts`, test service không test wiring)

- add: tạo note đúng frontmatter, currency mặc định theo account; trùng tên, account/category lạ, `next_due` sai → `UserError`.
- record payment: transaction có link + pre-fill đúng; USD dùng FX stub (111.11 × 25,000); override `fx_rate`/`amount`; `next_due` +1 tháng, +3, +12; cuối tháng (anchor 31) và chuyển năm; `advance: false` giữ nguyên hạn; ghi 2 lần cùng kỳ → `warning`.
- cancel: `active=false` set `cancelled_at`; payment bị chặn; bị loại khỏi tổng và `due_soon`; `include_cancelled` hiện lại; reactivate xóa `cancelled_at`.
- list: `monthly_total_vnd` (VND + USD + yearly/12), `paid_total_vnd` dùng VND thật của giao dịch, `days_until_due` âm khi quá hạn, giao dịch link tới sub không tồn tại → `incomplete`.
- `finance.test.ts`: `add_transaction` với `subscription`, income + subscription → lỗi, `update_transaction` gỡ link bằng `''`, filter `list_transactions`.
- `init-vault.test.ts`: có folder, base, template, property types mới.
- `today_overview`: `subscriptions_due` trong 3 ngày + quá hạn.

## Docs

- README: bảng tool Finance, vault layout (`Finance/Subscriptions/<name>.md`, template, base), data model rule (link `subscription`, chỉ `record_subscription_payment` đẩy hạn, sub đã hủy), example prompts ("trả Claude tháng này", "subscription nào sắp đến hạn?", "hủy FPT Play").
- `codebase-summary.md`: `finance/subscriptions.ts`, test mới, số tool. `system-architecture.md`: mục Dashboards nhắc Subscriptions.base; note `init-vault` không sửa Home.md có sẵn.

## Gates & rollout

1. `pnpm typecheck && pnpm test && pnpm build`.
2. Commit theo conventional commits trên branch feature (`feat: add subscription tracking`, `docs: ...`); không commit lên `main`, không commit nội dung vault.
3. Restart session Claude Code → chạy migration trong plan.md (init-vault, 2 `add_subscription`, 2 `update_transaction`, kiểm tra, sửa Home.md).

## Rollback

- Code: revert commit. Vault: note subscription có thể bỏ vào `.trash`; field `subscription` trên giao dịch là optional, code cũ bỏ qua (unknown key được giữ nguyên).
