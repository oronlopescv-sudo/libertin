import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase-server';
import { utilisateurActuel } from '@/lib/auth-serveur';
import { isPremium } from '@/lib/premium';
import { createServiceRoleClient, ServiceRoleKeyManquanteError } from '@/lib/supabase';

/**
 * GET /api/profiles/[id] — perfil público de um membro.
 *
 * Membro conectado (Premium ou não): campos públicos + indicador
 * "likedByMe" para o botão Like.
 *
 * Visitante sem sessão: vitrine pública (decisão do dono, 14-12) — vê
 * exactamente o que um membro FREE vê: os campos públicos e apenas a
 * foto de capa. A base de dados continua fechada a `anon` (015/017):
 * esta leitura corre NO SERVIDOR com a chave de serviço, e o PostgREST
 * nunca fica mais aberto do que está em produção.
 *
 * Paywall « albums privés » aplicado AQUI, lado servidor (a UI só nunca
 * foi além de cosmético): fora de Premium, as URLs das fotos que não
 * são capa nunca saem do servidor — só o total (totalPhotos) informa
 * da existência das fotos reservadas. O bloqueio entre membros segue
 * a valer: do bloco do outro, o perfil «não existe» (404 genérico).
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;

    const auth = await utilisateurActuel();
    const visitante = !auth.ok;

    let supabase: any;
    if (visitante) {
      try {
        supabase = createServiceRoleClient();
      } catch (e) {
        if (e instanceof ServiceRoleKeyManquanteError) {
          // Sem chave de serviço, a vitrina fecha-se com 404 genérico em
          // vez de rebentar a 500 por falta de uma variável de ambiente.
          return NextResponse.json({ error: 'Profil introuvable' }, { status: 404 });
        }
        throw e;
      }
    } else {
      supabase = await createServerSupabaseClient();
    }

    if (!visitante) {
      // Bloqueio persistente: se o dono deste perfil ME bloqueou, para mim o
      // perfil «não existe» (404 genérico — sem revelar o bloqueio).
      const { data: bloqueMe } = await supabase
        .from('blocked_users')
        .select('id')
        .eq('user_id', id)
        .eq('blocked_id', auth.user.id)
        .limit(1);
      if (bloqueMe && bloqueMe.length > 0) {
        return NextResponse.json({ error: 'Profil introuvable' }, { status: 404 });
      }
    }

    // Profil public (champs publics uniquement).
    const { data: profil, error: profilError } = await supabase
      .from('profiles')
      .select('id, username, date_of_birth, gender, sexual_orientation, location, bio, interests, is_verified, is_nsfw, created_at')
      .eq('id', id)
      .eq('is_active', true)
      .maybeSingle();

    if (profilError || !profil) {
      return NextResponse.json({ error: 'Profil introuvable' }, { status: 404 });
    }

    // Âge à partir de date_of_birth.
    let age: number | null = null;
    if (profil.date_of_birth) {
      const birth = new Date(profil.date_of_birth);
      const today = new Date();
      age = today.getFullYear() - birth.getFullYear();
      const m = today.getMonth() - birth.getMonth();
      if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) age--;
    }

    // Album photo (table photos). Paywall côté serveur : hors Premium,
    // seules les photos de couverture sont renvoyées — pour les FREE
    // comme pour les visiteurs (la vitrine ne voit pas plus qu'un FREE).
    const { data: fotos } = await supabase
      .from('photos')
      .select('id, url, is_cover, display_order')
      .eq('user_id', id)
      .order('display_order', { ascending: true });
    const todasFotos = fotos ?? [];
    const todosFotosCount = todasFotos.length;
    const premium = !visitante && isPremium(auth.user);
    const photos = premium
      ? todasFotos
      : todasFotos.filter((p: any) => p.is_cover);

    // Déjà liké ce profil ? (un visiteur n'a pas de like — il n'a pas de
    // session; le bouton le mène à la création de compte côté UI.)
    let monLike: any = null;
    if (!visitante) {
      const { data: like } = await supabase
        .from('likes')
        .select('id')
        .eq('user_id', auth.user.id)
        .eq('liked_user_id', id)
        .maybeSingle();
      monLike = like;
    }

    return NextResponse.json(
      {
        profile: {
          id: profil.id,
          username: profil.username,
          age,
          gender: profil.gender,
          sexualOrientation: profil.sexual_orientation,
          location: profil.location,
          bio: profil.bio ?? null,
          interests: profil.interests ?? null,
          isVerified: !!profil.is_verified,
          isNsfw: !!profil.is_nsfw,
          createdAt: profil.created_at,
        },
        photos: photos.map((p: any) => ({
          id: p.id,
          url: p.url,
          isCover: !!p.is_cover,
        })),
        totalPhotos: todosFotosCount,
        likedByMe: !!monLike,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('[profiles/:id GET]', error);
    return NextResponse.json({ error: 'Erreur interne' }, { status: 500 });
  }
}
