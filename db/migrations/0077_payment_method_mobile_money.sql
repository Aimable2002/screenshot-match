alter table public.payment_intents
  drop constraint if exists payment_intents_payment_method_check;
alter table public.payment_intents
  add constraint payment_intents_payment_method_check
  check (payment_method in ('card', 'mobile_money', 'stablecoin'));
