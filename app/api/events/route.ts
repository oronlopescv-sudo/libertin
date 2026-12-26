import { NextRequest, NextResponse } from 'next/server';
import { utilisateurPremium } from '@/lib/auth-serveur';
import { createServerSupabaseClient } from '@/lib/supabase-server';
import { createEvent, getEvents } from '@/lib/events';
import type { Event, EventPlanType } from '@/lib/types';

/**
 * GET /api/events — listar anúncios EM LINHA (com filtros ?type=&city=&pres=).
 *
 * Réservé aux membres Premium (la page /evenements est déjà verrouillée
 * ainsi côté UI) — l'API applique le même gate pour ne pas laisser un
 * membre FREE lire la liste directement.
 *
 * ?pres=1 ordena por distância ao membro: usa as coordenadas gravadas no
 * perfil do criador (cópia feita na criação do anúncio, coluna lat/lng da
 * migração 017). Sem coordenadas de nenhum dos lados o anúncio fica para o
 * fim, sem distância.
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await utilisateurPremium('consulter les événements');
    if (!auth.ok) return auth.reponse;

    const { searchParams } = new URL(request.url);
    // exactOptionalPropertyTypes: nunca passar chaves undefined.
    const filtro: { type?: string; city?: string; limit?: number } = {};
    const type = searchParams.get('type') ?? '';
    const city = searchParams.get('city') ?? '';
    const limite = Number(searchParams.get('limit')) || 0;
    if (type) filtro.type = type;
    if (city) filtro.city = city;
    if (limite > 0) filtro.limit = limite;

    const supabase = await createServerSupabaseClient();
    const events = await getEvents(supabase, filtro);

    // Temporadas: as datas vêm anexadas; ordenam-se aqui (o PostgREST não
    // ordena tabelas aninhadas de fiável) — a primeira fica à frente.
    events.forEach((e) => e.event_dates?.sort((a, b) => a.date_time.localeCompare(b.date_time)));

    // «Près de moi»: distância ao membro (haversine em JS, sem PostGIS).
    if (searchParams.get('pres') === '1') {
      const { data: perfil } = await supabase
        .from('users')
        .select('lat,lng')
        .eq('id', auth.user.id)
        .maybeSingle();

      if (perfil && typeof perfil.lat === 'number' && typeof perfil.lng === 'number') {
        const dist = (e: Event): number | null =>
          e.lat == null || e.lng == null
            ? null
            : haversineKm(perfil.lat, perfil.lng, e.lat, e.lng);
        (events as (Event & { distance_km?: number | null })[]).forEach((e) => {
          e.distance_km = dist(e);
        });
        events.sort((a, b) => {
          const da = (a as Event & { distance_km?: number | null }).distance_km;
          const db = (b as Event & { distance_km?: number | null }).distance_km;
          if (da == null && db == null) return 0;
          if (da == null) return 1;
          if (db == null) return -1;
          return da - db;
        });
      }
    }

    return NextResponse.json({ events });
  } catch (err) {
    console.error('[events GET]', err);
    return NextResponse.json(
      { error: 'Erreur lors du chargement des événements' },
      { status: 500 }
    );
  }
}

/** Distância grande-círculo (km) entre dois pontos lat/lng. */
function haversineKm(
  la1: number, ln1: number, la2: number, ln2: number
): number {
  const R = 6371;
  const dLat = ((la2 - la1) * Math.PI) / 180;
  const dLng = ((ln2 - ln1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((la1 * Math.PI) / 180) *
      Math.cos((la2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(Math.min(1, a))) * 10) / 10;
}

/**
 * POST /api/events — criar anúncio (vai para a fila de moderação, 017).
 *
 * O creator_id vem da SESSÃO, nunca do corpo: antes ia do browser e podia
 * ser falsificado (anúncio em nome de outro membro).
 */
export async function POST(request: NextRequest) {
  try {
    // Gate Premium côté serveur — cohérent avec la page /evenements
    // (« Seuls les membres Premium peuvent créer et participer ») et avec
    // /api/events/join, qui l'applique déjà.
    const auth = await utilisateurPremium('créer un événement');
    if (!auth.ok) return auth.reponse;

    const body = await request.json().catch(() => ({}));
    const planoType = body?.plan_type as EventPlanType | undefined;
    if (!planoType) {
      return NextResponse.json({ error: 'Plano do anúncio em falta' }, { status: 400 });
    }

    const supabase = await createServerSupabaseClient();

    // Coordenadas do criador (perfil) — copiadas para o anúncio na criação,
    // para o «près de moi» funcionar sem geocodificação a cada leitura.
    let lat: number | undefined;
    let lng: number | undefined;
    try {
      const { data: perfil } = await supabase
        .from('users')
        .select('lat,lng')
        .eq('id', auth.user.id)
        .maybeSingle();
      if (perfil) {
        if (typeof perfil.lat === 'number') lat = perfil.lat;
        if (typeof perfil.lng === 'number') lng = perfil.lng;
      }
    } catch {
      // Sem coordenadas não é erro: o anúncio fica sem «près de moi».
    }

    // createEvent valida título/descrição e devolve { success, eventId?, error? }.
    // Cliente AUTENTICADO da sessão — o RLS vai exigir creator_id = auth.uid().
    const result = await createEvent(supabase, auth.user.id, {
      type: typeof body.type === 'string' ? body.type : 'festa',
      title: typeof body.title === 'string' ? body.title : '',
      description: typeof body.description === 'string' ? body.description : '',
      location: typeof body.location === 'string' ? body.location : undefined,
      city: typeof body.city === 'string' ? body.city : undefined,
      date_time: typeof body.date_time === 'string' ? body.date_time : undefined,
      is_date_flexible: Boolean(body.is_date_flexible),
      looking_for: typeof body.looking_for === 'string' ? body.looking_for : undefined,
      min_participants: Number.isInteger(body.min_participants) ? body.min_participants : undefined,
      max_participants: Number.isInteger(body.max_participants) ? body.max_participants : undefined,
      plan_type: planoType,
      lat: lat ?? null,
      lng: lng ?? null,
      datasExtra: Array.isArray(body.dates)
        ? body.dates.map((d: unknown) => (typeof d === 'string' ? d : ''))
        : [],
    });

    return NextResponse.json(result, { status: result.success ? 201 : 400 });
  } catch (err) {
    console.error('[events POST]', err);
    return NextResponse.json(
      { error: 'Erreur lors de la création de l\'annonce' },
      { status: 500 }
    );
  }
}
