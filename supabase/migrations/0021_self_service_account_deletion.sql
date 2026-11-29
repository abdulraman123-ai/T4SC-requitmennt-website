-- Preserve application and reviewer audit records when an account owner deletes their login.
-- The Auth account is removed; historical records remain and the reviewer identity is labelled by email.

alter table public.reviewer_notes
  add column if not exists reviewer_email text;

alter table public.reviewer_notes
  alter column reviewer_id drop not null;

alter table public.reviewer_notes
  drop constraint if exists reviewer_notes_reviewer_id_fkey;

alter table public.reviewer_notes
  add constraint reviewer_notes_reviewer_id_fkey
  foreign key (reviewer_id) references auth.users(id) on delete set null;

alter table public.reviewer_status_history
  add column if not exists reviewer_email text;

alter table public.reviewer_status_history
  alter column reviewer_id drop not null;

alter table public.reviewer_status_history
  drop constraint if exists reviewer_status_history_reviewer_id_fkey;

alter table public.reviewer_status_history
  add constraint reviewer_status_history_reviewer_id_fkey
  foreign key (reviewer_id) references auth.users(id) on delete set null;
