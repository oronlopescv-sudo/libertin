import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase-server';
import { utilisateurActuel, utilisateurPremium } from '@/lib/auth-serveur';
import { isPremium } from '@/lib/premium';
import {
  lerFotosServico,
  mapearFotosVisao,
  servidorDeFotos,
} from '@/lib/foto-visao';

/**
 * GET /api/conversations — boîte de réception du membre connecté.
 *
 * Liste ses conversations privées (groupes category='private_dm') avec, pour
 * chacune : l'autre membre (username, avatar de couverture, badge vérifié),
 * le dernier message et sa date. La lecture est ouverte à tout membre
 * connecté ; seul l'envoi est réservé aux Premium.
 */
export async function GET() {
  try {
    const auth = await utilisateurActuel();
    if (!auth.ok) return auth.reponse;

    const supabase = await createServerSupabaseClient();
    const monId = auth.user.id;

    // 1. Mes conversations privées.
    const { data: mesGroupes } = await supabase
      .from('group_memberships')
      .select('group_id, groups!inner(id)')
      .eq('user_id', monId)
      .eq('groups.category', 'private_dm');

    const idsGroupes = (mesGroupes ?? []).map((g: any) => g.group_id);
    if (idsGroupes.length === 0) {
      return NextResponse.json({ conversations: [] });
    }

    // 2. L'autre membre de chaque groupe.
    const { data: autresMembres } = await supabase
      .from('group_memberships')
      .select('group_id, user_id')
      .in('group_id', idsGroupes)
      .neq('user_id', monId);

    // 3. Profils + photos de couverture des autres membres.
    const autresUserIds = (autresMembres ?? []).map((m: any) => m.user_id);

    const profilsMap = new Map<string, any>();
    const photoMap = new Map<string, string>();

    if (autresUserIds.length > 0) {
      // Paywall 018: capas por serviço, trocadas pela classe do espectador.
      const [{ data: profils }, servicoOk] = await Promise.all([
        supabase
          .from('profiles')
          .select('id, username, is_verified, is_active')
          .in('id', autresUserIds),
        Promise.resolve(servidorDeFotos()),
      ]);
      if (servicoOk) {
        const photosCouverture = await lerFotosServico({
          user_ids: autresUserIds,
          apenasCapa: true,
        });
        const visuais = await mapearFotosVisao(photosCouverture, {
          id: auth.user.id,
          premium: isPremium(auth.user),
        });
        visuais.forEach((v, i) => {
          const linha = photosCouverture[i];
          if (linha?.user_id && v.url) photoMap.set(linha.user_id, v.url);
        });
      }
      profils?.forEach((p: any) => profilsMap.set(p.id, p));
    }

    // 4. Dernier message de chaque groupe (récupère les récents puis
    //    dédoublonne par group_id en gardant le plus récent).
    const { data: messagesRecents } = await supabase
      .from('messages')
      .select('group_id, content, created_at, user_id')
      .in('group_id', idsGroupes)
      .order('created_at', { ascending: false })
      .limit(500);

    const dernierParGroupe = new Map<string, any>();
    for (const m of messagesRecents ?? []) {
      if (!dernierParGroupe.has(m.group_id)) dernierParGroupe.set(m.group_id, m);
    }

    // 5. Assemble la liste.
    // Regra do dono (26-12): quem não é Premium só pode dar like — a
    // última mensagem NÃO se entrega (o texto daria para adivinhar do
    // telemóvel); fica «…» até assinarem.
    const premium = isPremium(auth.user);
    const conversations = (autresMembres ?? []).map((m: any) => {
      const profil = profilsMap.get(m.user_id);
      const dernier = dernierParGroupe.get(m.group_id);
      return {
        groupId: m.group_id,
        userId: m.user_id,
        username: profil?.username ?? 'Membre',
        avatar: photoMap.get(m.user_id) ?? null,
        isVerified: !!profil?.is_verified,
        isActive: profil?.is_active !== false,
        lastMessage: dernier?.content != null && premium ? dernier.content : null,
        lastMessageAt: dernier?.created_at ?? null,
        lastMessageFromMe: dernier?.user_id === monId,
      };
    });

    // Tri : conversations avec un message d'abord (date décroissante), puis
    // les conversations vides.
    conversations.sort((a, b) => {
      const ta = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0;
      const tb = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0;
      return tb - ta;
    });

    return NextResponse.json({ conversations });
  } catch (error) {
    console.error('[conversations GET]', error);
    return NextResponse.json({ error: 'Erreur interne' }, { status: 500 });
  }
}

/**
 * POST /api/conversations — retrouve ou crée une conversation privée avec
 * un autre membre.
 *
 * Il n'existe pas de table dédiée aux messages privés : une conversation
 * privée est un groupe à deux personnes, marqué category='private_dm'. On
 * cherche d'abord un groupe existant entre les deux comptes avant d'en
 * créer un nouveau, pour ne jamais dupliquer une conversation.
 *
 * Réservé aux membres Premium — c'est l'envoi de messages qui est payant,
 * pas la consultation des profils.
 */
export async function POST(req: NextRequest) {
  try {
    const auth = await utilisateurPremium('envoyer des messages privés');
    if (!auth.ok) return auth.reponse;

    const { targetUserId } = await req.json().catch(() => ({}));
    if (!targetUserId || typeof targetUserId !== 'string') {
      return NextResponse.json({ error: "L'identifiant du destinataire est requis" }, { status: 400 });
    }
    if (targetUserId === auth.user.id) {
      return NextResponse.json({ error: 'Vous ne pouvez pas vous écrire à vous-même' }, { status: 400 });
    }

    const supabase = await createServerSupabaseClient();

    // Le destinataire existe-t-il ?
    const { data: cible, error: cibleError } = await supabase
      .from('profiles')
      .select('id, username')
      .eq('id', targetUserId)
      .single();
    if (cibleError || !cible) {
      return NextResponse.json({ error: 'Ce membre est introuvable' }, { status: 404 });
    }

    // Blocage (dans les deux sens) : ni moi qui bloque, ni qui est bloqué
    // n'ouvre une conversation. Le « Bloquer » quitte d'être cosmétique :
    // uma pessoa bloqueada não inicia DM com quem a bloqueou.
    const { data: blocos } = await supabase
      .from('blocked_users')
      .select('user_id, blocked_id')
      .or(
        `and(user_id.eq.${targetUserId},blocked_id.eq.${auth.user.id}),and(user_id.eq.${auth.user.id},blocked_id.eq.${targetUserId})`
      )
      .limit(1);
    if (blocos && blocos.length > 0) {
      return NextResponse.json(
        { error: "Cette conversation ne peut pas être ouverte" },
        { status: 403 }
      );
    }

    // Alvo desativado (conta suspensa) : sem conversa nem mensagens.
    const { data: cibleAtiva } = await supabase
      .from('profiles')
      .select('is_active')
      .eq('id', targetUserId)
      .single();
    if (cibleAtiva && cibleAtiva.is_active === false) {
      return NextResponse.json({ error: 'Ce membre est indisponible' }, { status: 403 });
    }

    // Cherche une conversation privée déjà existante entre les deux comptes.
    const { data: mesGroupesPrives } = await supabase
      .from('group_memberships')
      .select('group_id, groups!inner(category)')
      .eq('user_id', auth.user.id)
      .eq('groups.category', 'private_dm');

    const idsGroupesPrives = (mesGroupesPrives ?? []).map((g: any) => g.group_id);

    if (idsGroupesPrives.length > 0) {
      const { data: conversationExistante } = await supabase
        .from('group_memberships')
        .select('group_id')
        .eq('user_id', targetUserId)
        .in('group_id', idsGroupesPrives)
        .limit(1)
        .maybeSingle();

      if (conversationExistante) {
        return NextResponse.json({ groupId: conversationExistante.group_id }, { status: 200 });
      }
    }

    // Aucune conversation existante : on en crée une.
    const maintenant = new Date().toISOString();
    const { data: nouveauGroupe, error: groupeError } = await supabase
      .from('groups')
      .insert({
        name: cible.username,
        description: 'Conversation privée',
        category: 'private_dm',
        is_private: true,
        max_members: 2,
        creator_id: auth.user.id,
        creator_name: auth.user.username,
        member_count: 2,
        created_at: maintenant,
        updated_at: maintenant,
      })
      .select('id')
      .single();

    if (groupeError || !nouveauGroupe) {
      console.error('[conversations POST] création du groupe', groupeError);
      return NextResponse.json({ error: 'Erreur lors de la création de la conversation' }, { status: 500 });
    }

    const { error: membresError } = await supabase.from('group_memberships').insert([
      { user_id: auth.user.id, group_id: nouveauGroupe.id, role: 'admin', joined_at: maintenant },
      { user_id: targetUserId, group_id: nouveauGroupe.id, role: 'member', joined_at: maintenant },
    ]);

    if (membresError) {
      // Trigger 013: barre um par de private_dm duplicado (23505). Corrida de
      // duplo clique — a conversa já foi criada pelo request concorrente:
      // APAGAMOS o grupo órfão deste request (ficaria private_dm sem
      // membros, poluindo a base) e devolvemos a existente.
      if (membresError.code === '23505') {
        await supabase.from('groups').delete().eq('id', nouveauGroupe.id);
        const { data: mesNovos } = await supabase
          .from('group_memberships')
          .select('group_id, groups!inner(category)')
          .eq('user_id', auth.user.id)
          .eq('groups.category', 'private_dm');
        const idsNovos = (mesNovos ?? []).map((g: any) => g.group_id);
        if (idsNovos.length > 0) {
          const { data: repetida } = await supabase
            .from('group_memberships')
            .select('group_id')
            .eq('user_id', targetUserId)
            .in('group_id', idsNovos)
            .limit(1)
            .maybeSingle();
          if (repetida) {
            return NextResponse.json({ groupId: repetida.group_id }, { status: 200 });
          }
        }
      }
      // Si l'ajout des membres échoue, supprimer le groupe fraîchement créé :
      // sinon il reste en base un groupe `private_dm` avec une seule personne,
      // invisible de la messagerie mais comptant dans les stats.
      console.error('[conversations POST] ajout des membres', membresError);
      await supabase.from('groups').delete().eq('id', nouveauGroupe.id);
      return NextResponse.json({ error: 'Erreur lors de la création de la conversation' }, { status: 500 });
    }

    return NextResponse.json({ groupId: nouveauGroupe.id }, { status: 201 });
  } catch (error) {
    console.error('[conversations POST]', error);
    return NextResponse.json({ error: 'Erreur interne' }, { status: 500 });
  }
}
