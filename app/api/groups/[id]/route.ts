import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase-server';
import { utilisateurActuel } from '@/lib/auth-serveur';
import { isPremium } from '@/lib/premium';

/**
 * GET /api/groups/[id] — détails d'un groupe (nom, nombre de membres).
 *
 * Utilisé par la page de chat pour afficher le titre de la conversation.
 * Pour une conversation privée (category='private_dm'), affiche le nom de
 * l'autre membre plutôt que le nom générique du groupe.
 *
 * Regra do dono (26-12): quem não é Premium só pode dar like — os grupos
 * (soirées/clubs) passam a exigir Premium até para OLHAR. Uma conversa
 * privada continua aberta ao membro (senão ele não leria sequer a
 * mensagem que lhe enviaram).
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;

    const auth = await utilisateurActuel();
    if (!auth.ok) return auth.reponse;

    const supabase = await createServerSupabaseClient();

    const { data: groupe, error } = await supabase
      .from('groups')
      .select('id, name, category, member_count')
      .eq('id', id)
      .single();

    if (error || !groupe) {
      return NextResponse.json({ error: 'Groupe introuvable' }, { status: 404 });
    }

    if (groupe.category !== 'private_dm' && !isPremium(auth.user)) {
      return NextResponse.json(
        { premiumRequired: true, error: 'Les groupes sont réservés aux membres Premium' },
        { status: 403 }
      );
    }

    let nom = groupe.name;

    // Conversation privée : afficher le nom de l'autre personne, pas celui
    // stocké sur le groupe (qui peut être obsolète si elle change de pseudo).
    if (groupe.category === 'private_dm') {
      const { data: autreMembre } = await supabase
        .from('group_memberships')
        .select('user_id, profiles:user_id (username)')
        .eq('group_id', id)
        .neq('user_id', auth.user.id)
        .maybeSingle();

      const autreProfil: any = autreMembre?.profiles;
      if (autreProfil?.username) nom = autreProfil.username;
    }

    return NextResponse.json({
      id: groupe.id,
      name: nom,
      memberCount: groupe.member_count,
      isPrivateConversation: groupe.category === 'private_dm',
    });
  } catch (error) {
    console.error('[groups/:id GET]', error);
    return NextResponse.json({ error: 'Erreur interne' }, { status: 500 });
  }
}
