import { NextRequest, NextResponse } from 'next/server';
import { utilisateurActuel } from '@/lib/auth-serveur';
import { createServerSupabaseClient } from '@/lib/supabase-server';
import { isPremium } from '@/lib/premium';
import {
  lerFotosServico,
  mapearFotosVisao,
  servidorDeFotos,
} from '@/lib/foto-visao';


export async function GET(req: NextRequest) {
  try {
    // Voir les profils est ouvert à tout membre connecté, Premium ou non —
    // seul l'envoi de messages est réservé au Premium (voir /api/messages).
    const auth = await utilisateurActuel();
    if (!auth.ok) return auth.reponse;

    const supabase = await createServerSupabaseClient();

    // Oculta do descobrimento os membros que EU bloqueei (lista do servidor,
    // persistente — antes o bloqueio era só localStorage e não filtrava nada).
    const { data: meusBlocos } = await supabase
      .from('blocked_users')
      .select('blocked_id')
      .eq('user_id', auth.user.id);
    const idsBloqueados = (meusBlocos ?? []).map((b: { blocked_id: string }) => b.blocked_id);

    // Parse filtros dos query params
    const searchParams = req.nextUrl.searchParams;
    const location = searchParams.get('location');
    const ageMin = searchParams.get('ageMin') ? parseInt(searchParams.get('ageMin')!) : 18;
    const ageMax = searchParams.get('ageMax') ? parseInt(searchParams.get('ageMax')!) : 99;
    const gender = searchParams.get('gender');
    const sexualOrientation = searchParams.get('sexualOrientation');
    const page = searchParams.get('page') ? parseInt(searchParams.get('page')!) : 1;
    const limit = 20;
    const offset = (page - 1) * limit;

    // Construir query com filtros — table `profiles` (snake_case).
    let query = supabase
      .from('profiles')
      .select(
        'id, username, date_of_birth, gender, sexual_orientation, location, is_verified, created_at',
        { count: 'exact' }
      )
      .neq('id', auth.user.id) // Non mostrar own profile
      .eq('is_active', true)
      .order('created_at', { ascending: false });

    // A lista «Bloqueados» do servidor esconde estes perfis no descobrimento.
    if (idsBloqueados.length > 0) {
      query = query.not('id', 'in', `(${idsBloqueados.join(',')})`);
    }

    // Appliquer les filtres
    if (location) {
      query = query.eq('location', location);
    }

    if (ageMin && ageMax) {
      // Calculer l'année de naissance à partir de l'âge
      const now = new Date();
      const birthYearMax = now.getFullYear() - ageMin;
      const birthYearMin = now.getFullYear() - ageMax;
      query = query
        .gte('date_of_birth', `${birthYearMin}-01-01`)
        .lte('date_of_birth', `${birthYearMax}-12-31`);
    }

    if (gender) {
      query = query.eq('gender', gender);
    }

    if (sexualOrientation) {
      query = query.eq('sexual_orientation', sexualOrientation);
    }

    // Paginaction
    query = query.range(offset, offset + limit - 1);

    const { data: profiles, error, count } = await query;

    if (error) {
      console.error('Discovery error:', error);
      return NextResponse.json({ error: 'Erreur lors de la récupération des profils' }, { status: 500 });
    }

    // Photos de couverture des profils renvoyés (une requête groupée plutôt
    // qu'un join pour ne pas exclure les profils sans photo).
    // Paywall 018: leitura por serviço; quem paga recebe a original por
    // URL assinada, quem não paga recebe a cópia desfocada («photos-preview»)
    // ou nada — a URL original nunca sai do servidor para um FREE.
    const userIds = (profiles || []).map((p: any) => p.id);
    const coverMap = new Map<string, string>();
    if (userIds.length > 0) {
      if (servidorDeFotos()) {
        const covers = await lerFotosServico({ user_ids: userIds, apenasCapa: true });
        const premium = isPremium(auth.user);
        const visuais = await mapearFotosVisao(covers, { id: auth.user.id, premium });
        visuais.forEach((v, i) => {
          const linha = covers[i];
          if (linha?.user_id && v.url) coverMap.set(linha.user_id, v.url);
        });
      }
    }

    // Calculer l'âge à partir de date_of_birth
    const profilesWithAge = (profiles || []).map((profile: any) => {
      const birthDate = new Date(profile.date_of_birth);
      const today = new Date();
      let age = today.getFullYear() - birthDate.getFullYear();
      const monthDiff = today.getMonth() - birthDate.getMonth();
      if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
        age--;
      }
      return {
        id: profile.id,
        username: profile.username,
        gender: profile.gender,
        sexualOrientation: profile.sexual_orientation,
        location: profile.location,
        age,
        isVerified: !!profile.is_verified,
        coverPhoto: coverMap.get(profile.id) ?? null,
      };
    });

    return NextResponse.json(
      {
        profiles: profilesWithAge,
        pagination: {
          page,
          limit,
          total: count || 0,
          pages: Math.ceil((count || 0) / limit),
        },
      },
      { status: 200 }
    );
  } catch (error) {
    console.error('Discovery error:', error);
    return NextResponse.json({ error: 'Erreur interne' }, { status: 500 });
  }
}