-- 0153 : inscription et désinscription publiques aux mails maison (pop-up du site, lien dans chaque
-- mail), sans ouvrir les tables à anon : deux fonctions SECURITY DEFINER qui ne renvoient rien de
-- sensible. Anti-abus : adresse validée, 20 inscriptions max par IP et par heure.
-- À l'inscription : mail de bienvenue tout de suite, relances à J+2 et J+5 (annulées si commande
-- ou désinscription). Additive : nouvelles fonctions.

create or replace function public.mail_inscrire(
  p_email text, p_prenom text default null, p_langue text default 'fr', p_pays text default null,
  p_source text default 'popup-site', p_consentement text default null, p_ip text default null
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(trim(p_email));
  v_id uuid;
begin
  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' or length(v_email) > 254 then
    return false;
  end if;
  if p_ip is not null and (select count(*) from mail_abonnes where ip = p_ip and cree_le > now() - interval '1 hour') >= 20 then
    return false;
  end if;

  insert into mail_abonnes (email, prenom, langue, pays, source, consentement_texte, ip)
  values (v_email, nullif(left(trim(p_prenom), 60), ''), coalesce(nullif(left(p_langue, 5), ''), 'fr'),
          nullif(left(p_pays, 2), ''), left(p_source, 40), left(p_consentement, 500), left(p_ip, 64))
  on conflict (email) do update
    set desinscrit_le = null,                 -- se réinscrire = nouveau consentement
        consentement_le = now(),
        consentement_texte = coalesce(excluded.consentement_texte, mail_abonnes.consentement_texte),
        prenom = coalesce(excluded.prenom, mail_abonnes.prenom)
  returning id into v_id;

  insert into mail_envois (abonne_id, email, modele, planifie_pour, cle_unique) values
    (v_id, v_email, 'bienvenue', now(), 'bienvenue:' || v_id),
    (v_id, v_email, 'relance_j2', now() + interval '2 days', 'relance_j2:' || v_id),
    (v_id, v_email, 'relance_j5', now() + interval '5 days', 'relance_j5:' || v_id)
  on conflict (cle_unique) do nothing;
  return true;
end;
$$;

create or replace function public.mail_desinscrire(p_jeton uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  update mail_abonnes set desinscrit_le = coalesce(desinscrit_le, now()) where jeton = p_jeton returning id into v_id;
  if v_id is null then return false; end if;
  update mail_envois set statut = 'annule' where abonne_id = v_id and statut = 'planifie';
  return true;
end;
$$;

revoke execute on function public.mail_inscrire(text, text, text, text, text, text, text) from public;
revoke execute on function public.mail_desinscrire(uuid) from public;
grant execute on function public.mail_inscrire(text, text, text, text, text, text, text) to anon, authenticated;
grant execute on function public.mail_desinscrire(uuid) to anon, authenticated;
