-- The server-side Agent validates and links workspace items through the Supabase admin client.
-- RLS still governs authenticated users; service_role receives only the CRUD privileges
-- required by trusted server functions and continues to bypass RLS by design.
grant select, insert, update, delete on public.workspace_items to service_role;
