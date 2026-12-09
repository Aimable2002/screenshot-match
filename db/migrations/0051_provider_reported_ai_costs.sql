-- OpenRouter Auto Router selects the model per request and reports actual usage cost.
-- Fixed per-million token rates are not valid billing inputs for this routing model.
alter table public.platform_config
  drop column if exists ai_input_cost_per_million_usd,
  drop column if exists ai_output_cost_per_million_usd,
  drop column if exists ai_embedding_cost_per_million_usd;
