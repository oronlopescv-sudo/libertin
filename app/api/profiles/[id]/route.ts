import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase-server';
import { utilisateurActuel } from '@/lib/auth-serveur';
import { isPremium } from '@/lib/premium';
import { createServiceRoleClient, ServiceRoleKeyManquanteError } from '@/lib/supabase';
import {
  lerFotosServico,
  mapearFotosVisao,
  servidorDeFotos,
  type FotoVisao,
} from '@/lib/foto-visao';

/**
 * GET /api/profiles/[id] — perfil público de um membro.
 *
 * Membro conectado (Premium ou não): campos públicos + indicador
 * "likedByMe" para o botão Like.
 *
 * Visitante sem sessão: vitrine pública (decisão do dono, 14-12) — vê
 * exactamente o que um membro FREE vê: os campos públicos e os fotos
 * DESFOCADAS (paywall real 018). A base de dados continua fechada a
 * `anon` (015/017): esta leitura corre NO SERVIDOR com a chave de
 * serviço, e o PostgREST nunca fica mais aberto do que está em produção.
 *
 * Paywall « albums privés » AQUI, lado servidor: Premium recebe as
 * originais por URL ASSINADA (1 h); FREE/visitante recebe só as cópias
 * desfocadas do balde photos-preview — a URL da original nem sai do
 * servidor. O bloqueio entre membros segue a valer: do bloco do outro,
 * o perfil «não existe» (404 genérico).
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

    // Paywall das fotos (018): leitura por SERVIÇO (a tabela ficou
    // fechada por política) e mapeamento pela classe do espectador.
    const premium = !visitante && isPremium(auth.user);
    const espectadorId = visitante ? null : auth.user.id;
    let todosFotosCount = 0;
    let photos: FotoVisao[] = [];
    if (servidorDeFotos()) {
      const todasFotos = await lerFotosServico({
        user_id: id,
        ordenadoPorAlbum: true,
      });
      todosFotosCount = todasFotos.length;
      photos = await mapearFotosVisao(todasFotos, {
        id: espectadorId ?? '',
        premium,
      });
    } else {
      console.warn('[profiles/:id GET] sem chave de serviço — fotos omitidas (paywall fechado)');
    }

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
        photos: photos.map((p: FotoVisao) => ({
          id: p.id,
          url: p.url,
          isCover: p.isCover,
          desfocada: p.desfocada,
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
