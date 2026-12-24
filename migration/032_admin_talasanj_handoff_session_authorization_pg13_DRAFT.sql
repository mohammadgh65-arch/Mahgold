-- Stage 43JR: one-observation Talasanj handoff authorized by the authenticated admin session.
-- Draft only; apply exclusively to disposable PostgreSQL 13 in CI until separately approved.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.provider_handoff_authorizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  symbol text NOT NULL CHECK (symbol='gold_18k'),
  quote_id bigint NOT NULL REFERENCES public.market_quotes(id) ON DELETE RESTRICT,
  actor_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  step_up_id uuid NOT NULL UNIQUE REFERENCES mahgold_private.admin_step_up(id) ON DELETE RESTRICT,
  session_id uuid REFERENCES mahgold_private.auth_sessions(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  revoked_at timestamptz,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '5 minutes'),
  CHECK (consumed_at IS NULL OR revoked_at IS NULL)
);
ALTER TABLE mahgold_private.provider_handoff_authorizations ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES mahgold_private.auth_sessions(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX IF NOT EXISTS provider_handoff_one_pending_per_symbol_idx
  ON mahgold_private.provider_handoff_authorizations(symbol)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS provider_handoff_expiry_idx
  ON mahgold_private.provider_handoff_authorizations(expires_at)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS mahgold_private.provider_handoff_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  authorization_id uuid NOT NULL UNIQUE
    REFERENCES mahgold_private.provider_handoff_authorizations(id) ON DELETE RESTRICT,
  quote_history_id bigint NOT NULL UNIQUE
    REFERENCES mahgold_private.market_quote_history(id) ON DELETE RESTRICT,
  quote_id bigint NOT NULL REFERENCES public.market_quotes(id) ON DELETE RESTRICT,
  actor_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  previous_manual_price_toman numeric(18,2) NOT NULL CHECK (previous_manual_price_toman > 0),
  accepted_provider_price_toman numeric(18,2) NOT NULL CHECK (accepted_provider_price_toman > 0),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);
CREATE INDEX IF NOT EXISTS provider_handoff_audit_created_idx
  ON mahgold_private.provider_handoff_audit(created_at DESC);

CREATE OR REPLACE FUNCTION mahgold_private.admin_authorize_talasanj_gold18_handoff(
  p_session_digest text,
  p_step_up_digest text,
  p_reason text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_session_id uuid;
  v_step_up_id uuid;
  v_quote public.market_quotes%ROWTYPE;
  v_authorization_id uuid;
  v_now timestamptz := transaction_timestamp();
  v_reason text;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64} IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500
     OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid_provider_handoff_request' USING ERRCODE='22023';
  END IF;
  v_reason := btrim(p_reason);

  SELECT u.id, s.id INTO v_admin, v_session_id
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > v_now
    AND u.is_active=true AND u.role='admin'
  FOR SHARE OF s,u,a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at=v_now
  WHERE user_id=v_admin AND proof_digest=p_step_up_digest
    AND action_scope='market_quotes.write'
    AND consumed_at IS NULL AND revoked_at IS NULL
    AND expires_at > v_now
  RETURNING id INTO v_step_up_id;
  IF v_step_up_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('mahgold:quote:talasanj:gold_18k'));

  SELECT * INTO v_quote
  FROM public.market_quotes
  WHERE symbol='gold_18k'
  FOR UPDATE;
  IF NOT FOUND OR v_quote.source <> 'manual' OR v_quote.is_live <> false THEN
    RAISE EXCEPTION 'manual_quote_required_for_provider_handoff' USING ERRCODE='22023';
  END IF;

  UPDATE mahgold_private.provider_handoff_authorizations
  SET revoked_at=v_now
  WHERE symbol='gold_18k' AND consumed_at IS NULL
    AND revoked_at IS NULL AND expires_at <= v_now;

  INSERT INTO mahgold_private.provider_handoff_authorizations(
    symbol,quote_id,actor_user_id,step_up_id,session_id,reason,created_at,expires_at
  ) VALUES(
    'gold_18k',v_quote.id,v_admin,v_step_up_id,v_session_id,v_reason,v_now,v_now+interval '5 minutes'
  ) RETURNING id INTO v_authorization_id;

  RETURN jsonb_build_object(
    'authorization_id',v_authorization_id,
    'symbol','gold_18k',
    'quote_id',v_quote.id,
    'source','manual',
    'authorized_next_source','talasanj',
    'expires_at',v_now+interval '5 minutes',
    'one_observation_only',true
  );
END;
$$;

ALTER TABLE mahgold_private.provider_handoff_authorizations OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE mahgold_private.provider_handoff_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)
  OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.provider_handoff_authorizations,
  mahgold_private.provider_handoff_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)
  FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)
  TO mahgoldi_mahgold_api;

COMMIT;

     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64} IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500
     OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid_provider_handoff_request' USING ERRCODE='22023';
  END IF;
  v_reason := btrim(p_reason);

  SELECT u.id, s.id INTO v_admin, v_session_id
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > v_now
    AND u.is_active=true AND u.role='admin'
  FOR SHARE OF s,u,a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('mahgold:quote:talasanj:gold_18k'));

  SELECT * INTO v_quote
  FROM public.market_quotes
  WHERE symbol='gold_18k'
  FOR UPDATE;
  IF NOT FOUND OR v_quote.source <> 'manual' OR v_quote.is_live <> false THEN
    RAISE EXCEPTION 'manual_quote_required_for_provider_handoff' USING ERRCODE='22023';
  END IF;

  UPDATE mahgold_private.provider_handoff_authorizations
  SET revoked_at=v_now
  WHERE symbol='gold_18k' AND consumed_at IS NULL
    AND revoked_at IS NULL AND expires_at <= v_now;

  INSERT INTO mahgold_private.provider_handoff_authorizations(
    symbol,quote_id,actor_user_id,session_id,reason,created_at,expires_at
  ) VALUES(
    'gold_18k',v_quote.id,v_admin,v_session_id,v_reason,v_now,v_now+interval '5 minutes'
  ) RETURNING id INTO v_authorization_id;

  RETURN jsonb_build_object(
    'authorization_id',v_authorization_id,
    'symbol','gold_18k',
    'quote_id',v_quote.id,
    'source','manual',
    'authorized_next_source','talasanj',
    'expires_at',v_now+interval '5 minutes',
    'one_observation_only',true
  );
END;
$$;

ALTER TABLE mahgold_private.provider_handoff_authorizations OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE mahgold_private.provider_handoff_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)
  OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.provider_handoff_authorizations,
  mahgold_private.provider_handoff_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)
  FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)
  TO mahgoldi_mahgold_api;

COMMIT;

     OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500
     OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid_provider_handoff_request' USING ERRCODE='22023';
  END IF;
  v_reason := btrim(p_reason);

  SELECT u.id, s.id INTO v_admin, v_session_id
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > v_now
    AND u.is_active=true AND u.role='admin'
  FOR SHARE OF s,u,a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('mahgold:quote:talasanj:gold_18k'));

  SELECT * INTO v_quote
  FROM public.market_quotes
  WHERE symbol='gold_18k'
  FOR UPDATE;
  IF NOT FOUND OR v_quote.source <> 'manual' OR v_quote.is_live <> false THEN
    RAISE EXCEPTION 'manual_quote_required_for_provider_handoff' USING ERRCODE='22023';
  END IF;

  UPDATE mahgold_private.provider_handoff_authorizations
  SET revoked_at=v_now
  WHERE symbol='gold_18k' AND consumed_at IS NULL
    AND revoked_at IS NULL AND expires_at <= v_now;

  INSERT INTO mahgold_private.provider_handoff_authorizations(
    symbol,quote_id,actor_user_id,session_id,reason,created_at,expires_at
  ) VALUES(
    'gold_18k',v_quote.id,v_admin,v_session_id,v_reason,v_now,v_now+interval '5 minutes'
  ) RETURNING id INTO v_authorization_id;

  RETURN jsonb_build_object(
    'authorization_id',v_authorization_id,
    'symbol','gold_18k',
    'quote_id',v_quote.id,
    'source','manual',
    'authorized_next_source','talasanj',
    'expires_at',v_now+interval '5 minutes',
    'one_observation_only',true
  );
END;
$$;

ALTER TABLE mahgold_private.provider_handoff_authorizations OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE mahgold_private.provider_handoff_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)
  OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.provider_handoff_authorizations,
  mahgold_private.provider_handoff_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)
  FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)
  TO mahgoldi_mahgold_api;

COMMIT;
