'use strict';

// Stage 34 real PostgreSQL 13 integration test. Runs only on disposable CI database.
const { Client } = require('../api-v2/node_modules/pg');
const { randomUUID, createHash } = require('node:crypto');
const cs = process.env.PG_TEST_URL || process.env.DATABASE_URL;
const cfg = cs ? { connectionString: cs } : {
  host: process.env.PGHOST, port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE
};
if (!cfg.host && !cfg.connectionString) throw new Error('PostgreSQL connection variables required');
const client = () => new Client({ ...cfg, ssl: false });
const digest = value => createHash('sha256').update(value).digest('hex');
const contact = {
  name: 'Checkout Integration',
  phone: '+989121234567',
  address: 'Tehran, Integration Street, Building 12',
  note: 'CI checkout test'
};

async function checkout(db, token, key, details = contact) {
  return db.query(
    'SELECT mahgold_private.customer_checkout($1,$2::uuid,$3,$4,$5,$6) AS data',
    [token, key, details.name, details.phone, details.address, details.note]
  );
}

async function grantCheckoutOtp(db, userId, token, phone = contact.phone) {
  const session = await db.query(
    'SELECT id FROM mahgold_private.auth_sessions WHERE token_digest=$1 AND revoked_at IS NULL',
    [token]
  );
  if (session.rowCount !== 1) throw new Error('checkout OTP fixture session missing');
  const otpId = randomUUID();
  await db.query(
    "INSERT INTO mahgold_private.auth_otps(id,user_id,session_id,destination,channel,purpose,code_digest,expires_at,consumed_at,attempts) " +
    "VALUES($1,$2,$3,$4,'sms','checkout',$5,now()+interval '5 minutes',now(),0)",
    [otpId, userId, session.rows[0].id, phone, digest('ci-verified-checkout-otp-' + otpId)]
  );
  await db.query(
    'SELECT mahgold_private.grant_customer_checkout_otp($1,$2::uuid)',
    [token, otpId]
  );
}

async function main() {
  const db = client(), db2 = client();
  await Promise.all([db.connect(), db2.connect()]);
  const userA = randomUUID(), userB = randomUUID();
  const productManual = randomUUID(), productShort = randomUUID(), productAuto = randomUUID();
  const key = randomUUID(), shortKey = randomUUID(), autoKey = randomUUID();
  const rawA = 'checkout-a-' + randomUUID(), rawB = 'checkout-b-' + randomUUID();
  const tokenA = digest(rawA), tokenB = digest(rawB);
  const createdOrderIds = [];
  try {
    await db.query(
      'INSERT INTO public.app_users(id,email) VALUES($1,$2),($3,$4)',
      [userA, userA + '@example.test', userB, userB + '@example.test']
    );
    await db.query(
      "INSERT INTO mahgold_private.auth_sessions(user_id,token_digest,csrf_digest,expires_at) " +
      "VALUES($1,$2,$3,now()+interval '1 hour'),($4,$5,$6,now()+interval '1 hour')",
      [userA, tokenA, 'a'.repeat(64), userB, tokenB, 'b'.repeat(64)]
    );
    await db.query(
      "INSERT INTO public.products(id,name,category,stock,price_toman,pricing_mode) VALUES " +
      "($1,'Manual Checkout Ring','انگشتر',5,1250,'manual')," +
      "($2,'Low Stock Ring','انگشتر',1,2000,'manual')," +
      "($3,'Auto Price Ring','انگشتر',5,1,'auto')",
      [productManual, productShort, productAuto]
    );
    await db.query(
      "UPDATE public.products SET weight_grams=1,karat=18,labor_mode='percent',labor_value=0," +
      "seller_profit_percent=0,commission_percent=0,vat_percent=10,markup_percent=0 WHERE id=$1",
      [productAuto]
    );
    // Use a unique observation fingerprint so this fixture cannot replay an
    // older history row created before pricing-batch audit was introduced.
    const quotePrice = 10000000 + parseInt(randomUUID().slice(0, 6), 16);
    const quoteObservedAt = new Date(Date.now() - 20000).toISOString();
    const quoteResult = await db.query(
      "SELECT mahgold_private.ingest_talasanj_gold18_quote($1::numeric,$2::timestamptz,$2::timestamptz) AS data",
      [String(quotePrice), quoteObservedAt]
    );
    const quoteAudit = quoteResult.rows[0].data;
    if (quoteAudit.duplicate !== false || !quoteAudit.history_id ||
        quoteAudit.source !== 'talasanj' || Number(quoteAudit.price_toman) !== quotePrice) {
      throw new Error('checkout fixture did not create a fresh audited quote: ' + JSON.stringify(quoteAudit));
    }
    const auditProbe = await db.query(
      "SELECT h.id AS history_id,h.quote_id,h.source,h.symbol,h.price_toman,h.observed_at," +
      "a.quote_history_id AS audited_history_id,a.provider,a.formula_version " +
      "FROM mahgold_private.market_quote_history h " +
      "LEFT JOIN mahgold_private.quote_pricing_batch_audit a ON a.quote_history_id=h.id " +
      "WHERE h.id=$1",
      [quoteAudit.history_id]
    );
    if (auditProbe.rowCount !== 1 || auditProbe.rows[0].audited_history_id == null ||
        auditProbe.rows[0].provider !== 'talasanj' ||
        Number(auditProbe.rows[0].formula_version) !== 1) {
      throw new Error('checkout fixture quote audit relationship missing before checkout: ' +
        JSON.stringify({ quoteAudit, auditProbe: auditProbe.rows }));
    }
    await db.query(
      'INSERT INTO public.customer_cart_items(user_id,product_id,quantity) VALUES($1,$2,1)',
      [userA, productAuto]
    );

    // A customer without a checkout-specific SMS proof cannot enter the checkout worker.
    let rejected = false;
    try { await checkout(db, tokenB, randomUUID()); }
    catch (error) { rejected = error.code === '28000' && error.message === 'checkout_otp_required'; if (!rejected) throw error; }
    if (!rejected) throw new Error('checkout without a verified SMS OTP must fail closed');

    await grantCheckoutOtp(db, userA, tokenA);

    // Auto pricing is restricted to the same jewelry categories as the pricing engine.
    await db.query("UPDATE public.products SET category='شمش' WHERE id=$1", [productAuto]);
    rejected = false;
    try { await checkout(db, tokenA, autoKey); }
    catch (error) { rejected = error.code === '22023' && error.message === 'invalid_auto_product_pricing_configuration'; if (!rejected) throw error; }
    if (!rejected) throw new Error('auto-priced checkout must reject categories outside the pricing contract');
    await db.query("UPDATE public.products SET category='انگشتر' WHERE id=$1", [productAuto]);

    // A fresh, audited quote and exact formula parity permit an auto-priced checkout.
    const autoResult = await checkout(db, tokenA, autoKey);
    const autoResponse = autoResult.rows[0].data;
    if (autoResponse.status !== 'pending' || autoResponse.subtotal_toman !== quotePrice ||
        autoResponse.total_toman !== quotePrice) {
      throw new Error('verified auto-priced checkout totals mismatch: ' + JSON.stringify(autoResponse));
    }
    createdOrderIds.push(autoResponse.order_id);
    let q = await db.query('SELECT stock FROM public.products WHERE id=$1', [productAuto]);
    if (q.rows[0].stock !== 4) throw new Error('auto-priced checkout did not reserve stock');
    q = await db.query(
      'SELECT pricing_mode,gold_rate_toman,gold_value_toman,labor_toman,pricing_breakdown ' +
      'FROM public.order_items WHERE order_id=$1', [autoResponse.order_id]
    );
    if (q.rowCount!==1 || q.rows[0].pricing_mode!=='auto' ||
        Number(q.rows[0].gold_rate_toman)!==quotePrice ||
        Number(q.rows[0].gold_value_toman)!==quotePrice ||
        q.rows[0].pricing_breakdown.quote_history_id==null) {
      throw new Error('automatic price order snapshot mismatch');
    }

    // Add a separate manual-price cart; manual price remains independent of the quote.
    await grantCheckoutOtp(db, userA, tokenA);
    await db.query('INSERT INTO public.customer_cart_items(user_id,product_id,quantity) VALUES($1,$2,2)', [userA, productManual]);

    // Race two independent connections through the actual restricted runtime role.
    await Promise.all([db.query('SET ROLE mahgoldi_mahgold_api'), db2.query('SET ROLE mahgoldi_mahgold_api')]);
    const workerPrivilege = await db.query(
      "SELECT has_function_privilege(current_user, " +
      "'mahgold_private.customer_checkout_without_checkout_otp(text,uuid,text,text,text,text)', " +
      "'EXECUTE') AS can_bypass_checkout_otp"
    );
    if (workerPrivilege.rows[0].can_bypass_checkout_otp !== false) {
      throw new Error('runtime API role must not execute the OTP-free checkout worker');
    }
    const [first, concurrentRetry] = await Promise.all([
      checkout(db, tokenA, key),
      checkout(db2, tokenA, key)
    ]);
    await Promise.all([db.query('RESET ROLE'), db2.query('RESET ROLE')]);
    const pair = [first.rows[0].data, concurrentRetry.rows[0].data];
    if (pair.filter(value => value.replayed === false).length !== 1 ||
        pair.filter(value => value.replayed === true).length !== 1 ||
        pair[0].order_id !== pair[1].order_id) {
      throw new Error('concurrent same-key checkout must create once and replay once: ' + JSON.stringify(pair));
    }
    const response = pair.find(value => value.replayed === false);
    if (!response || response.status !== 'pending' || response.subtotal_toman !== 2500 ||
        response.total_toman !== 2500 || response.shipping_toman !== 0 || response.replayed !== false) {
      throw new Error('checkout response totals/status are incorrect: ' + JSON.stringify(response));
    }
    const orderId = response.order_id;
    createdOrderIds.push(orderId);

    q = await db.query('SELECT stock FROM public.products WHERE id=$1', [productManual]);
    if (q.rows[0].stock !== 3) throw new Error('checkout did not reserve exactly requested stock');
    q = await db.query('SELECT count(*)::int AS n FROM public.customer_cart_items WHERE user_id=$1', [userA]);
    if (q.rows[0].n !== 0) throw new Error('successful checkout did not clear customer cart');
    q = await db.query('SELECT product_name,quantity,unit_price_toman,line_total_toman,pricing_mode FROM public.order_items WHERE order_id=$1', [orderId]);
    if (q.rowCount !== 1 || q.rows[0].product_name !== 'Manual Checkout Ring' ||
        q.rows[0].quantity !== 2 || Number(q.rows[0].unit_price_toman) !== 1250 ||
        Number(q.rows[0].line_total_toman) !== 2500 || q.rows[0].pricing_mode !== 'manual') {
      throw new Error('immutable manual-price order item snapshot mismatch');
    }
    q = await db.query('SELECT status,quantity FROM public.inventory_reservations WHERE order_id=$1', [orderId]);
    if (q.rowCount !== 1 || q.rows[0].status !== 'reserved' || q.rows[0].quantity !== 2) {
      throw new Error('inventory reservation row missing or incorrect');
    }
    q = await db.query("SELECT status FROM public.order_status_events WHERE order_id=$1", [orderId]);
    if (q.rowCount !== 1 || q.rows[0].status !== 'pending') throw new Error('pending status event missing');

    // Same owner + same key + same request returns the durable original response and does not reserve twice.
    const replay = await checkout(db, tokenA, key);
    if (replay.rows[0].data.order_id !== orderId || replay.rows[0].data.replayed !== true) {
      throw new Error('same-key retry did not replay original checkout response');
    }
    q = await db.query('SELECT stock FROM public.products WHERE id=$1', [productManual]);
    if (q.rows[0].stock !== 3) throw new Error('idempotent replay decremented inventory twice');

    // Changed contact payload or another customer cannot reuse this idempotency key.
    let conflict = false;
    try { await checkout(db, tokenA, key, { ...contact, note: 'Different intent' }); }
    catch (error) { conflict = error.code === 'P0001'; if (!conflict) throw error; }
    if (!conflict) throw new Error('changed request payload did not conflict');
    conflict = false;
    try { await checkout(db, tokenB, key); }
    catch (error) { conflict = error.code === 'P0001'; if (!conflict) throw error; }
    if (!conflict) throw new Error('different customer reused another customer idempotency key');

    // A fresh checkout attempt requires a fresh, session-bound SMS proof.
    await grantCheckoutOtp(db, userA, tokenA);

    // Insufficient stock must leave cart, stock, order claim and all dependent rows untouched.
    await db.query('INSERT INTO public.customer_cart_items(user_id,product_id,quantity) VALUES($1,$2,2)', [userA, productShort]);
    rejected = false;
    try { await checkout(db, tokenA, shortKey); }
    catch (error) { rejected = error.code === 'P0003'; if (!rejected) throw error; }
    if (!rejected) throw new Error('insufficient stock checkout was not rejected');
    q = await db.query('SELECT stock FROM public.products WHERE id=$1', [productShort]);
    if (q.rows[0].stock !== 1) throw new Error('insufficient-stock failure modified stock');
    q = await db.query('SELECT count(*)::int AS n FROM public.orders WHERE idempotency_key=$1', [shortKey]);
    if (q.rows[0].n !== 0) throw new Error('insufficient-stock failure retained idempotency order');
    q = await db.query('SELECT count(*)::int AS n FROM public.customer_cart_items WHERE user_id=$1 AND product_id=$2', [userA, productShort]);
    if (q.rows[0].n !== 1) throw new Error('insufficient-stock failure unexpectedly cleared cart');

    console.log('PASS: PostgreSQL 13 customer checkout via mahgoldi_mahgold_api; manual and audited automatic pricing; immutable pricing snapshots; atomic order/item/reservation/status; cart clearing; same-key replay; payload and cross-customer conflict; insufficient-stock rollback; auto-price fail-closed');
  } finally {
    await Promise.all([
      db.query('RESET ROLE').catch(() => {}),
      db2.query('RESET ROLE').catch(() => {})
    ]);
    await db.query('DELETE FROM public.orders WHERE idempotency_key=ANY($1::uuid[])', [[key, shortKey, autoKey]]).catch(() => {});
    await db.query('DELETE FROM public.customer_cart_items WHERE user_id=ANY($1::uuid[])', [[userA, userB]]).catch(() => {});
    await db.query('DELETE FROM public.products WHERE id=ANY($1::uuid[])', [[productManual, productShort, productAuto]]).catch(() => {});
    await db.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=ANY($1::text[])', [[tokenA, tokenB]]).catch(() => {});
    await db.query('DELETE FROM public.app_users WHERE id=ANY($1::uuid[])', [[userA, userB]]).catch(() => {});
    await Promise.all([db.end(), db2.end()]);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
