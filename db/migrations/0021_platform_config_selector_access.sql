-- The client filters the singleton configuration row by its id column.
-- Grant only that harmless selector in addition to the safe operational fields.
grant select (id) on public.platform_config to authenticated;
