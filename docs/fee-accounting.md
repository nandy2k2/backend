# Student fee accounting

## Pages

- Finance > Fee accounting mapping: `/fee-accounting-mapping`
- Finance > Fee accounting posting: `/fee-accounting-posting`
- Finance > Fee accounting reconciliation: `/fee-accounting-reconciliation`
- Finance > Fee accounting log: `/fee-accounting-log`

All APIs require an authenticated staff account with access to the corresponding
page. Institution scope comes from the verified login, not a submitted colid.

## Before enabling

1. Create the appropriate accounts in Finance. Obtain the accountant's approval
   for revenue recognition and the treatment of scholarships and refunds.
2. Choose a receivable control account, income/deferred-income account,
   collection clearing account and concession account. A refund offset account
   is required when actual refunds exist. This bridge does not establish refund
   entitlement or change cancellation/student status.
3. Add a disabled mapping and review the Posting preview. Blank category/item
   means any category/item. The most specific category-and-item mapping wins;
   category-only wins over item-only, and both win over the global fallback.
   A disabled specific mapping blocks fallback automatic posting for that scope.
4. Check existing manual journals before enabling. This is NOT an automatic
   migration of previously posted manual accounting. Existing matching student
   ledger records are included when automatic posting is enabled. Do not also
   import an opening receivable balance for the same records. Rectify duplicate
   historical manual accounting using the institution's approved migration plan.
   Initial payment postings use the ledger's cumulative paid amount and its last
   paid date; they do not reconstruct every historical receipt date. Review the
   cutover period before using those postings in historical financial reports.
5. Enable the mapping only after reviewing those balances. For unearned tuition
   or refundable deposits select the appropriate liability account rather than
   revenue. Periodic revenue recognition and gateway-to-bank settlement remain
   separate Finance processes; the collection account can be a clearing account.

## Posting behavior

The fee ledger remains authoritative and is never modified by this service.
Posting does not run from Fee Configuration templates. It runs only from actual
student ledger records with enabled mappings.

| Source change | Debit | Credit |
| --- | --- | --- |
| Fee charge | Receivable | Mapped income/liability |
| Payment recognized in ledger.paid | Collection clearing | Receivable |
| Concession | Concession | Receivable |
| Actual refund (refundedamount) | Refund offset/payable | Collection clearing |

Negative scholarship charges produce reversing charge entries, not fictitious
cash receipts. Fee-category-transfer retired charges retain collected amounts,
and transfer credit rows are accounting credits, not additional collections.
Explicit legacy negative payment rows are recognized from their existing
`Payment for ledger entry <id>` marker. Ambiguous or inconsistent legacy rows
are blocked and displayed for review, not guessed.

Pending gateway/cheque transactions are not recognized until the collection
logic changes the student ledger. Existing cheque reconciliation delegates its
accounting journal to this bridge only when its fee mapping is enabled; its fee
collection behavior is unchanged.

Receipt cancellation reduces ledger.paid and automatically creates the reverse
payment journal. Refund cancellation reverses the refund offset journal.
Editing or deleting an already-posted source creates adjustments or reversals;
posted journals and posting logs are not editable/deletable through these pages.
The journal model also blocks editing/deleting automatic fee entries through
existing Mongoose journal update/delete paths.

## Reliability and timing

- Ledger write operations trigger a best-effort asynchronous wake-up. A periodic
  reconciliation sweep runs every minute and after restart, covering bulk writes,
  direct MongoDB writes, deletions and transactions committed after a wake-up.
- This is a current-state accounting projection, not a replacement for receipt
  audit history. Multiple changes before a sweep may be netted into one adjustment.
- Each ledger has a projection revision. Source reads, balanced journal rows,
  immutable posting log and projection revision commit in ONE MongoDB transaction.
- Unique indexes protect ledger projections, voucher revisions and journal lines.
  Concurrent or repeated runs therefore cannot post the same revision twice.
- The database MUST support transactions (replica set/Atlas or sharded deployment).
  There is deliberately no unsafe nontransactional fallback. Failures remain
  visible and retryable without failing a successful fee collection.
- Errors retain a persistent history, including resolution and retry attempts.
- Posting preview and Run use the same filters, but Run always rereads current
  committed ledger data; the displayed preview is not a frozen accounting batch.

## Reconciliation

Compare expected student receivable with automatic fee journal receivable by
ledger record. The report includes deleted sources awaiting reversal. It does
not silently treat unrelated manual journals as automatic fee postings. Resolve
source arithmetic errors or missing accounts, then run Posting again. Existing
manual control-account entries require a separate opening-balance review.

The journal retains the student name, regno, ledger ID, academic year,
institution, cost centre, revision and transaction reference. Posting logs retain
the source snapshot and complete debit/credit lines. User preferences, fee
eligibility, payment allocations and the original collection logic are unchanged.
