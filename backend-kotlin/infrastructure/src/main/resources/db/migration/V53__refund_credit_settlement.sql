-- Only operations accepted by the new policy may send a new cancellation to Toss.
ALTER TABLE admin_billing_operations ADD COLUMN policy_checked boolean NOT NULL DEFAULT false;

ALTER TABLE credit_transactions ADD COLUMN refund_event_id uuid;
CREATE INDEX credit_transactions_refund_event ON credit_transactions(refund_event_id)
    WHERE refund_event_id IS NOT NULL;

-- The payment identifies the closed cycle. The event allows automatic recovery of amounts
-- released by work that was already running, when the original grant can be reconciled.
ALTER TABLE workspace_credit_accounts
    ADD COLUMN refund_closed_payment_id uuid,
    ADD COLUMN refund_closed_event_id uuid,
    ADD CONSTRAINT refund_closed_event_has_payment CHECK (
        refund_closed_event_id IS NULL OR refund_closed_payment_id IS NOT NULL
    );

CREATE FUNCTION recover_refunded_credit_release() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE recovery numeric;
BEGIN
    recovery := least(OLD.reserved - NEW.reserved, greatest(NEW.balance - NEW.reserved, 0));
    IF recovery > 0 THEN
        NEW.balance := NEW.balance - recovery;
        INSERT INTO credit_transactions(
            id,workspace_id,owner_user_id,kind,balance_delta,reserved_delta,reason,note,payment_id,refund_event_id
        )
        SELECT gen_random_uuid(),id,user_id,'adjust',-recovery,0,'refund',
               'Released work reservation after payment refund',NEW.refund_closed_payment_id,NEW.refund_closed_event_id
        FROM workspaces WHERE id=NEW.workspace_id;
    END IF;
    RETURN NEW;
END $$;

-- It runs before credit_account_change, so the normal account snapshot sees the full change.
CREATE TRIGGER a_recover_refunded_credit_release BEFORE UPDATE ON workspace_credit_accounts
FOR EACH ROW WHEN (
    OLD.refund_closed_event_id IS NOT NULL
    AND NEW.refund_closed_event_id = OLD.refund_closed_event_id
    AND NEW.refund_closed_payment_id = OLD.refund_closed_payment_id
    AND NEW.refund_reserved = OLD.refund_reserved
    AND NEW.balance = OLD.balance
    AND NEW.reserved < OLD.reserved
)
EXECUTE FUNCTION recover_refunded_credit_release();
