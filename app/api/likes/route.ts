import { NextRequest, NextResponse } from 'next/server';
import { createServerSupabaseClient } from '@/lib/supabase-server';
import { createServiceRoleClient } from '@/lib/supabase';
import { utilisateurActuel } from '@/lib/auth-serveur';
import { sendEmailLike } from '@/lib/email';

/**
 * Liker un profil.
 *
 * Table `likes` : user_id, liked_user_id (uuid, référencent profiles).
 * L'ancienne version lisait le cookie mort `auth_token` et la table
 * `users` (camelCase) : elle renvoyait 401 pour tout utilisateur connecté.
 */

// POST /api/likes — liker un profil (aberto a todo membro desde 18-12:
// o like é o gancho do loop de match; admirers e a conversa continuam
// Premium — decisão do dono).
export async function POST(req: NextRequest) {
  try {
    const auth = await utilisateurActuel();
    if (!auth.ok) return auth.reponse;

    const { likedUserId } = await req.json();

    if (!likedUserId) {
      return NextResponse.json({ error: "L'identifiant de l'utilisateur est requis" }, { status: 400 });
    }
    if (likedUserId === auth.user.id) {
      return NextResponse.json({ error: 'Vous ne pouvez pas vous liker vous-même' }, { status: 400 });
    }

    const supabase = await createServerSupabaseClient();

    // Bloqueio persistente: se o dono do perfil me bloqueou, o like não passa
    // (o «Bloquer» deixou de ser cosmético — ver /api/blocks).
    const { data: bloqueMe } = await supabase
      .from('blocked_users')
      .select('id')
      .eq('user_id', likedUserId)
      .eq('blocked_id', auth.user.id)
      .limit(1);
    if (bloqueMe && bloqueMe.length > 0) {
      return NextResponse.json({ error: "Ce membre ne peut pas être liké" }, { status: 403 });
    }

    const { data: existingLike } = await supabase
      .from('likes')
      .select('id')
      .eq('user_id', auth.user.id)
      .eq('liked_user_id', likedUserId)
      .maybeSingle();

    if (existingLike) {
      const { error: deleteError } = await supabase
        .from('likes')
        .delete()
        .eq('user_id', auth.user.id)
        .eq('liked_user_id', likedUserId);

      if (deleteError) {
        console.error('[likes POST delete]', deleteError);
        return NextResponse.json({ error: 'Erreur lors du retrait du like' }, { status: 500 });
      }
      return NextResponse.json({ success: true, message: 'Like retiré', liked: false }, { status: 200 });
    }

    const { error: insertError } = await supabase
      .from('likes')
      .insert({ user_id: auth.user.id, liked_user_id: likedUserId });

    // Corrida de duplo clique: dois POSTs concorrentes passam o select e ambos
    // tentam inserir. A UNIQUE (user_id, liked_user_id) barra o segundo com
    // 23505 — é sucesso idempotente, não um erro.
    if (insertError && insertError.code === '23505') {
      return NextResponse.json({ success: true, message: 'Profil liké', liked: true }, { status: 200 });
    }
    if (insertError) {
      console.error('[likes POST insert]', insertError);
      return NextResponse.json({ error: 'Erreur lors du like' }, { status: 500 });
    }

    // Notifier le membre liké (best-effort : ne jamais bloquer le like).
    // Inserida pelo service_role: a tabela não abre INSERT a membros (013),
    // e o cliente nunca cria notificações em nome próprio.
    try {
      const servico = createServiceRoleClient();
      await servico.from('notifications').insert({
        user_id: likedUserId,
        type: 'like',
        title: 'Nouveau like',
        body: `${auth.user.username} vous a liké`,
        link: `/profil/${auth.user.id}`,
        is_read: false,
        created_at: new Date().toISOString(),
      });
    } catch (notifErr) {
      console.warn('[likes POST notif]', notifErr);
    }

    // Email do like para quem está fora do site (decisão do dono 18-12).
    // Regra anti-spam (ativo-agora + cooldown 24 h) no sendEmailLike; falha
    // não bloqueia o like nem a resposta.
    try {
      const servicoEmail = createServiceRoleClient();
      const { data: perfilAlvo } = await servicoEmail
        .from('profiles')
        .select('username, email')
        .eq('id', likedUserId)
        .maybeSingle();
      if (perfilAlvo?.email) {
        const emailAlvo: string = perfilAlvo.email;
        const { data: authAlvo } = await servicoEmail.auth.admin.getUserById(likedUserId);
        const ultimo = authAlvo?.user?.last_sign_in_at;
        await sendEmailLike(emailAlvo, {
          remetente: auth.user.username ?? 'Um membro',
          url: `${process.env.NEXT_PUBLIC_APP_URL || 'https://xlibertine.com'}/profil/${auth.user.id}`,
          ultimaAtividadeAtrasMs: ultimo ? Date.now() - new Date(ultimo).getTime() : null,
        });
      }
    } catch (emailErr) {
      console.warn('[likes POST email]', emailErr);
    }

    return NextResponse.json({ success: true, message: 'Profil liké', liked: true }, { status: 201 });
  } catch (error) {
    console.error('[likes POST]', error);
    return NextResponse.json({ error: 'Erreur interne' }, { status: 500 });
  }
}

// GET /api/likes — mes likes (ouvert à tout membre connecté)
export async function GET() {
  try {
    const auth = await utilisateurActuel();
    if (!auth.ok) return auth.reponse;

    const supabase = await createServerSupabaseClient();
    const { data: likes, error } = await supabase
      .from('likes')
      .select('liked_user_id')
      .eq('user_id', auth.user.id);

    if (error) {
      console.error('[likes GET]', error);
      return NextResponse.json({ error: 'Erreur lors de la récupération des likes' }, { status: 500 });
    }

    return NextResponse.json(
      { likes: likes?.map((l: { liked_user_id: string }) => l.liked_user_id) || [] },
      { status: 200 }
    );
  } catch (error) {
    console.error('[likes GET]', error);
    return NextResponse.json({ error: 'Erreur interne' }, { status: 500 });
  }
}
