create index if not exists reviewer_memberships_created_by_idx on public.reviewer_memberships (created_by);
create index if not exists reviewer_status_history_reviewer_id_idx on public.reviewer_status_history (reviewer_id);
