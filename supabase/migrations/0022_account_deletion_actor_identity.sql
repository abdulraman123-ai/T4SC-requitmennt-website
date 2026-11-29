alter table public.admissions_decision_events
  add column if not exists actor_email text;
