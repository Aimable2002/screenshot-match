-- The AI debt guard was removed: debt is a billing balance, not an execution gate.
-- Keep this migration safe for fresh installations and upgrades from the earlier revision.
drop trigger if exists ai_credit_reservations_debt_guard on public.ai_credit_reservations;
drop function if exists public.kaliza_block_new_ai_tasks_with_debt();
