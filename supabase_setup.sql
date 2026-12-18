create table users (
  id bigserial primary key,
  telegram_id text unique not null,
  first_name text,
  message_count int default 0,
  is_subscribed boolean default false,
  created_at timestamp default now()
);

alter table users enable row level security;
create policy "service role full access" on users
  for all
  using (true)
  with check (true);
