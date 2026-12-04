-- Executes only against a fresh disposable database populated with function
-- definitions extracted from the encrypted backup restore in the same CI job.
-- No source backup application rows are copied into this database.

CREATE TABLE public.products (
  id integer PRIMARY KEY,
  category text NOT NULL,
  pricing_mode text NOT NULL,
  weight_grams numeric(12,3) NOT NULL,
  karat numeric(5,2) NOT NULL,
  labor_mode text NOT NULL,
  labor_value numeric(14,4) NOT NULL,
  seller_profit_percent numeric(8,4) NOT NULL,
  commission_percent numeric(8,4) NOT NULL,
  price_toman bigint NOT NULL DEFAULT 0,
  vat_percent numeric(8,4) NOT NULL DEFAULT 10,
  updated_at timestamptz NOT NULL DEFAULT now(),
  description text
);

CREATE TABLE public.market_quotes (
  id bigserial PRIMARY KEY,
  symbol text NOT NULL,
  price_toman numeric(18,2) NOT NULL CHECK (price_toman >= 0),
  source text NOT NULL,
  is_live boolean NOT NULL,
  observed_at timestamptz NOT NULL
);

CREATE TRIGGER trg_mahgold_product_price
BEFORE INSERT OR UPDATE ON public.products
FOR EACH ROW EXECUTE FUNCTION public.mahgold_set_calculated_product_price();

CREATE TRIGGER trg_mahgold_refresh_auto_product_prices
AFTER INSERT OR UPDATE OF price_toman, observed_at, is_live ON public.market_quotes
FOR EACH ROW EXECUTE FUNCTION public.mahgold_refresh_auto_product_prices();

CREATE TABLE public.product_update_audit (
  updates integer NOT NULL DEFAULT 0
);
INSERT INTO public.product_update_audit(updates) VALUES (0);

CREATE FUNCTION public.count_product_updates()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.product_update_audit SET updates = updates + 1;
  RETURN NEW;
END;
$$;

CREATE TRIGGER test_count_product_updates
AFTER UPDATE ON public.products
FOR EACH ROW EXECUTE FUNCTION public.count_product_updates();

-- Seed one eligible quote, then one auto-priced product.
INSERT INTO public.market_quotes(symbol, price_toman, source, is_live, observed_at)
VALUES ('gold_18k', 5000000.00, 'provider_a', true, now());

INSERT INTO public.products(
  id, category, pricing_mode, weight_grams, karat, labor_mode,
  labor_value, seller_profit_percent, commission_percent, price_toman
) VALUES (
  1, 'انگشتر', 'auto', 2.000, 18.00, 'percent',
  5.0000, 5.0000, 1.0000, 0
);

DO $$
DECLARE
  initial_price bigint;
  changed_price bigint;
  update_count integer;
  quote_count bigint;
BEGIN
  SELECT price_toman INTO initial_price FROM public.products WHERE id = 1;
  IF initial_price <= 0 THEN
    RAISE EXCEPTION 'Fixture failed: initial automatic price was not calculated';
  END IF;

  -- The backup snapshot quote trigger includes price_toman in UPDATE OF.
  UPDATE public.market_quotes SET price_toman = 5100000.00 WHERE id = 1;
  SELECT price_toman INTO changed_price FROM public.products WHERE id = 1;
  IF changed_price <= initial_price THEN
    RAISE EXCEPTION 'Expected quote price update to recalculate product price';
  END IF;

  -- Prove the snapshot's quote trigger does NOT fire for source-only UPDATE:
  -- deliberately make the product price stale with its product trigger disabled.
  ALTER TABLE public.products DISABLE TRIGGER trg_mahgold_product_price;
  UPDATE public.products SET price_toman = 1 WHERE id = 1;
  ALTER TABLE public.products ENABLE TRIGGER trg_mahgold_product_price;
  UPDATE public.product_update_audit SET updates = 0;
  UPDATE public.market_quotes SET source = 'provider_b' WHERE id = 1;
  SELECT price_toman INTO changed_price FROM public.products WHERE id = 1;
  SELECT updates INTO update_count FROM public.product_update_audit;
  IF changed_price <> 1 OR update_count <> 0 THEN
    RAISE EXCEPTION 'Source-only UPDATE unexpectedly invoked quote repricing';
  END IF;

  -- The backup snapshot product trigger is BEFORE INSERT OR UPDATE (all updates).
  -- A non-pricing description update must therefore repair the stale price.
  UPDATE public.products SET description = 'non-pricing-column-touch' WHERE id = 1;
  SELECT price_toman INTO changed_price FROM public.products WHERE id = 1;
  IF changed_price <= 1 THEN
    RAISE EXCEPTION 'Product trigger did not recalculate on a non-pricing-column UPDATE';
  END IF;

  -- A zero quote is schema-valid, but the quote AFTER trigger's product UPDATE
  -- invokes the product BEFORE trigger, which rejects the non-positive latest quote.
  SELECT count(*) INTO quote_count FROM public.market_quotes;
  BEGIN
    INSERT INTO public.market_quotes(symbol, price_toman, source, is_live, observed_at)
    VALUES ('gold_18k', 0.00, 'provider_c', true, now());
    RAISE EXCEPTION 'Expected zero-quote repricing to fail, but INSERT succeeded';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'Expected zero-quote repricing to fail, but INSERT succeeded' THEN
      RAISE;
    END IF;
    IF SQLERRM NOT LIKE '%نرخ معتبر%' THEN
      RAISE EXCEPTION 'Zero quote failed for an unexpected reason: %', SQLERRM;
    END IF;
  END;
  IF (SELECT count(*) FROM public.market_quotes) <> quote_count THEN
    RAISE EXCEPTION 'Failed zero-quote INSERT was not rolled back';
  END IF;
  IF (SELECT price_toman FROM public.products WHERE id = 1) <> changed_price THEN
    RAISE EXCEPTION 'Failed zero-quote INSERT changed the product price';
  END IF;
END;
$$;

SELECT 'backup trigger behavior checks passed' AS result;
