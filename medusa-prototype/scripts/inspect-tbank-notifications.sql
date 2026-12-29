-- Run separately on the store and control databases. Never output identifiers,
-- callback payloads, endpoint URLs or customer information.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '10s';

SELECT status, lifecycle_state, count(*) AS notifications, max(created_at) AS latest
FROM tbank_notification
WHERE deleted_at IS NULL AND created_at >= now() - interval '30 days'
  AND status IN ('AUTHORIZED','CONFIRMED','REFUNDED','PARTIAL_REFUNDED','REJECTED')
GROUP BY status, lifecycle_state ORDER BY 1, 2;

SELECT lifecycle_state, correlation_kind, success, count(*) AS fiscal_documents, max(created_at) AS latest
FROM tbank_fiscal_receipt
WHERE deleted_at IS NULL AND created_at >= now() - interval '30 days'
GROUP BY lifecycle_state, correlation_kind, success ORDER BY 1, 2, 3;

SELECT count(*) AS receipt_conflicts, max(created_at) AS latest
FROM tbank_notification_conflict
WHERE deleted_at IS NULL AND status = 'RECEIPT' AND created_at >= now() - interval '30 days';

-- Exclude recent transactions to allow asynchronous correlation. A missing
-- match is a review candidate, not proof the cash register failed to issue a receipt.
WITH events AS (
  SELECT terminal_key, payment_id, order_id, status,
    CASE WHEN status = 'CONFIRMED' THEN 'prepayment' ELSE 'refund' END AS kind
  FROM tbank_notification
  WHERE deleted_at IS NULL AND success AND status IN ('CONFIRMED', 'REFUNDED')
    AND created_at BETWEEN now() - interval '30 days' AND now() - interval '1 day'
)
SELECT e.status, count(*) AS payments,
  count(*) FILTER (WHERE NOT EXISTS (
    SELECT 1 FROM tbank_fiscal_receipt r
    WHERE r.deleted_at IS NULL AND r.terminal_key = e.terminal_key
      AND r.payment_id = e.payment_id AND r.order_id = e.order_id AND r.success
      AND r.lifecycle_state = 'processed' AND r.correlation_kind = e.kind
  )) AS without_linked_receipt
FROM events e GROUP BY e.status ORDER BY e.status;
ROLLBACK;
