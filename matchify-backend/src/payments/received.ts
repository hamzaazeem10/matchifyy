/**
 * What the venue has actually received for a payment. A bank transfer the venue approved for the advance only counts
 * the approved advance until the venue records the balance at the venue; every other payment counts its full amount.
 * Use it wherever money is summed, in place of the payment's amount (also inside payment_kept()).
 */
export const receivedSql = (p = 'p') => `coalesce(CASE WHEN ${p}.balance_received_at IS NULL THEN ${p}.approved_amount END, ${p}.amount)`;
