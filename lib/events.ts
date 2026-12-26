/**
 * Events Service — criação e listagem de anúncios de eventos.
 *
 * (RLS) As duas funções pedem AGORA o cliente que o CHAMADOR usa: as rotas
 * /api/events passam o cliente autenticado por cookies da sessão, e o
 * creator_id vem sempre da sessão — nunca do browser. O antigo corpo deste
 * ficheiro usava um client anónimo global e escrevia directamente do browser
 * (creator_id falsificável); os helpers mortos (activateEvent, joinEvent,
 * renewEvent, etc.) foram removidos — activateEvent nunca tinha chamador e
 * a ativação vive no webhook (lib/stripe-webhook.ts → handleEventPaid).
 */

import type { Event, EventPlanType } from './types';

/** Mínimo do cliente Supabase que as rotas injectam (cliente da sessão). */
export type SupabaseCliente = {
  from: (t: string) => any;
};

/**
 * Event pricing — euros. Cobrança por price_data (€ × 100 → cêntimos), o
 * webhook trata da ativação com a duração aqui definida.
 */
export const EVENT_PLANS: Record<EventPlanType, { price: number; duration: number; name: string }> = {
  basic: { price: 100, duration: 30, name: 'Annonce Basique' },
  featured: { price: 150, duration: 30, name: 'Annonce Featured' },
  vip_gold: { price: 200, duration: 60, name: 'Annonce VIP Gold' },
};

/**
 * Criar um anúncio de evento. `creatorId` é o id da SESSÃO (a rota passa),
 * nunca um valor vindo do corpo do pedido.
 */
export async function createEvent(
  cliente: SupabaseCliente,
  creatorId: string,
  eventData: {
    type: string;
    title: string;
    description: string;
    location?: string;
    city?: string;
    date_time?: string;
    is_date_flexible: boolean;
    looking_for?: string;
    min_participants?: number;
    max_participants?: number;
    plan_type: EventPlanType;
    /** Coordenadas do criador (vindas do perfil) — para «près de moi». */
    lat?: number | null;
    lng?: number | null;
    /** Datas extra da temporada (ISO), já por ordem, sem repetições. */
    datasExtra?: string[];
  }
): Promise<{ success: boolean; eventId?: string; error?: string }> {
  try {
    if (!eventData.title || !eventData.description) {
      return { success: false, error: 'Le titre et la description sont obligatoires' };
    }

    if (eventData.title.length < 10 || eventData.title.length > 255) {
      return { success: false, error: 'Le titre doit contenir 10 à 255 caractères' };
    }

    if (eventData.description.length < 50) {
      return { success: false, error: 'La description doit contenir au minimum 50 caractères' };
    }

    // Temporada: no máximo 24 datas extra, todas futuras e distintas.
    const datasExtra = (eventData.datasExtra ?? [])
      .filter((d) => typeof d === 'string' && d && !Number.isNaN(Date.parse(d)))
      .map((d) => new Date(d).toISOString())
      .filter((d, i, lista) => lista.indexOf(d) === i)
      .sort()
      .slice(0, 24);

    const plan = EVENT_PLANS[eventData.plan_type];
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + plan.duration);

    // status 'pending' = vai para a fila de moderação do admin (017). Só é
    // publicado depois da moderação — a data de expiração conta do pagamento,
    // não da aprovação (o webhook recalcula).
    const registo: Record<string, unknown> = {
      creator_id: creatorId,
      type: eventData.type,
      title: eventData.title,
      description: eventData.description,
      location: eventData.location,
      city: eventData.city,
      date_time: eventData.date_time,
      is_date_flexible: eventData.is_date_flexible,
      looking_for: eventData.looking_for,
      min_participants: eventData.min_participants,
      max_participants: eventData.max_participants,
      plan_type: eventData.plan_type,
      amount_paid: plan.price,
      payment_status: 'pending',
      is_active: false,
      status: 'pending',
      expires_at: expiresAt.toISOString(),
    };
    if (typeof eventData.lat === 'number') registo.lat = eventData.lat;
    if (typeof eventData.lng === 'number') registo.lng = eventData.lng;

    let { data, error } = await cliente
      .from('events')
      .insert(registo)
      .select('id')
      .single();

    // Migração 017 ainda não aplicada: repete sem as colunas novas para o
    // anúncio não se perder (sem status/lat/lng — moderação só fica activa
    // com o esquema novo).
    if (error && /status|lat|lng|column/i.test(String((error as any).message ?? ''))) {
      delete registo.status;
      delete registo.lat;
      delete registo.lng;
      delete registo.event_dates;
      ({ data, error } = await cliente
        .from('events')
        .insert(registo)
        .select('id')
        .single());
    }

    if (error) throw error;

    // Temporada: datas extra ficam na tabela event_dates (RLS deixa o
    // criador do anúncio inserir). Num anúncio sem temporada não corre.
    if (datasExtra.length > 0) {
      const { error: erroDatas } = await cliente
        .from('event_dates')
        .insert(
          datasExtra.map((d) => ({ event_id: data.id, date_time: d }))
        );
      if (erroDatesNonNull(erroDatas)) throw erroDatas;
      // Se as datas falharem, o anúncio fica criado com a data principal —
      // a fila do admin mostra o que existe; não se perde o pagamento.
    }

    return { success: true, eventId: data.id };
  } catch (error) {
    console.error('Failed to create event:', error);
    return { success: false, error: "Échec de la création de l'annonce" };
  }
}

/** event_dates pode não existir ainda (migração 017 não aplicada): o erro
 *  “relation … does not exist” não impede a criação do anúncio. */
function erroDatesNonNull(erro: any): boolean {
  return Boolean(
    erro && typeof erro.message === 'string' && !/does not exist/i.test(erro.message)
  );
}

/**
 * Anúncios EM LINHA (publicados pela moderação, pagos e não expirados)
 * com os filtros (type, city, limit). Cada anúncio vem com as datas da
 * temporada (event_dates), ordenadas.
 *
 * A migração 017 pode ainda não estar aplicada (o Deploy é click do dono,
 * a BD corre por ordem dele): se a coluna status ou a tabela event_dates
 * não existirem, repete com o esquema antigo (sem status) em vez de
 * arrancar a agenda do site.
 */
export async function getEvents(
  cliente: SupabaseCliente,
  filters?: { type?: string; city?: string; limit?: number }
): Promise<Event[]> {
  try {
    let query = cliente
      .from('events')
      .select('*, event_dates(date_time)')
      .eq('is_active', true)
      .eq('status', 'published')
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false });

    const falhou = await tentar(query, filters);
    if (falhou.ok) return falhou.dados;

    // Só repete no erro de esquema da 017; qualquer outra falha fica morta
    // (como antes) — não escondemos erros reais atrás do fallback.
    const msg = String(falhou.erro ?? '');
    if (!/status|event_dates|column|relation|schema/i.test(msg)) {
      console.error('Failed to get events:', falhou.erro);
      return [];
    }

    // Esquema antigo: sem status e sem event_dates.
    let antiga = cliente
      .from('events')
      .select('*')
      .eq('is_active', true)
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false });

    const repetida = await tentar(antiga, filters);
    if (repetida.ok) return repetida.dados;

    console.error('Failed to get events (fallback):', repetida.erro);
    return [];
  } catch (error) {
    console.error('Failed to get events:', error);
    return [];
  }
}

/** Monta e corre a consulta com os filtros optionais (type, city, limit). */
async function tentar(
  queryBase: any,
  filters?: { type?: string; city?: string; limit?: number }
): Promise<{ ok: boolean; dados: any[]; erro?: any }> {
  try {
    let query = queryBase;
    if (filters?.type) query = query.eq('type', filters.type);
    if (filters?.city) query = query.ilike('city', `%${filters.city}%`);
    const { data, error } = await query.range(0, (filters?.limit || 50) - 1);
    if (error) return { ok: false, dados: [], erro: error };
    return { ok: true, dados: data || [], erro: undefined };
  } catch (erro) {
    return { ok: false, dados: [], erro };
  }
}

/**
 * ── Moderação prévia (migração 017) ────────────────────────────────────────
 * O admin vê a fila e publica/recusa. As funções levam o cliente por fora:
 * a rota admin passa o de SERVICE (RLS dos events só deixa o criador
 * escrever), a leitura da fila também usa service para não depender da
 * política pública.
 */

export type EstadoModere = 'pending' | 'published' | 'rejected';

/** Anúncios à espera de decisão, mais novo primeiro. Os usernames vêm numa
 *  segunda consulta (sem depender do nome da FK que o PostgREST exige no
 *  embed). */
export async function listarFilaModere(
  cliente: SupabaseCliente,
  limite = 50
): Promise<any[]> {
  try {
    const { data, error } = await cliente
      .from('events')
      .select(
        'id, title, description, type, city, location, date_time, plan_type, amount_paid, payment_status, created_at, creator_id, event_dates(date_time)'
      )
      .eq('status', 'pending')
      .order('created_at', { ascending: true })
      .limit(limite);
    if (error) throw error;
    const fila = data || [];

    // usernames dos criadores (1 consulta, mapa por id).
    const criadores = [...new Set(fila.map((e: any) => e.creator_id).filter(Boolean))];
    if (criadores.length > 0) {
      const { data: perfis } = await cliente
        .from('users')
        .select('id,username')
        .in('id', criadores);
      const nomes = new Map((perfis ?? []).map((p: any) => [p.id, p.username]));
      fila.forEach((e: any) => {
        e.users = { username: nomes.get(e.creator_id) ?? '—' };
      });
    }
    return fila;
  } catch (error) {
    console.error('Failed to list moderation queue:', error);
    return [];
  }
}

/** Publica ou recusa um anúncio. Devolve o novo estado ou erro. */
export async function decidirAnuncio(
  cliente: SupabaseCliente,
  eventId: string,
  decisao: 'publicar' | 'recusar'
): Promise<{ ok: boolean; erro?: string }> {
  try {
    if (!eventId) return { ok: false, erro: 'id em falta' };
    // Recusa levanta o anúncio da fila definitivamente (o pagamento já feito
    // fica registado para a contabilidade; a publicação não acontece).
    const estado: EstadoModere = decisao === 'publicar' ? 'published' : 'rejected';
    const { error } = await cliente
      .from('events')
      .update({ status: estado, updated_at: new Date().toISOString() })
      .eq('id', eventId)
      .eq('status', 'pending');
    if (error) throw error;
    return { ok: true };
  } catch (error: any) {
    console.error('Failed to moderate event:', error);
    return { ok: false, erro: error?.message || 'falha na moderação' };
  }
}
