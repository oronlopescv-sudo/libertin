'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Message } from '@/lib/types';
import { supabase } from '@/lib/supabase';
import { fetchResilient } from '@/lib/fetch-resilient';
import { AvatarIniciais } from '@/components/avatar-iniciais';
import { useAuth } from '@/context/auth-context';
import {
  Send,
  Lock,
  Crown,
  Smile,
  X,
  Volume2,
  VolumeX,
  UserX,
  AlertCircle,
  ImageIcon,
  Loader2,
} from 'lucide-react';
import Link from 'next/link';

interface ChatBoxProps {
  groupId: string;
  groupName: string;
  memberCount?: number;
}

/**
 * Chat de groupe fonctionnel :
 *  - Charge les messages via la route serveur /api/messages/[groupId] (qui
 *    vérifie l'appartenance au groupe).
 *  - S'abonne à Supabase Realtime (postgres_changes sur `messages`) pour
 *    afficher les nouveaux messages sans recharger la page.
 *  - Envoie via la même route (gate Premium + appartenance côté serveur) ;
 *    l'erreur 403 `premiumRequired` ouvre la modale d'abonnement.
 *
 * L'ancienne version insérait directement via le client anon (silencieux en
 * cas d'échec), n'avait aucun temps réel, et affichait un faux badge « En
 * direct » + un faux compte de membres (`messages.length + 10`).
 */
export function ChatBox({ groupId, groupName, memberCount }: ChatBoxProps) {
  const { user, isPremium } = useAuth();
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputContent, setInputContent] = useState('');
  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [erreur, setErreur] = useState('');
  const [accesRefuse, setAccesRefuse] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  // Upload de média (Premium) : aperçu local + URL publique prête à envoyer.
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [pendingMediaPreview, setPendingMediaPreview] = useState<string | null>(null);
  const [pendingMediaUrl, setPendingMediaUrl] = useState<string | null>(null);
  // Bloqueios MEUS na tabela servidor (`blocked_users`) — mesma fonte que
  // profile-card/discovery. Antes o botão aqui gravava em localStorage:
  // não persistia entre dispositivos e não bloqueava nada de verdade.
  const [bloqueadosPorMim, setBloqueadosPorMim] = useState<Set<string>>(new Set());
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Photos de couverture actuelles par userId, remplies par loadMessages et
  // l'envoi : les messages (colonne user_avatar de la table, figée à
  // l'envoi) ne doivent plus décider de l'avatar affiché dans le chat.
  const avataresRef = useRef<Map<string, string>>(new Map());

  // Avatar inconnu (premier message d'un membre pas encore vu) : une seule
  // requête, mise en cache, jamais bloquante pour le message.
  const resolverAvatar = useCallback(async (userId: string): Promise<string | undefined> => {
    const cache = avataresRef.current;
    const connu = cache.get(userId);
    if (connu) return connu;
    try {
      const res = await fetch(`/api/profiles/${userId}`);
      if (res.ok) {
        const data = await res.json().catch(() => null);
        const capa = (data?.photos ?? []).find((p: any) => p.isCover)?.url;
        if (capa) {
          cache.set(userId, capa);
          return capa;
        }
      }
    } catch {
      /* sans réseau : placeholder */
    }
    return undefined;
  }, []);

  const EMOJIS = ['🥂', '🌶️', '💋', '🍸', '✨', '🔥', '🖤', '🍓', '🔒', '🌹'];

  const appendMessage = useCallback((msg: Message) => {
    setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
  }, []);

  const loadMessages = useCallback(async () => {
    setIsLoading(true);
    setErreur('');
    try {
      const res = await fetchResilient(`/api/messages/${groupId}`);
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setAccesRefuse(false);
        setMessages(data.messages ?? []);
        (data.messages ?? []).forEach((m: Message) => {
          if (m.userAvatar) avataresRef.current.set(m.userId, m.userAvatar);
        });
      } else if (res.status === 403) {
        // Non-membre du groupe (le gate Premium ne s'applique qu'à l'envoi).
        setAccesRefuse(true);
        setMessages([]);
      } else {
        setErreur(data.error ?? 'Erreur lors du chargement des messages');
      }
    } catch {
      setErreur('Erreur réseau. Vérifiez votre connexion.');
    } finally {
      setIsLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    loadMessages();
  }, [loadMessages]);

  // Carrega a lista de bloqueios do servidor (fonte única e persistente).
  useEffect(() => {
    if (!user) return;
    fetchResilient('/api/blocks')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.blockedIds && setBloqueadosPorMim(new Set<string>(d.blockedIds)))
      .catch(() => {
        /* sem lista → não filtra nada (comportamento anterior) */
      });
  }, [user]);

  // Temps réel : nouveaux messages du groupe, dédoublonnés par id.
  useEffect(() => {
    if (!groupId) return;
    const channel = supabase
      .channel(`chat-${groupId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `group_id=eq.${groupId}`,
        },
        (payload: any) => {
          const row = payload.new as any;
          // Photo de couverture actuelle du membre (cache, sinon une seule
          // requête) — le snapshot `user_avatar` n'est qu'un secours.
          void (async () => {
            const avatar =
              avataresRef.current.get(row.user_id) ??
              (await resolverAvatar(row.user_id)) ??
              row.user_avatar ??
              undefined;
            if (avatar) avataresRef.current.set(row.user_id, avatar);
            appendMessage({
              id: row.id,
              userId: row.user_id,
              userName: row.user_name ?? 'Anonyme',
              userAvatar: avatar,
              groupId: row.group_id,
              content: row.content,
              mediaUrl: row.media_url ?? undefined,
              createdAt: row.created_at,
            });
          })();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [groupId, appendMessage]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Libère l'object URL du preview local au démontage du composant.
  useEffect(() => {
    return () => {
      setPendingMediaPreview((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
    };
  }, []);

  const playSendSound = () => {
    if (!soundEnabled || typeof Audio === 'undefined') return;
    try {
      const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 587.33;
      gain.gain.setValueAtTime(0.05, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.15);
    } catch {
      // AudioContext peut être restreint par le navigateur.
    }
  };

  // Retire le média en attente (aperçu local + URL uploadée) et libère
  // l'object URL pour éviter une fuite de mémoire.
  const clearPendingMedia = useCallback(() => {
    setPendingMediaPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setPendingMediaUrl(null);
    setUploadError('');
  }, []);

  // Sélection d'un fichier image : upload immédiat vers /api/chat/upload
  // (Premium gate côté serveur), puis on garde l'URL publique en attente
  // d'envoi avec une éventuelle légende. L'utilisateur peut retirer l'image
  // avant l'envoi.
  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Réinitialise l'input pour permettre de re-sélectionner le même fichier.
    e.target.value = '';
    if (!file || !user) return;

    // Feedback rapide côté client (le serveur valide aussi).
    const allowed = ['image/jpeg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setUploadError('Format de fichier non autorisé (JPG, PNG, WebP).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setUploadError('Fichier trop volumineux (max 5MB).');
      return;
    }

    // Le gate Premium est déjà appliqué côté UI (bouton caché pour les
    // non-Premium), mais on vérifie quand même pour éviter un appel inutile.
    if (!isPremium) {
      setUpgradeModalOpen(true);
      return;
    }

    clearPendingMedia();
    setUploadError('');
    setIsUploading(true);
    const preview = URL.createObjectURL(file);
    setPendingMediaPreview(preview);

    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetchResilient('/api/chat/upload', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.url) {
        setPendingMediaUrl(data.url);
      } else {
        setUploadError(data.error ?? "Échec de l'envoi de l'image");
        clearPendingMedia();
      }
    } catch {
      setUploadError('Erreur réseau. Vérifiez votre connexion.');
      clearPendingMedia();
    } finally {
      setIsUploading(false);
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const content = inputContent.trim();
    // On peut envoyer soit du texte, soit une image (uploadée), soit les deux.
    if ((!content && !pendingMediaUrl) || !user || isSending) return;

    // Gate Premium côté client (évite un aller-retour inutile) — le serveur
    // vérifie aussi. L'admin est Premium à vie via lib/premium.
    if (!isPremium) {
      setUpgradeModalOpen(true);
      return;
    }

    setIsSending(true);
    setErreur('');
    try {
      const res = await fetchResilient(`/api/messages/${groupId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content,
          mediaUrl: pendingMediaUrl || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok) {
        setInputContent('');
        clearPendingMedia();
        if (data.message) {
          if (data.message.userAvatar)
            avataresRef.current.set(data.message.userId, data.message.userAvatar);
          appendMessage(data.message);
        }
        playSendSound();
      } else if (res.status === 403 && data.premiumRequired) {
        setUpgradeModalOpen(true);
      } else if (res.status === 403) {
        setAccesRefuse(true);
      } else {
        setErreur(data.error ?? "Échec de l'envoi du message");
      }
    } catch {
      setErreur('Erreur réseau. Vérifiez votre connexion.');
    } finally {
      setIsSending(false);
    }
  };

  // Accès refusé : l'utilisateur n'appartient pas au groupe.
  if (accesRefuse) {
    return (
      <div className="rounded-2xl bg-[#1C102B] border border-[#2C1B3D] p-10 text-center">
        <Lock className="w-10 h-10 text-[#D4145A] mx-auto mb-4" />
        <h3 className="text-lg font-bold text-white mb-2">Accès restreint</h3>
        <p className="text-sm text-zinc-400 max-w-sm mx-auto">
          Vous ne faites pas partie de ce groupe. Rejoignez-le depuis la page des
 groupes pour participer à la conversation.
        </p>
        <Link
          href="/groupes"
          className="inline-block mt-5 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#D4145A] to-[#E86B7A] text-white text-xs font-bold"
        >
          Voir les groupes
        </Link>
      </div>
    );
  }

  const visibleMessages = messages.filter((msg) => {
    if (!user) return true;
    // Membros que EU bloquee persistente-mente no servidor.
    return !bloqueadosPorMim.has(msg.userId);
  });

  return (
    <div className="flex flex-col h-[600px] rounded-2xl bg-[#1C102B] border border-[#2C1B3D] shadow-2xl overflow-hidden">
      {/* Chat Header */}
      <div className="p-4 bg-[#12091A] border-b border-[#2C1B3D] flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#D4145A]/20 border border-[#D4145A]/40 flex items-center justify-center font-bold text-[#E86B7A]">
            #
          </div>
          <div>
            <h3 className="text-base font-bold text-white">
              {groupName}
            </h3>
            <div className="text-xs text-zinc-400">
              {typeof memberCount === 'number' ? `${memberCount} membres` : 'Salon de discussion'}
            </div>
          </div>
        </div>

        <button
          onClick={() => setSoundEnabled(!soundEnabled)}
          className="p-2 rounded-lg bg-[#2C1B3D] text-zinc-400 hover:text-white"
          title={soundEnabled ? 'Désactiver le son' : 'Activer le son'}
        >
          {soundEnabled ? <Volume2 className="w-4 h-4 text-[#E86B7A]" /> : <VolumeX className="w-4 h-4" />}
        </button>
      </div>

      {/* Messages Scroll Area */}
      <div className="flex-1 p-4 overflow-y-auto space-y-4 bg-[#160B21]/50">
        {isLoading ? (
          <div className="h-full flex items-center justify-center text-zinc-500 text-sm">
            Chargement des messages…
          </div>
        ) : visibleMessages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center p-6 text-zinc-500 space-y-2">
            <Lock className="w-8 h-8 text-[#D4145A]/60" />
            <p className="text-sm font-semibold text-zinc-300">
              Aucun message pour le moment dans ce tchat
            </p>
            <p className="text-xs max-w-sm">
              Soyez le premier à engager la conversation dans le respect des codes libertins !
            </p>
          </div>
        ) : (
          visibleMessages.map((msg) => {
            const isMe = msg.userId === user?.id;

            return (
              <div
                key={msg.id}
                className={`flex gap-3 max-w-[85%] ${isMe ? 'ml-auto flex-row-reverse' : 'mr-auto'}`}
              >
                {/* Avatar */}
                {msg.userAvatar ? (
                  <img
                    src={msg.userAvatar}
                    alt={msg.userName}
                    className="w-8 h-8 rounded-full object-cover border border-[#D4145A] shrink-0"
                  />
                ) : (
                  <AvatarIniciais
                    nome={msg.userName}
                    className="w-8 h-8 shrink-0 border border-[#D4145A]"
                  />
                )}

                {/* Bubble */}
                <div className="space-y-1">
                  <div className={`flex items-center gap-2 text-[10px] text-zinc-400 ${isMe ? 'justify-end' : ''}`}>
                    <span className="font-semibold text-zinc-300">{msg.userName}</span>
                    <span>• {new Date(msg.createdAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span>
                    {!isMe && user && (
                      <button
                        onClick={async () => {
                          setBloqueadosPorMim((prev) => {
                            const nxt = new Set(prev);
                            nxt.add(msg.userId);
                            return nxt;
                          });
                          try {
                            const res = await fetchResilient('/api/blocks', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ blockedId: msg.userId }),
                            });
                            if (!res.ok) {
                              // Falhou no servidor: desfaz otimista e avisa.
                              setBloqueadosPorMim((prev) => {
                                const nxt = new Set(prev);
                                nxt.delete(msg.userId);
                                return nxt;
                              });
                            }
                          } catch {
                            // silêncio: a mensagem some só até recarregar
                          }
                        }}
                        className="text-zinc-500 hover:text-red-400 transition-colors ml-1"
                        title="Bloquer ce membre (persistant)"
                      >
                        <UserX className="w-3 h-3 inline" />
                      </button>
                    )}
                  </div>

                  <div
                    className={`p-3 rounded-2xl text-xs leading-relaxed shadow-md ${
                      isMe
                        ? 'bg-gradient-to-r from-[#D4145A] to-[#E86B7A] text-white rounded-tr-none'
                        : 'bg-[#2C1B3D] text-zinc-200 border border-[#3D2654] rounded-tl-none'
                    }`}
                  >
                    {msg.mediaUrl && (
                      <img
                        src={msg.mediaUrl}
                        alt="Image du tchat"
                        loading="lazy"
                        className="rounded-xl max-w-[220px] max-h-[220px] object-cover mb-1"
                      />
                    )}
                    {msg.content}
                  </div>
                </div>
              </div>
            );
          })
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Erreur d'envoi */}
      {erreur && (
        <div className="px-4 py-2 bg-red-950/60 border-t border-red-800/40 text-red-300 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{erreur}</span>
        </div>
      )}

      {/* Free User Bottom Notice Banner if not Premium */}
      {!isPremium && user?.role !== 'admin' && (
        <div className="px-4 py-2 bg-[#2C1B3D]/90 border-t border-[#3D2654] flex items-center justify-between text-xs text-amber-300">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-amber-400" />
            <span>Compte Découverte : La participation aux tchats nécessite un Pass Premium.</span>
          </div>
          <Link
            href="/abonnements"
            className="px-2.5 py-1 rounded bg-[#D4145A] text-white font-bold text-[10px]"
          >
            S&apos;abonner
          </Link>
        </div>
      )}

      {/* Input Area */}
      <form onSubmit={handleSend} className="p-3 bg-[#12091A] border-t border-[#2C1B3D] relative">
        {/* Emoji Selector Popup */}
        {emojiPickerOpen && (
          <div className="absolute bottom-16 left-4 p-2 bg-[#1C102B] border border-[#3D2654] rounded-xl shadow-xl flex gap-1 z-20">
            {EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => {
                  setInputContent((prev) => prev + emoji);
                  setEmojiPickerOpen(false);
                }}
                className="p-1.5 hover:bg-[#2C1B3D] rounded-lg text-base"
              >
                {emoji}
              </button>
            ))}
          </div>
        )}

        {/* Erreur d'upload d'image */}
        {uploadError && (
          <div className="mb-2 px-3 py-2 rounded-lg bg-red-950/60 border border-red-800/40 text-red-300 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{uploadError}</span>
            <button
              type="button"
              onClick={() => setUploadError('')}
              className="ml-auto text-red-400 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Preview de l'image en attente d'envoi */}
        {pendingMediaPreview && (
          <div className="mb-2 flex items-center gap-2 p-2 rounded-lg bg-[#1C102B] border border-[#3D2654]">
            <div className="relative">
              <img
                src={pendingMediaPreview}
                alt="Aperçu"
                className="w-14 h-14 rounded-lg object-cover border border-[#D4145A]"
              />
              {isUploading && (
                <div className="absolute inset-0 rounded-lg bg-black/60 flex items-center justify-center">
                  <Loader2 className="w-5 h-5 text-white animate-spin" />
                </div>
              )}
            </div>
            <div className="text-xs text-zinc-400 flex-1">
              {isUploading ? 'Envoi de l’image…' : 'Image prête. Ajoutez une légende ou envoyez.'}
            </div>
            {!isUploading && (
              <button
                type="button"
                onClick={clearPendingMedia}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-[#2C1B3D]"
                title="Retirer l'image"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        <div className="flex items-center gap-2">
          {/* Bouton d'attachement d'image — Premium uniquement */}
          {isPremium && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleFileSelect}
                disabled={isUploading || isSending}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isUploading || isSending}
                className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-[#2C1B3D] disabled:opacity-50"
                title="Envoyer une image"
              >
                <ImageIcon className="w-5 h-5 text-[#E86B7A]" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setEmojiPickerOpen(!emojiPickerOpen)}
            className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-[#2C1B3D]"
            title="Insérer un emoji"
          >
            <Smile className="w-5 h-5 text-[#E86B7A]" />
          </button>

          <input
            type="text"
            value={inputContent}
            onChange={(e) => setInputContent(e.target.value)}
            placeholder={
              isPremium
                ? pendingMediaUrl
                  ? "Ajoutez une légende (optionnel)…"
                  : "Écrivez votre message discret…"
                : "Abonnement requis pour envoyer un message…"
            }
            className="flex-1 px-4 py-2.5 rounded-xl bg-[#1C102B] border border-[#3D2654] text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-[#D4145A]"
          />

          <button
            type="submit"
            disabled={isSending || isUploading}
            className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#D4145A] to-[#E86B7A] text-white font-bold text-xs hover:opacity-95 shadow-md flex items-center gap-1.5 disabled:opacity-60"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">{isSending ? 'Envoi…' : 'Envoyer'}</span>
          </button>
        </div>
      </form>

      {/* Upgrade Required Modal */}
      {upgradeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="relative w-full max-w-sm bg-[#1C102B] border border-[#3D2654] rounded-2xl p-6 text-center text-white space-y-4">
            <button
              onClick={() => setUpgradeModalOpen(false)}
              className="absolute top-3 right-3 p-1 rounded-full text-zinc-400 hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="w-12 h-12 rounded-full bg-[#D4145A]/20 border border-[#D4145A]/50 flex items-center justify-center mx-auto text-[#E86B7A]">
              <Crown className="w-6 h-6" />
            </div>

            <h3 className="text-lg font-bold">Abonnement Premium Requis</h3>
            <p className="text-xs text-zinc-300 leading-relaxed">
              Pour maintenir la sérénité et la qualité des échanges sur nos tchats, l&apos;envoi de messages est réservé aux membres possédant un Pass Premium.
            </p>

            <div className="pt-2 space-y-2">
              <Link
                href="/abonnements"
                className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#D4145A] to-[#E86B7A] text-white text-xs font-bold shadow-lg flex items-center justify-center gap-2"
              >
                <Crown className="w-4 h-4" />
                <span>Débloquer les tchats (dès 9€/mois)</span>
              </Link>
              <button
                onClick={() => setUpgradeModalOpen(false)}
                className="w-full py-2 rounded-xl text-xs text-zinc-400 hover:text-white"
              >
                Continuer en mode lecture
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}