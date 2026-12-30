-- The table of the outbox, with the SQL of docs/outbox.md.
create table outbox_messages (
  id bigint primary key generated always as identity,
  message_id text not null,
  kind text not null,
  name text not null,
  payload text,
  options text not null,
  attempts integer not null default 0,
  tried boolean not null default false,
  created_at timestamptz not null default now(),
  due_at timestamptz not null default now()
);
create index outbox_messages_kind_tried_due_at_id_index on outbox_messages (kind, tried, due_at, id);
