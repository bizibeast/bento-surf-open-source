-- Shared projects for the GUI and external agents. No hosted inference is needed for CRUD.
create table if not exists public.creative_projects (
 id uuid primary key, user_id uuid not null references public.profiles(id) on delete cascade,
 title text not null check(length(title) between 1 and 160), template_id text not null,
 document jsonb not null check(octet_length(document::text)<=131072), revision integer not null default 1 check(revision>0),
 outputs jsonb not null default '[]', output_revision integer,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists creative_projects_owner_updated on public.creative_projects(user_id,updated_at desc,id);
alter table public.creative_projects enable row level security;
create policy creative_projects_owner_read on public.creative_projects for select to authenticated using(user_id=auth.uid());
grant select on public.creative_projects to authenticated;
grant all on public.creative_projects to service_role;
create table if not exists public.creative_styles (
 id uuid primary key, user_id uuid not null references public.profiles(id) on delete cascade,
 style jsonb not null check(octet_length(style::text)<=16384), revision integer not null default 1,
 updated_at timestamptz not null default now()
);
create index if not exists creative_styles_owner on public.creative_styles(user_id);
alter table public.creative_styles enable row level security;
create policy creative_styles_owner_read on public.creative_styles for select to authenticated using(user_id=auth.uid());
grant select on public.creative_styles to authenticated;
grant all on public.creative_styles to service_role;
create or replace function public.save_creative_project(p_user_id uuid,p_id uuid,p_revision integer,p_title text,p_template_id text,p_document jsonb)
returns public.creative_projects language plpgsql security definer set search_path='' as $$
declare saved public.creative_projects;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_user_id::text||':creative-projects',0));
 if p_revision=0 then
  if (select count(*) from public.creative_projects where user_id=p_user_id)>=200 then raise exception 'Your studio holds up to 200 projects.'; end if;
  insert into public.creative_projects(id,user_id,title,template_id,document) values(p_id,p_user_id,p_title,p_template_id,p_document) returning * into saved;
 else
  update public.creative_projects set title=p_title,template_id=p_template_id,document=p_document,revision=revision+1,outputs='[]',output_revision=null,updated_at=now()
   where id=p_id and user_id=p_user_id and revision=p_revision returning * into saved;
  if saved.id is null then raise exception 'This project changed. Reload before saving your next revision.'; end if;
 end if;
 return saved;
end $$;
revoke all on function public.save_creative_project(uuid,uuid,integer,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.save_creative_project(uuid,uuid,integer,text,text,jsonb) to service_role;
create or replace function public.save_creative_style(p_user_id uuid,p_id uuid,p_revision integer,p_style jsonb)
returns public.creative_styles language plpgsql security definer set search_path='' as $$
declare saved public.creative_styles;
begin
 perform pg_advisory_xact_lock(hashtextextended(p_user_id::text||':creative-styles',0));
 if p_revision=0 then
  if (select count(*) from public.creative_styles where user_id=p_user_id)>=20 then raise exception 'Your studio holds up to 20 styles.'; end if;
  insert into public.creative_styles(id,user_id,style) values(p_id,p_user_id,p_style) returning * into saved;
 else
  update public.creative_styles set style=p_style,revision=revision+1,updated_at=now() where id=p_id and user_id=p_user_id and revision=p_revision returning * into saved;
  if saved.id is null then raise exception 'This style changed. Reload before saving.'; end if;
 end if;
 return saved;
end $$;
revoke all on function public.save_creative_style(uuid,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.save_creative_style(uuid,uuid,integer,jsonb) to service_role;
