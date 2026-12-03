-- Stage 47: least-privilege administrator order queue projection.
-- PostgreSQL 13 compatible; staging/CI only. Read-only and session revalidated in DB.
BEGIN;
CREATE OR REPLACE FUNCTION mahgold_private.admin_list_orders(
 p_session_digest text,p_limit integer DEFAULT 25,p_status text DEFAULT NULL,
 p_before_created_at timestamptz DEFAULT NULL,p_before_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,mahgold_private AS $$
DECLARE v_admin uuid; v_items jsonb; v_has_more boolean;
BEGIN
 IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
 OR p_limit IS NULL OR p_limit<1 OR p_limit>100
 OR (p_status IS NOT NULL AND p_status NOT IN ('pending','awaiting_payment','paid','processing','shipped','completed','cancelled','payment_failed'))
 OR ((p_before_created_at IS NULL) <> (p_before_id IS NULL)) THEN
 RAISE EXCEPTION 'invalid_admin_order_list_request' USING ERRCODE='22023'; END IF;
 SELECT u.id INTO v_admin FROM mahgold_private.auth_sessions s
 JOIN public.app_users u ON u.id=s.user_id JOIN public.store_admins a ON a.user_id=u.id
 WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL AND s.expires_at>now()
 AND u.is_active=true AND u.role='admin';
 IF v_admin IS NULL THEN RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000'; END IF;
 WITH page AS (
  SELECT o.* FROM public.orders o WHERE o.archived_at IS NULL AND o.deleted_at IS NULL
  AND (p_status IS NULL OR o.status=p_status)
  AND (p_before_created_at IS NULL OR (o.created_at,o.id)<(p_before_created_at,p_before_id))
  ORDER BY o.created_at DESC,o.id DESC LIMIT p_limit+1
 ), numbered AS (
  SELECT page.*,row_number() OVER(ORDER BY created_at DESC,id DESC) rn FROM page
 )
 SELECT COALESCE(jsonb_agg(jsonb_build_object(
  'id',n.id,'order_number',n.order_number,'customer_name',n.customer_name,
  'customer_phone',n.customer_phone,'customer_email',n.customer_email,
  'shipping_address',n.shipping_address,'customer_note',n.customer_note,'status',n.status,
  'currency',n.currency,'subtotal_toman',n.subtotal_toman,'shipping_toman',n.shipping_toman,
  'total_toman',n.total_toman,'created_at',n.created_at,'updated_at',n.updated_at,
  'items',(SELECT COALESCE(jsonb_agg(jsonb_build_object(
   'product_name',oi.product_name,'category',oi.category,'weight_grams',oi.weight_grams,
   'karat',oi.karat,'quantity',oi.quantity,'unit_price_toman',oi.unit_price_toman,
   'line_total_toman',oi.line_total_toman) ORDER BY oi.created_at,oi.id),'[]'::jsonb)
   FROM public.order_items oi WHERE oi.order_id=n.id)
 ) ORDER BY n.created_at DESC,n.id DESC) FILTER(WHERE n.rn<=p_limit),'[]'::jsonb),
 COALESCE(bool_or(n.rn>p_limit),false) INTO v_items,v_has_more FROM numbered n;
 RETURN jsonb_build_object('items',v_items,'has_more',v_has_more);
END; $$;
ALTER FUNCTION mahgold_private.admin_list_orders(text,integer,text,timestamptz,uuid) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.admin_list_orders(text,integer,text,timestamptz,uuid) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_list_orders(text,integer,text,timestamptz,uuid) TO mahgoldi_mahgold_api;
COMMIT;
