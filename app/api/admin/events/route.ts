import { NextRequest, NextResponse } from 'next/server';
import { utilisateurAdmin } from '@/lib/auth-serveur';
import { createServiceRoleClient } from '@/lib/supabase';
import { listarFilaModere, decidirAnuncio } from '@/lib/events';

/**
 * GET /api/admin/events — fila de moderação dos anúncios (migração 017).
 *
 * Um anúncio nasce «pending» (fila), o admin publica («published») ou recusa
 * («rejected»); só «published» se lê no site. Gate admin côté serveur, à
 * imagem de /api/admin/verifications — a identidade vem da sessão.
 *
 * Tudo por cliente de SERVICE porque o admin não é o criador da linha (a RLS
 * dos events só deixa o criador tocar nela) e porque o status é protegido
 * pelo trigger eventos_protege_status: só muda por service_role.
 */
export async function GET() {
  const auth = await utilisateurAdmin();
  if (!auth.ok) return auth.reponse;

  try {
    const fila = await listarFilaModere(createServiceRoleClient(), 50);
    return NextResponse.json({ fila });
  } catch (err: any) {
    const semChave = err?.name === 'ServiceRoleKeyManquanteError';
    console.error('[admin/events GET]', err);
    return NextResponse.json(
      { error: semChave
        ? 'ServiceRole key indisponível no servidor — fila de moderação sem acesso à BD'
        : 'Erreur lors du chargement de la file de modération' },
      { status: semChave ? 503 : 500 }
    );
  }
}

/**
 * POST { eventId, decisao: 'publicar' | 'recusar' } — decisão da moderação.
 */
export async function POST(request: NextRequest) {
  const auth = await utilisateurAdmin();
  if (!auth.ok) return auth.reponse;

  const body = await request.json().catch(() => ({}));
  const eventId = typeof body?.eventId === 'string' ? body.eventId : '';
  const decisao = body?.decisao === 'recusar' ? 'recusar' : body?.decisao === 'publicar' ? 'publicar' : '';
  if (!eventId || !decisao) {
    return NextResponse.json(
      { error: "eventId e decisao ('publicar'|'recusar') são obrigatórios" },
      { status: 400 }
    );
  }

  try {
    const resultado = await decidirAnuncio(createServiceRoleClient(), eventId, decisao);
    if (!resultado.ok) {
      return NextResponse.json({ error: resultado.erro ?? 'Falha na moderação' }, { status: 500 });
    }
    return NextResponse.json({ ok: true, status: decisao === 'publicar' ? 'published' : 'rejected' });
  } catch (err: any) {
    const semChave = err?.name === 'ServiceRoleKeyManquanteError';
    console.error('[admin/events POST]', err);
    return NextResponse.json(
      { error: semChave ? 'ServiceRole key indisponível' : 'Falha na moderação' },
      { status: semChave ? 503 : 500 }
    );
  }
}
