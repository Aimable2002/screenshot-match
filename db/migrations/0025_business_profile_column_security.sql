-- Business owners may edit profile fields, but only server-side operations may
-- change marketing state, ownership, and other operational controls.
revoke insert, update on public.businesses from authenticated;
grant insert (
  owner_id,
  name,
  business_type,
  description,
  location,
  website,
  products,
  pricing,
  target_customers,
  goals,
  challenges,
  brand_preferences,
  initial_budget_minor,
  initial_budget_currency
) on public.businesses to authenticated;
grant update (
  name,
  business_type,
  description,
  location,
  website,
  products,
  pricing,
  target_customers,
  goals,
  challenges,
  brand_preferences
) on public.businesses to authenticated;
