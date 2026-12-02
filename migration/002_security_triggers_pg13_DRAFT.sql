-- Mahgold PostgreSQL 13 security triggers (REVIEW-ONLY DRAFT)
-- NOT EXECUTED. Depends on migration/001_initial_schema_pg13_DRAFT.sql.
-- Payments are deliberately disabled: paid is rejected on INSERT and UPDATE.

BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.reject_paid_while_payment_disabled()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
BEGIN
  IF NEW.status = 'paid' THEN
    RAISE EXCEPTION 'Payment confirmation is disabled'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'INSERT' AND NEW.status <> 'pending' THEN
    RAISE EXCEPTION 'New orders must start as pending'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'pending' AND NEW.status IN ('awaiting_payment','cancelled','payment_failed'))
      OR
      (OLD.status = 'awaiting_payment' AND NEW.status IN ('cancelled','payment_failed'))
      OR
      (OLD.status = 'paid' AND NEW.status = 'processing')
      OR
      (OLD.status = 'processing' AND NEW.status = 'shipped')
      OR
      (OLD.status = 'shipped' AND NEW.status = 'completed')
    ) THEN
      RAISE EXCEPTION 'Invalid order status transition: % -> %', OLD.status, NEW.status
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS mahgold_orders_payment_and_transition_guard ON public.orders;
CREATE TRIGGER mahgold_orders_payment_and_transition_guard
BEFORE INSERT OR UPDATE OF status ON public.orders
FOR EACH ROW
EXECUTE FUNCTION mahgold_private.reject_paid_while_payment_disabled();

CREATE OR REPLACE FUNCTION mahgold_private.record_order_status_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.order_status_events(order_id, status, note)
    VALUES (NEW.id, NEW.status, 'Order created');
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.order_status_events(order_id, status, note)
    VALUES (NEW.id, NEW.status, NULL);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS mahgold_orders_status_history ON public.orders;
CREATE TRIGGER mahgold_orders_status_history
AFTER INSERT OR UPDATE OF status ON public.orders
FOR EACH ROW
EXECUTE FUNCTION mahgold_private.record_order_status_event();

CREATE OR REPLACE FUNCTION mahgold_private.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS mahgold_products_updated_at ON public.products;
CREATE TRIGGER mahgold_products_updated_at
BEFORE UPDATE ON public.products
FOR EACH ROW EXECUTE FUNCTION mahgold_private.set_updated_at();

DROP TRIGGER IF EXISTS mahgold_cart_updated_at ON public.customer_cart_items;
CREATE TRIGGER mahgold_cart_updated_at
BEFORE UPDATE ON public.customer_cart_items
FOR EACH ROW EXECUTE FUNCTION mahgold_private.set_updated_at();

DROP TRIGGER IF EXISTS mahgold_orders_updated_at ON public.orders;
CREATE TRIGGER mahgold_orders_updated_at
BEFORE UPDATE ON public.orders
FOR EACH ROW EXECUTE FUNCTION mahgold_private.set_updated_at();

DROP TRIGGER IF EXISTS mahgold_reservations_updated_at ON public.inventory_reservations;
CREATE TRIGGER mahgold_reservations_updated_at
BEFORE UPDATE ON public.inventory_reservations
FOR EACH ROW EXECUTE FUNCTION mahgold_private.set_updated_at();

DROP TRIGGER IF EXISTS mahgold_store_settings_updated_at ON public.store_settings;
CREATE TRIGGER mahgold_store_settings_updated_at
BEFORE UPDATE ON public.store_settings
FOR EACH ROW EXECUTE FUNCTION mahgold_private.set_updated_at();

DROP TRIGGER IF EXISTS mahgold_site_content_updated_at ON public.site_content;
CREATE TRIGGER mahgold_site_content_updated_at
BEFORE UPDATE ON public.site_content
FOR EACH ROW EXECUTE FUNCTION mahgold_private.set_updated_at();

-- IMPORTANT:
-- 1) Do not apply until table/column reconciliation and independent test review finish.
-- 2) SECURITY DEFINER function ownership must be a non-login migration/owner role.
-- 3) Revoke EXECUTE from PUBLIC and grant only what is strictly needed after roles exist.
-- 4) The current unconditional paid block is intentional. Enabling payments later requires
--    a separately reviewed gateway-verification design; never simply remove this guard.
-- 5) API must write order and items/status history in a single transaction.
-- 6) This draft does not yet implement reservation release/consumption, stock locking,
--    idempotency enforcement, product price recalculation or admin step-up validation.

COMMIT;
