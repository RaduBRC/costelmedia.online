-- 024_lock_privileged_tables.sql
-- RLS limits which ROWS a user reaches, not which columns. With the default
-- Supabase grants, a tenant admin could call the REST API with the public anon
-- key and set plan = 'vip' on their own tenant, or add arbitrary user ids to
-- tenant_members. The dashboard never writes these tables directly (every write
-- goes through the backend with the service role), so remove the write grants.
revoke insert, update, delete, truncate on public.tenants from anon, authenticated;
revoke insert, update, delete, truncate on public.tenant_members from anon, authenticated;
revoke insert, update, delete, truncate on public.platform_admins from anon, authenticated;
