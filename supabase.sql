-- =====================================================================
--  Ceutec Community · base de datos en Supabase
--  Cómo usarlo: Supabase → SQL Editor → New query → pegar TODO este
--  archivo → Run. Se puede volver a ejecutar sin problema.
--
--  Los seguidores se guardan aquí, pero en la app se siguen manejando
--  con la clase Grafo (union / borrarArco / esAdyacente): al abrir la
--  app, el grafo se arma con union() a partir de la tabla seguimientos.
--  El correo y la contraseña los guarda Supabase Auth (auth.users), no
--  estas tablas: el correo de cada estudiante nunca se muestra a otros.
-- =====================================================================

-- ---------- Tablas ----------

create table if not exists public.perfiles (
  id       uuid primary key references auth.users (id) on delete cascade,
  usuario  text not null unique check (usuario ~ '^[A-Za-z0-9._]{1,20}$'),
  nombre   text not null default '',
  carrera  text not null default '',
  bio      text not null default '',
  privada  boolean not null default false,
  foto     text not null default '',
  color    text not null default '#212529',
  creado   timestamptz not null default now()
);
create unique index if not exists perfiles_usuario_minusculas on public.perfiles (lower(usuario));

create table if not exists public.seguimientos (
  seguidor text not null references public.perfiles (usuario) on delete cascade,
  seguido  text not null references public.perfiles (usuario) on delete cascade,
  fecha    bigint not null default 0,
  primary key (seguidor, seguido),
  check (seguidor <> seguido)
);

create table if not exists public.solicitudes (
  de    text not null references public.perfiles (usuario) on delete cascade,
  para  text not null references public.perfiles (usuario) on delete cascade,
  primary key (de, para)
);

create table if not exists public.contenidos (
  id          text primary key,
  autor       text not null references public.perfiles (usuario) on delete cascade,
  tipo        text not null check (tipo in ('publicacion', 'historia', 'reel')),
  media       text not null default 'imagen',
  url         text not null default '',
  youtube     text not null default '',
  descargable boolean not null default true,
  texto       text not null default '',
  fecha       bigint not null
);

create table if not exists public.likes (
  contenido text not null references public.contenidos (id) on delete cascade,
  usuario   text not null references public.perfiles (usuario) on delete cascade,
  primary key (contenido, usuario)
);

create table if not exists public.comentarios (
  id        text primary key,
  contenido text not null references public.contenidos (id) on delete cascade,
  autor     text not null references public.perfiles (usuario) on delete cascade,
  texto     text not null,
  fecha     bigint not null
);

create table if not exists public.guardados (
  usuario   text not null references public.perfiles (usuario) on delete cascade,
  contenido text not null references public.contenidos (id) on delete cascade,
  primary key (usuario, contenido)
);

create table if not exists public.notificaciones (
  id        text primary key,
  para      text not null references public.perfiles (usuario) on delete cascade,
  de        text not null references public.perfiles (usuario) on delete cascade,
  tipo      text not null,
  contenido text not null default '',
  texto     text not null default '',
  fecha     bigint not null,
  leida     boolean not null default false
);

create table if not exists public.mensajes (
  id     text primary key,
  de     text not null references public.perfiles (usuario) on delete cascade,
  para   text not null references public.perfiles (usuario) on delete cascade,
  texto  text not null check (length(texto) between 1 and 1000),
  fecha  bigint not null,
  leido  boolean not null default false
);

-- ---------- Funciones de apoyo para las reglas ----------

-- Usuario (nombre) de quien tiene la sesión abierta
create or replace function public.mi_usuario() returns text
language sql stable security definer set search_path = public as $$
  select usuario from perfiles where id = auth.uid()
$$;

create or replace function public.es_privada(u text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select privada from perfiles where usuario = u), false)
$$;

-- Puedo ver lo que publica u: es mío, su cuenta es pública o lo sigo
create or replace function public.puede_ver(u text) returns boolean
language sql stable security definer set search_path = public as $$
  select u = mi_usuario()
      or not es_privada(u)
      or exists (select 1 from seguimientos where seguidor = mi_usuario() and seguido = u)
$$;

-- Para registrarse: saber si un nombre de usuario está libre (sin revelar nada más)
create or replace function public.usuario_libre(u text) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from perfiles where lower(usuario) = lower(u))
$$;
grant execute on function public.usuario_libre(text) to anon, authenticated;

-- Eliminar mi cuenta: borra el usuario de Auth y, en cascada, todo lo suyo
create or replace function public.borrar_mi_cuenta() returns void
language sql security definer set search_path = public, auth as $$
  delete from auth.users where id = auth.uid()
$$;
revoke execute on function public.borrar_mi_cuenta() from anon;
grant execute on function public.borrar_mi_cuenta() to authenticated;

-- Al crear la cuenta (registro con correo) se crea su perfil con los datos del formulario
create or replace function public.crear_perfil() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into perfiles (id, usuario, nombre, carrera, bio, color)
  values (
    new.id,
    new.raw_user_meta_data ->> 'usuario',
    coalesce(new.raw_user_meta_data ->> 'nombre', ''),
    coalesce(new.raw_user_meta_data ->> 'carrera', ''),
    coalesce(new.raw_user_meta_data ->> 'bio', ''),
    coalesce(new.raw_user_meta_data ->> 'color', '#212529')
  );
  return new;
end;
$$;
drop trigger if exists al_crear_usuario on auth.users;
create trigger al_crear_usuario after insert on auth.users
  for each row execute function public.crear_perfil();

-- ---------- Reglas de seguridad (Row Level Security) ----------

alter table public.perfiles       enable row level security;
alter table public.seguimientos   enable row level security;
alter table public.solicitudes    enable row level security;
alter table public.contenidos     enable row level security;
alter table public.likes          enable row level security;
alter table public.comentarios    enable row level security;
alter table public.guardados      enable row level security;
alter table public.notificaciones enable row level security;
alter table public.mensajes       enable row level security;

do $$
declare p record;
begin
  -- Borra las reglas anteriores para poder ejecutar el archivo otra vez
  for p in select policyname, tablename from pg_policies where schemaname = 'public'
           and tablename in ('perfiles','seguimientos','solicitudes','contenidos','likes','comentarios','guardados','notificaciones','mensajes')
  loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

-- Perfiles: los ve cualquier estudiante con sesión; cada quien edita el suyo
create policy perfiles_ver     on public.perfiles for select to authenticated using (true);
create policy perfiles_crear   on public.perfiles for insert to authenticated with check (id = auth.uid());
create policy perfiles_editar  on public.perfiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- Seguimientos (las aristas del grafo)
create policy seg_ver on public.seguimientos for select to authenticated using (true);
create policy seg_crear on public.seguimientos for insert to authenticated with check (
  -- seguir a una cuenta pública
  (seguidor = mi_usuario() and not es_privada(seguido))
  -- aceptar una solicitud a mi cuenta
  or (seguido = mi_usuario() and exists (select 1 from solicitudes s where s.de = seguidor and s.para = mi_usuario()))
);
-- dejar de seguir, o quitar a alguien que me sigue
create policy seg_borrar on public.seguimientos for delete to authenticated
  using (seguidor = mi_usuario() or seguido = mi_usuario());

-- Solicitudes a cuentas privadas
create policy sol_ver    on public.solicitudes for select to authenticated using (de = mi_usuario() or para = mi_usuario());
create policy sol_crear  on public.solicitudes for insert to authenticated with check (de = mi_usuario());
create policy sol_borrar on public.solicitudes for delete to authenticated using (de = mi_usuario() or para = mi_usuario());

-- Publicaciones, historias y reels: si la cuenta es privada, solo las ven sus seguidores
create policy cont_ver    on public.contenidos for select to authenticated using (puede_ver(autor));
create policy cont_crear  on public.contenidos for insert to authenticated with check (autor = mi_usuario());
create policy cont_editar on public.contenidos for update to authenticated using (autor = mi_usuario());
create policy cont_borrar on public.contenidos for delete to authenticated using (autor = mi_usuario());

-- Me gusta
create policy likes_ver    on public.likes for select to authenticated using (true);
create policy likes_crear  on public.likes for insert to authenticated with check (usuario = mi_usuario());
create policy likes_borrar on public.likes for delete to authenticated using (usuario = mi_usuario());

-- Comentarios: los borra su autor o el dueño de la publicación
create policy com_ver    on public.comentarios for select to authenticated using (true);
create policy com_crear  on public.comentarios for insert to authenticated with check (autor = mi_usuario());
create policy com_borrar on public.comentarios for delete to authenticated using (
  autor = mi_usuario() or exists (select 1 from contenidos c where c.id = contenido and c.autor = mi_usuario())
);

-- Guardados: privados de cada quien
create policy guard_todo on public.guardados for all to authenticated
  using (usuario = mi_usuario()) with check (usuario = mi_usuario());

-- Notificaciones: las veo si son para mí (o las mandé yo)
create policy noti_ver    on public.notificaciones for select to authenticated using (para = mi_usuario() or de = mi_usuario());
create policy noti_crear  on public.notificaciones for insert to authenticated with check (de = mi_usuario());
create policy noti_leer   on public.notificaciones for update to authenticated using (para = mi_usuario());
create policy noti_borrar on public.notificaciones for delete to authenticated using (de = mi_usuario() or para = mi_usuario());

-- Chat: cada quien ve solo sus conversaciones
create policy msj_ver   on public.mensajes for select to authenticated using (de = mi_usuario() or para = mi_usuario());
create policy msj_crear on public.mensajes for insert to authenticated with check (de = mi_usuario());
create policy msj_leer  on public.mensajes for update to authenticated using (para = mi_usuario());

-- ---------- Fotos y videos (Storage) ----------
-- Cada estudiante sube a su propia carpeta: media/<usuario>/archivo

insert into storage.buckets (id, name, public, file_size_limit)
values ('media', 'media', true, 52428800)
on conflict (id) do update set public = true, file_size_limit = 52428800;

drop policy if exists media_subir  on storage.objects;
drop policy if exists media_borrar on storage.objects;
create policy media_subir on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = public.mi_usuario());
create policy media_borrar on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = public.mi_usuario());

-- ---------- Tiempo real (chat y avisos al instante) ----------

do $$
declare t text;
begin
  foreach t in array array['perfiles','seguimientos','solicitudes','contenidos','likes','comentarios','notificaciones','mensajes']
  loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Entrar con el nombre de usuario: devuelve el correo de esa cuenta (Supabase entra con correo)
create or replace function public.correo_de_usuario(u text) returns text
language sql stable security definer set search_path = public, auth as $$
  select au.email from auth.users au join perfiles p on p.id = au.id where lower(p.usuario) = lower(u)
$$;
grant execute on function public.correo_de_usuario(text) to anon, authenticated;
