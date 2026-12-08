-- Keep aggregate cohorts current when business classification or campaign objective changes.
drop trigger if exists refresh_intelligence_after_campaign_classification on public.campaigns;
create trigger refresh_intelligence_after_campaign_classification
  after update of business_id, objective on public.campaigns
  for each statement execute function public.refresh_intelligence_patterns_after_source_change();

drop trigger if exists refresh_intelligence_after_business_classification on public.businesses;
create trigger refresh_intelligence_after_business_classification
  after update of business_type on public.businesses
  for each statement execute function public.refresh_intelligence_patterns_after_source_change();
