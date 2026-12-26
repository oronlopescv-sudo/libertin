import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase-server';
import { createServiceRoleClient } from '@/lib/supabase';
import { utilisateurActuel, utilisateurPremium } from '@/lib/auth-serveur';
import { sendEmailMensagem } from '@/lib/email';
import { isPremium } from '@/lib/premium';
import {
  lerFotosServico,
  mapearFotosVisao,
  servidorDeFotos,
} from '@/lib/foto-visao';

/**
 * Messages d'un groupe.
 *
 * Lecture : ouverte à tout membre connecté du groupe.
 * Écriture : réservée aux membres Premium.
 *
 * La table `messages` est en snake_case (group_id, user_id, user_name,
 * user_avatar, content, created_at). L'ancien code utilisait des colonnes
 * camelCase inexistantes (groupId, userId, createdAt, updatedAt) et un join
 * `users(username)` sur une table qui n'existe pas : toute la conversation 404.
 * On lit maintenant les bonnes colonnes et on renvoie du camelCase au client.
 */

/**
 * Photo de couverture ACTUELLE de chaque membre (table photos, is_cover).
 * La colonne `user_avatar` de `messages` figeait l'expéditeur au moment de
 * l'envoi : l'envoi ne la remplit même pas, et changer sa photo de profil
 * ne changeait rien au chat (placeholder Unsplash affiché à la place).
 */
async function fotosCapaAtuais(
  ids: string[],
  espectador: { id: string; premium: boolean }
): Promise<Map<string, string>> {
  const mapa = new Map<string, string>();
  const unicos = [...new Set(ids.filter(Boolean))];
  if (unicos.length === 0) return mapa;
  // Paywall 018: leitura por serviço + troca pela classe do espectador —
  // quem paga recebe a original assinada; quem não paga, a cópia desfocada
  // (a própria capa do espectador continua nítida).
  const servico = servidorDeFotos();
  if (!servico) return mapa;
  const linhas = await lerFotosServico({ user_ids: unicos, apenasCapa: true });
  const visuais = await mapearFotosVisao(linhas, espectador);
  visuais.forEach((v, i) => {
    const linha = linhas[i];
    if (linha?.user_id && v.url) mapa.set(linha.user_id, v.url);
  });
  return mapa;
}

/** Vérifie que l'utilisateur appartient bien au groupe. */
async function estMembre(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
  groupId: string
): Promise<boolean> {
  const { data } = await supabase
    .from('group_memberships')
    .select('id')
    .eq('user_id', userId)
    .eq('group_id', groupId)
    .maybeSingle();
  return Boolean(data);
}

function mapMessage(row: any) {
  return {
    id: row.id,
    userId: row.user_id,
    userName: row.user_name ?? null,
    userAvatar: row.user_avatar ?? null,
    groupId: row.group_id,
    content: row.content,
    mediaUrl: row.media_url ?? null,
    createdAt: row.created_at,
  };
}

// GET — lire les messages du groupe
export async function GET(_req: NextRequest, { params }: { params: Promise<{ groupId: string }> }) {
  try {
    const { groupId } = await params;

    const auth = await utilisateurActuel();
    if (!auth.ok) return auth.reponse;

    const supabase = await createServerSupabaseClient();

    if (!(await estMembre(supabase, auth.user.id, groupId))) {
      return NextResponse.json(
        { error: 'Vous ne faites pas partie de ce groupe' },
        { status: 403 }
      );
    }

    // Regra do dono (26-12): quem não é Premium só pode dar like — grupos
    // (soirées/clubs) ficam Premium até para LER; conversas privadas
    // continuam legíveis para o membro (só nunca se escreve).
    const { data: grupoMeta } = await supabase
      .from('groups')
      .select('category')
      .eq('id', groupId)
      .maybeSingle();
    if (grupoMeta && grupoMeta.category !== 'private_dm' && !isPremium(auth.user)) {
      return NextResponse.json(
        { premiumRequired: true, error: 'Les groupes sont réservés aux membres Premium' },
        { status: 403 }
      );
    }

    const { data: messages, error } = await supabase
      .from('messages')
      .select('id, user_id, group_id, user_name, user_avatar, content, media_url, created_at')
      .eq('group_id', groupId)
      .order('created_at', { ascending: true })
      .limit(100);

    if (error) {
      console.error('[messages GET]', error);
      return NextResponse.json(
        { error: 'Erreur lors de la récupération des messages' },
        { status: 500 }
      );
    }

    // Avatars à jour : photo de couverture courante, snapshot en secours.
    // (018) O fallback para as URLs antigas de `user_avatar` só vale para
    // quem paga — um FREE não pode nunca receber a original por esse
    // caminho: fica sem imagen (a cópia desfocada da capa entretém).
    const premium = isPremium(auth.user);
    const fotos = await fotosCapaAtuais(
      (messages ?? []).map((m: any) => m.user_id),
      { id: auth.user.id, premium }
    );

    return NextResponse.json({
      groupId,
      messages: (messages ?? []).map((row: any) => ({
        ...mapMessage(row),
        userAvatar:
          fotos.get(row.user_id) ??
          (premium ? row.user_avatar ?? null : null),
      })),
    });
  } catch (err) {
    console.error('[messages GET]', err);
    return NextResponse.json(
      { error: 'Erreur lors de la récupération des messages' },
      { status: 500 }
    );
  }
}

// POST — envoyer un message (Premium uniquement)
export async function POST(req: NextRequest, { params }: { params: Promise<{ groupId: string }> }) {
  try {
    const { groupId } = await params;

    // L'abonnement vient de la base, via la session — pas du corps de la requête
    const auth = await utilisateurPremium('envoyer des messages dans les groupes');
    if (!auth.ok) return auth.reponse;

    const supabase = await createServerSupabaseClient();

    if (!(await estMembre(supabase, auth.user.id, groupId))) {
      return NextResponse.json(
        { error: 'Vous ne faites pas partie de ce groupe' },
        { status: 403 }
      );
    }

    // Bloqueio bilateral nas conversas privadas (private_dm): quem bloqueou
    // ou foi bloqueado não escreve na DM — a única barreira anterior ficava
    // na criação da conversa, e uma DM velha continuava a aceitar textos.
    const { data: categoria } = await supabase
      .from('groups')
      .select('category')
      .eq('id', groupId)
      .single();
    if (categoria?.category === 'private_dm') {
      const { data: outros } = await supabase
        .from('group_memberships')
        .select('user_id')
        .eq('group_id', groupId)
        .neq('user_id', auth.user.id)
        .limit(1);
      const outro = (outros ?? [])[0]?.user_id;
      if (outro) {
        const { data: bloqueio } = await supabase
          .from('blocked_users')
          .select('id')
          .or(
            `and(user_id.eq.${outro},blocked_id.eq.${auth.user.id}),and(user_id.eq.${auth.user.id},blocked_id.eq.${outro})`
          )
          .limit(1);
        if (bloqueio && bloqueio.length > 0) {
          return NextResponse.json(
            { error: 'Les messages ne peuvent pas être envoyés dans cette conversation' },
            { status: 403 }
          );
        }
      }
    }

    const body = await req.json().catch(() => ({}));
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    const mediaUrl = typeof body.mediaUrl === 'string' ? body.mediaUrl.trim() : '';

    // Un message doit contenir au moins un texte ou une image.
    if (!content && !mediaUrl) {
      return NextResponse.json({ error: 'Le contenu du message est vide.' }, { status: 400 });
    }

    if (content.length > 2000) {
      return NextResponse.json(
        { error: 'Le message dépasse 2000 caractères.' },
        { status: 400 }
      );
    }

    const maintenant = new Date().toISOString();

    const { data: message, error } = await supabase
      .from('messages')
      .insert({
        group_id: groupId,
        user_id: auth.user.id,
        user_name: auth.user.username,
        content,
        media_url: mediaUrl || null,
        created_at: maintenant,
      })
      .select('id, user_id, group_id, user_name, user_avatar, content, media_url, created_at')
      .single();

    if (error) {
      console.error('[messages POST]', error);
      return NextResponse.json(
        { error: "Erreur lors de l'envoi du message" },
        { status: 500 }
      );
    }

    // Photo de couverture actuelle de l'expéditeur (voir fotosCapaAtuais).
    const fotosProximas = await fotosCapaAtuais([auth.user.id], {
      id: auth.user.id,
      premium: true,
    });

    // Notifier les autres membres du groupe (best-effort : jamais bloquant).
    // Inseridas via service_role: a tabela não abre INSERT a membros (013) —
    // ninguém cria notificações em nome próprio via REST direto.
    try {
      const servico = createServiceRoleClient();
      const { data: membres } = await supabase
        .from('group_memberships')
        .select('user_id')
        .eq('group_id', groupId)
        .neq('user_id', auth.user.id)
        .limit(50);
      const autres = (membres ?? []).map((m: { user_id: string }) => m.user_id);
      if (autres.length > 0) {
        // S'il n'y a que l'image (pas de texte), un placeholder lisible.
        const textePreview = content || '📷 Photo';
        const preview = textePreview.length > 80 ? textePreview.slice(0, 80) + '…' : textePreview;
        await servico.from('notifications').insert(
          autres.map((uid: string) => ({
            user_id: uid,
            type: 'message',
            title: 'Nouveau message',
            body: `${auth.user.username} : ${preview}`,
            link: `/chat/${groupId}`,
            is_read: false,
            created_at: maintenant,
          }))
        );
      }
    } catch (notifErr) {
      console.warn('[messages POST notif]', notifErr);
    }

    // Email para quem está FORA do site (decisão do dono 18-12): só DMs —
    // chat de grupo gera tempestade de caixa. Cooldown e "ativo agora" são
    // decididos dentro do sendEmailMensagem; falha nunca bloqueia o envio.
    if (categoria?.category === 'private_dm') {
      try {
        const { data: outrosEmail } = await supabase
          .from('group_memberships')
          .select('user_id')
          .eq('group_id', groupId)
          .neq('user_id', auth.user.id)
          .limit(1);
        const alvo = (outrosEmail ?? [])[0]?.user_id;
        if (alvo) {
          const servicoEmail = createServiceRoleClient();
          const { data: perfilAlvo } = await servicoEmail
            .from('profiles')
            .select('username, email')
            .eq('id', alvo)
            .maybeSingle();
          if (perfilAlvo?.email) {
            const emailAlvo: string = perfilAlvo.email;
            const { data: authAlvo } = await servicoEmail.auth.admin.getUserById(alvo);
            const ultimo = authAlvo?.user?.last_sign_in_at;
            await sendEmailMensagem(emailAlvo, {
              remetente: auth.user.username ?? 'Um membro',
              url: `${process.env.NEXT_PUBLIC_APP_URL || 'https://xlibertine.com'}/chat/${groupId}`,
              ultimaAtividadeAtrasMs: ultimo ? Date.now() - new Date(ultimo).getTime() : null,
              previsu: content,
            });
          }
        }
      } catch (emailErr) {
        console.warn('[messages POST email]', emailErr);
      }
    }

    return NextResponse.json({
      success: true,
      message: {
        ...mapMessage(message),
        userAvatar: fotosProximas.get(auth.user.id) ?? message.user_avatar ?? null,
      },
    });
  } catch (err) {
    console.error('[messages POST]', err);
    return NextResponse.json({ error: "Erreur lors de l'envoi du message" }, { status: 500 });
  }
}