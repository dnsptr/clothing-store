-- Aggregate only. Called in a read-only session by store-monitor.mjs.
WITH confirmations AS (
  SELECT terminal_key, payment_id, order_id, created_at AS at
  FROM tbank_notification
  WHERE deleted_at IS NULL AND success AND status = 'CONFIRMED'
  UNION ALL
  SELECT terminal_key, poll_payment_id, order_id, poll_confirmed_at
  FROM tbank_payment_attempt
  WHERE deleted_at IS NULL AND poll_confirmed_at IS NOT NULL AND poll_payment_id IS NOT NULL
), paid AS (
  SELECT terminal_key, payment_id, order_id, min(at) AS confirmed_at
  FROM confirmations WHERE at >= now() - interval '30 days'
  GROUP BY terminal_key, payment_id, order_id
)
SELECT json_build_object(
  'order_missing', count(*) FILTER (
    WHERE confirmed_at < now() - interval '5 minutes' AND NOT EXISTS (
      SELECT 1 FROM checkout_hold h JOIN order_cart oc ON oc.cart_id = h.cart_id
      WHERE h.payment_session_id = paid.order_id AND h.deleted_at IS NULL AND oc.deleted_at IS NULL
    )
  ),
  'receipt_missing', count(*) FILTER (
    WHERE confirmed_at < now() - interval '30 minutes' AND NOT EXISTS (
      SELECT 1 FROM tbank_fiscal_receipt r WHERE r.terminal_key = paid.terminal_key
      AND r.payment_id = paid.payment_id AND r.order_id = paid.order_id AND r.deleted_at IS NULL
      AND r.success AND r.lifecycle_state = 'processed' AND r.correlation_kind = 'prepayment'
    )
  ),
  'manual_review', (SELECT count(*) FROM tbank_notification WHERE deleted_at IS NULL AND lifecycle_state = 'manual_review')
    + (SELECT count(*) FROM tbank_payment_attempt WHERE deleted_at IS NULL AND poll_state = 'manual_review')
    + (SELECT count(*) FROM tbank_fiscal_receipt WHERE deleted_at IS NULL AND lifecycle_state = 'manual_review'),
  'fiscal_review', (SELECT count(*) FROM tbank_refund_operation
    WHERE deleted_at IS NULL AND state <> 'rejected' AND (
      fiscal_state = 'failed' OR state = 'indeterminate' OR
      (state = 'succeeded' AND fiscal_state = 'pending' AND updated_at < now() - interval '30 minutes')
    )),
  'queue_overdue', (SELECT count(*) FROM tbank_notification WHERE deleted_at IS NULL
    AND lifecycle_state IN ('pending','leased','awaiting_correlation') AND created_at < now() - interval '15 minutes')
) FROM paid;
