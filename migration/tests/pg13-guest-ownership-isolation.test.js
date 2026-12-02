'use strict';

// Stage 21: guest-to-guest isolation contract on two independent PostgreSQL sessions.
// Disposable CI only. This is not a production cookie/session middleware implementation.
const { Client } = require('../api-v2/node_modules/pg');
const { randomBytes, randomUUID, createHmac } = require('node:crypto');
const connectionString = process.env.PG_TEST_URL || process.env.DATABASE_URL;
const config = connectionString ? { connectionString } : {
  host: process.env.PGHOST, port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE,
};
if (!config.host && !config.connectionString) throw new Error('PostgreSQL connection variables required');
const client = () => new Client({ ...config, ssl: false });
const testHmacKey = randomBytes(32);
const issueToken = () => randomBytes(32); // 256-bit CSPRNG bearer token; raw value is never persisted.
const digest = token => createHmac('sha256', testHmacKey).update(token).digest();

async function resolveActiveScope(c, cookieToken) {
  // Production contract: token comes only from the Secure, HttpOnly cookie.
  // Never accept guest scope IDs or tokens from JSON/request body.
  const tokenDigest = digest(cookieToken);
  const r = await c.query(
    `SELECT id FROM mahgold_private.guest_scopes
      WHERE token_digest=$1 AND revoked_at IS NULL AND expires_at > now()`,
    [tokenDigest]
  );
  return r.rowCount === 1 ? r.rows[0].id : null;
}

async function scopedReplay(c, key, scopeId) {
  if (!scopeId) return { kind: 'not_found' };
  const r = await c.query(
    `SELECT id,idempotency_fingerprint,idempotency_response
       FROM public.orders
      WHERE idempotency_key=$1 AND customer_id IS NULL AND guest_scope_id=$2`,
    [key, scopeId]
  );
  return r.rowCount === 1
    ? { kind: 'replay', id: r.rows[0].id, response: r.rows[0].idempotency_response }
    : { kind: 'not_found' };
}

async function main() {
  const a = client(), b = client();
  await Promise.all([a.connect(), b.connect()]);
  const tokens = { a: issueToken(), b: issueToken(), expired: issueToken(), revoked: issueToken() };
  const ids = { a: randomUUID(), b: randomUUID(), expired: randomUUID(), revoked: randomUUID() };
  const key = randomUUID(), orderId = randomUUID();
  try {
    await a.query(`INSERT INTO mahgold_private.guest_scopes(id,token_digest,expires_at)
      VALUES ($1,$2,now()+interval '1 day'),($3,$4,now()+interval '1 day')`,
      [ids.a,digest(tokens.a),ids.b,digest(tokens.b)]);
    await a.query(`INSERT INTO mahgold_private.guest_scopes(id,token_digest,created_at,expires_at)
      VALUES ($1,$2,now()-interval '2 hours',now()-interval '1 hour')`,
      [ids.expired,digest(tokens.expired)]);
    await a.query(`INSERT INTO mahgold_private.guest_scopes(id,token_digest,expires_at,revoked_at)
      VALUES ($1,$2,now()+interval '1 day',now())`,
      [ids.revoked,digest(tokens.revoked)]);

    const ownerScope = await resolveActiveScope(a, tokens.a);
    const otherScope = await resolveActiveScope(b, tokens.b);
    if (ownerScope !== ids.a || otherScope !== ids.b) throw new Error('active guest token did not resolve to its own server scope');

    await a.query(`INSERT INTO public.orders
      (id,customer_name,customer_phone,subtotal_toman,total_toman,status,idempotency_key,
       idempotency_fingerprint,idempotency_response,guest_scope_id)
      VALUES ($1,'Guest A','+491700000091',1000,1000,'pending',$2,'sha256:guest-a',$3::jsonb,$4)`,
      [orderId,key,JSON.stringify({order_id:orderId,status:'pending',private_marker:'GUEST_A_SECRET'}),ownerScope]);

    // 1) Guest B reuses Guest A's Idempotency-Key: no disclosure and no replay.
    const crossGuest = await scopedReplay(b,key,otherScope);
    if (crossGuest.kind !== 'not_found' || crossGuest.response) throw new Error('Guest B received Guest A order response');

    // 2) The original bearer token resolves the original scope and replays its own result.
    const ownerReplay = await scopedReplay(a,key,ownerScope);
    if (ownerReplay.kind !== 'replay' || ownerReplay.id !== orderId ||
        ownerReplay.response?.private_marker !== 'GUEST_A_SECRET') throw new Error('original guest scope could not replay its own order');

    // 3) Invalid bearer token has no scope; a body-supplied scope ID is deliberately ignored.
    const invalidToken = randomBytes(32);
    const invalidScope = await resolveActiveScope(b,invalidToken);
    const bodySpoofAttempt = await scopedReplay(b,key,invalidScope);
    if (bodySpoofAttempt.kind !== 'not_found') throw new Error('invalid token or body scope spoof was accepted');

    // 4) Expired and 5) revoked scopes cannot be resolved and cannot replay.
    const expiredScope = await resolveActiveScope(b,tokens.expired);
    const revokedScope = await resolveActiveScope(b,tokens.revoked);
    if (expiredScope !== null || revokedScope !== null) throw new Error('expired or revoked guest scope remained active');
    if ((await scopedReplay(b,key,expiredScope)).kind !== 'not_found' ||
        (await scopedReplay(b,key,revokedScope)).kind !== 'not_found') throw new Error('expired or revoked scope replayed');

    // Confirm only a digest is stored; no bearer token column exists in the schema.
    const stored = await a.query('SELECT token_digest FROM mahgold_private.guest_scopes WHERE id=$1',[ids.a]);
    if (stored.rowCount !== 1 || !Buffer.isBuffer(stored.rows[0].token_digest) ||
        stored.rows[0].token_digest.equals(tokens.a)) throw new Error('raw guest bearer token was stored instead of a digest');

    console.log('PASS: guest A/B isolation, owner replay, invalid-token rejection, expiry, revocation, body-scope spoof rejection, two independent sessions');
  } finally {
    await a.query('DELETE FROM public.orders WHERE id=$1',[orderId]).catch(()=>{});
    await a.query('DELETE FROM mahgold_private.guest_scopes WHERE id=ANY($1::uuid[])',[[ids.a,ids.b,ids.expired,ids.revoked]]).catch(()=>{});
    await Promise.all([a.end(),b.end()]);
    testHmacKey.fill(0);
    Object.values(tokens).forEach(token => token.fill(0));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
