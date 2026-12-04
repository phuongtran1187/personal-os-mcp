# Plan: Theo dõi subscription + liên kết giao dịch

Status: implemented (chờ migration trên vault thật) · Ngày: 2026-12-03 · Branch: `phuongtran1187/feat-subscription-tracking-plan`

## Mục tiêu

- Lưu mỗi subscription thành 1 note: tên, số tiền, tiền tệ, chu kỳ, ngày đến hạn tiếp theo, tài khoản + category mặc định, còn dùng/đã hủy.
- Mỗi giao dịch chi tiêu có thể trỏ tới subscription của nó (wikilink → hiện trong Backlinks của Obsidian).
- Xem được: chi phí/tháng quy ra VND, tổng đã trả theo thời gian cho từng subscription, cái nào sắp đến hạn.

## Quyết định thiết kế chính

| Chủ đề | Quyết định |
|---|---|
| Vị trí | `Finance/Subscriptions/<Name>.md`; tên note = tên subscription (`safeFileName`), giống Accounts. Không rename (giao dịch link theo tên). |
| Frontmatter | `amount`, `currency`, `cycle` (`monthly` \| `quarterly` \| `yearly`), `next_due` (YYYY-MM-DD), `account` (wikilink Account), `category`, `active` (checkbox), `started`, `cancelled_at`. Phẳng, snake_case. Body tự do (ghi chú, link quản lý gói). |
| Link giao dịch | Field mới `subscription: "[[Finance/Subscriptions/Claude\|Claude]]"` trong frontmatter transaction, dùng `wikiLink()` / `linkTarget()` sẵn có. Obsidian index link trong properties → Backlinks của note subscription liệt kê các lần trả. |
| Chu kỳ | `addMonths(date, n, anchorDay)` trong `lib/dates.ts` + `nextDueAfter()`: cộng tháng, kẹp về ngày cuối tháng; anchor = ngày của `next_due`, trừ khi `next_due` là ngày cuối tháng và ngày của `started` lớn hơn (31/01 → 28/02 → 31/03). Đổi ngày trừ tiền bằng tay vẫn giữ được. |
| Ghi nhận thanh toán | Tool `record_subscription_payment` tạo transaction pre-fill (amount/currency/account/category/memo từ subscription, `subscription` link) rồi đẩy `next_due` lên **1 chu kỳ tính từ `next_due` hiện tại** (không tính từ ngày trả). Trả trễ nhiều kỳ → ghi từng kỳ. |
| `add_transaction` có `subscription` | Chỉ gắn link, **không** đẩy `next_due` (tránh tác dụng phụ ngầm). Muốn đẩy hạn thì dùng `record_subscription_payment`. |
| FX (USD) | Giao dịch: như hiện tại (`quote()`: fetch theo ngày, hoặc `fx_rate` thủ công). Ước tính chi phí/tháng VND: dùng `fx_rate` của giao dịch gần nhất link tới subscription đó; chưa có thì `ctx.rateToVnd(currency, today)`; trả về kèm `fx_rate`/`fx_source` để minh bạch. Tổng đã trả luôn dùng VND thật của từng giao dịch. |
| Hủy | `update_subscription active=false` → set `cancelled_at` = hôm nay (hoặc ngày truyền vào). Sub đã hủy: ẩn khỏi list mặc định, không tính vào tổng/tháng, không vào "sắp đến hạn"; `record_subscription_payment` báo `UserError` ("Reactivate with update_subscription first"). Lịch sử + backlink giữ nguyên. `add/update_transaction` vẫn cho link tới sub đã hủy (để backfill lịch sử). |
| Code | Service mới `src/finance/subscriptions.ts` (như `transfers.ts`); tool đăng ký trong `src/tools/finance.ts` (cùng domain finance). |

## Tool MCP (mới/đổi)

| Tool | Input chính | Output |
|---|---|---|
| `add_subscription` (mới) | `name, amount, currency?` (mặc định theo account), `cycle` (mặc định `monthly`), `next_due`, `account, category, started?` | Subscription + `monthly_vnd_estimate` |
| `update_subscription` (mới) | `name` + bất kỳ: `amount, currency, cycle, next_due, account, category, active, cancelled_at` | Subscription sau update |
| `list_subscriptions` (mới, read-only) | `include_cancelled?`, `due_within_days?` (mặc định 30) | Từng sub: các field + `days_until_due`, `monthly_vnd_estimate`, `paid_count`, `paid_total_vnd`, `last_paid`; tổng: `monthly_total_vnd`, `yearly_total_vnd`, `due_soon[]`, `overdue[]` |
| `record_subscription_payment` (mới) | `name`, `date?` (mặc định hôm nay), override `amount?, currency?, account?, fx_rate?, memo?`, `advance?` (mặc định true) | Transaction tạo ra + `next_due` cũ/mới; `warning` nếu đã có giao dịch link tới sub trong cùng kỳ (chống ghi trùng) |
| `add_transaction` / `update_transaction` (đổi) | thêm `subscription?` (update: `''` để gỡ link) | `Transaction` thêm field `subscription?` |
| `list_transactions` (đổi) | thêm filter `subscription?` | → xem lịch sử trả của 1 sub |
| `today_overview` (đổi) | — | thêm `subscriptions_due` (quá hạn + đến hạn trong 3 ngày) |

`finance_summary` giữ nguyên (subscription vẫn là expense theo category); cân nhắc thêm `subscription_vnd` tổng phần chi đã link — xem câu hỏi mở.

## Vault scaffold

- `FOLDERS.subscriptions = "Finance/Subscriptions"`.
- `Dashboards/Subscriptions.base`: view **Active** (folder Subscriptions, `active == true`, sort `next_due` ASC, cột amount/currency/cycle/account/category) và view **Payments** (folder Transactions, `subscription` không rỗng, group theo `note.subscription`, formula `vnd` giống Finance.base, summary Sum).
- `System/Templates/Subscription.md` để nhập tay trên điện thoại.
- `PROPERTY_TYPES`: `next_due: date`, `started: date`, `cancelled_at: date` (`amount`, `active` đã có).
- `Home.md` template: thêm `## Subscriptions` + `![[Dashboards/Subscriptions.base#Active]]`. Lưu ý: `init-vault` không ghi đè file có sẵn → Home.md của vault thật phải sửa tay (1 dòng) hoặc chấp nhận không có.

## Migration (vault thật, sau khi build + restart session)

1. `pnpm init-vault` → tạo folder, base, template, merge `types.json`.
2. `add_subscription` FPT Play: 130000 VND, monthly, account Momo, Entertainment, `started` 2026-12-03, `next_due` 2027-01-03.
3. `add_subscription` Claude: 111.11 USD, monthly, account VIB Visa Credit, Bills, `started` 2026-12-03, `next_due` 2027-01-03.
4. `update_transaction` gắn `subscription`:
   - `Finance/Transactions/2026/12/2026-12-03-131738-subscription-fpt-play.md` → FPT Play
   - `Finance/Transactions/2026/12/2026-12-03-131741-subscription-claude.md` → Claude
5. Kiểm tra: `list_subscriptions` (2 active, monthly_total ≈ 130,000 + 111.11 × 26,170.1155 ≈ 3,037,762 VND), Backlinks trong Obsidian, thêm dòng embed vào Home.md.

Không viết script migration: chỉ 2 bản ghi, dùng chính các tool mới (cũng là smoke test).

## Phases

| # | Phase | File | Phụ thuộc |
|---|---|---|---|
| 1 | Data model, scaffold, service subscriptions | [phase-01-model-and-service.md](phase-01-model-and-service.md) | — |
| 2 | Link giao dịch + tool MCP + overview | [phase-02-transaction-link-and-tools.md](phase-02-transaction-link-and-tools.md) | 1 |
| 3 | Test, docs, build, migration | [phase-03-tests-docs-migration.md](phase-03-tests-docs-migration.md) | 1, 2 |

## Acceptance criteria

- `pnpm typecheck && pnpm test` xanh; test mới ở `test/subscriptions.test.ts` (+ bổ sung `finance.test.ts` cho field `subscription`).
- Ghi payment → có transaction đúng account/category/currency/FX, có link `subscription`, `next_due` tăng đúng 1 chu kỳ (kể cả cuối tháng, chuyển năm).
- Sub đã hủy không vào tổng/tháng và không ghi payment được; lịch sử vẫn hiện.
- 2 giao dịch hiện có đã link; Backlinks hiển thị trong Obsidian.
- README (bảng tool, vault layout, data model rules), `docs/codebase-summary.md`, `docs/system-architecture.md` cập nhật.

## Câu hỏi mở

1. Chu kỳ: chỉ `monthly | quarterly | yearly` là đủ, hay cần `weekly` / "mỗi N tháng"?
2. Claude trả bằng thẻ VND: ghi theo USD + FX API (như hiện tại) hay ghi số VND thực trên sao kê (đã gồm phí ngoại tệ ~2-3%)? Plan hỗ trợ cả hai qua override `fx_rate`/`amount`+`currency`; cần chọn mặc định.
3. `add_transaction` kèm `subscription` có nên tự đẩy `next_due` khi ngày giao dịch ≥ `next_due` không? (Plan: không.)
4. Trạng thái: `active` checkbox + `cancelled_at` là đủ, hay cần thêm `paused`?
5. Có muốn nhắc hạn (vd tạo task "Gia hạn X" trước N ngày) hay chỉ hiện trong `today_overview`/`list_subscriptions`?
6. `finance_summary` có cần dòng riêng "chi cho subscription" không?
7. FPT Play và Claude: `next_due` 2027-01-03 có đúng ngày trừ tiền thật không (hay ngày khác 03/12)?
