'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { fetchResilient } from '@/lib/fetch-resilient';
import { Check, X, Loader, Calendar, MapPin } from 'lucide-react';

interface FilaEvento {
  id: string;
  title: string;
  description: string;
  type: string;
  city: string | null;
  location: string | null;
  date_time: string | null;
  plan_type: string;
  amount_paid: number;
  payment_status: string;
  created_at: string;
  creator_id: string;
  event_dates: { date_time: string }[];
  users?: { username?: string } | { username?: string }[] | null;
}

const TIPOS: Record<string, string> = {
  festa: '🎉 Fête Privée',
  gang_bang: '🔥 Gang Bang',
  troca: '💑 Échange de Couples',
  other: '⭐ Autre',
};

const PLANOS: Record<string, string> = {
  basic: 'Basique',
  featured: 'Featured',
  vip_gold: 'VIP Gold',
};

/**
 * File d'attente de modération des annonces d'événements (017).
 * Um anúncio só fica em linha depois de aqui publicado — o admin vê quem
 * pagou, o plano e as datas da temporada e decide.
 */
export function AdminEventosFila() {
  const [fila, setFila] = useState<FilaEvento[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [erreur, setErreur] = useState('');

  const loadFila = useCallback(async () => {
    setIsLoading(true);
    setErreur('');
    try {
      const res = await fetchResilient('/api/admin/events');
      const data = await res.json().catch(() => ({}));
      if (res.ok) setFila(data.fila ?? []);
      else setErreur(data.error ?? 'Erreur lors du chargement');
    } catch {
      setErreur('Erreur réseau');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadFila();
  }, [loadFila]);

  const decidir = async (eventId: string, decisao: 'publicar' | 'recusar') => {
    setBusyId(eventId);
    setErreur('');
    try {
      const res = await fetchResilient('/api/admin/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId, decisao }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setFila((prev) => prev.filter((e) => e.id !== eventId));
      } else {
        setErreur(data.error ?? 'Falha na moderação');
      }
    } catch {
      setErreur('Erreur réseau');
    } finally {
      setBusyId(null);
    }
  };

  if (isLoading) {
    return <div className="text-zinc-400 text-sm py-6">Chargement de la file…</div>;
  }

  if (erreur) {
    return (
      <div className="text-rose-300 bg-rose-950/50 border border-rose-800/40 rounded-lg p-3 text-sm">
        {erreur}
      </div>
    );
  }

  if (fila.length === 0) {
    return (
      <div className="text-zinc-500 text-sm py-4">
        Aucune annonce en attente de modération.
      </div>
    );
  }

  const nomeDoCriador = (e: FilaEvento): string => {
    const u = e.users;
    const obj = Array.isArray(u) ? u[0] : u;
    return obj?.username ?? '—';
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-zinc-400">
        {fila.length} annonce{fila.length !== 1 ? 's' : ''} à valider — publié seulement après décision.
      </p>
      {fila.map((evento) => (
        <div
          key={evento.id}
          className="border border-[#3D2654] rounded-xl p-4 bg-[#160B21] space-y-3"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm">{TIPOS[evento.type] ?? evento.type}</span>
                <span className="text-xs px-2 py-0.5 rounded-full bg-[#D4145A]/20 text-[#E86B7A]">
                  {PLANOS[evento.plan_type] ?? evento.plan_type} · €{evento.amount_paid}
                </span>
                <span
                  className={`text-xs px-2 py-0.5 rounded-full ${
                    evento.payment_status === 'paid'
                      ? 'bg-emerald-950/60 text-emerald-300'
                      : 'bg-amber-950/60 text-amber-300'
                  }`}
                >
                  {evento.payment_status === 'paid' ? 'Pago' : 'Pagamento a decorrer'}
                </span>
              </div>
              <h3 className="font-bold text-white mt-2 leading-snug break-words">{evento.title}</h3>
              <p className="text-xs text-zinc-500 mt-0.5">
                par {nomeDoCriador(evento)} · {new Date(evento.created_at).toLocaleDateString('fr-FR')}
              </p>
            </div>
          </div>

          <div className="text-xs text-zinc-300 space-y-1.5">
            {(evento.location || evento.city) && (
              <div className="flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-[#D4145A]" />
                <span>
                  {[evento.location, evento.city].filter(Boolean).join(', ')}
                </span>
              </div>
            )}
            <div className="flex items-start gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-[#D4145A] mt-0.5" />
              <div>
                {evento.date_time && (
                  <div>{new Date(evento.date_time).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
                )}
                {(evento.event_dates ?? []).length > 0 && (
                  <div className="text-zinc-400">
                    + {evento.event_dates.length} date{evento.event_dates.length !== 1 ? 's' : ''} de saison
                  </div>
                )}
              </div>
            </div>
          </div>

          <p className="text-xs text-zinc-400 whitespace-pre-wrap max-h-24 overflow-y-auto break-words">
            {evento.description}
          </p>

          <div className="flex gap-2">
            <button
              onClick={() => decidir(evento.id, 'publicar')}
              disabled={busyId === evento.id}
              className="flex-1 py-2 px-3 rounded-lg bg-emerald-800/40 border border-emerald-700/50 text-emerald-200 text-sm font-bold hover:bg-emerald-700/40 disabled:opacity-50 flex items-center justify-center gap-1.5"
            >
              {busyId === evento.id ? (
                <Loader className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4" />
              )}
              Publier
            </button>
            <button
              onClick={() => decidir(evento.id, 'recusar')}
              disabled={busyId === evento.id}
              className="flex-1 py-2 px-3 rounded-lg bg-rose-950/60 border border-rose-800/50 text-rose-200 text-sm font-bold hover:bg-rose-900/60 disabled:opacity-50 flex items-center justify-center gap-1.5"
            >
              <X className="w-4 h-4" />
              Recusar
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
