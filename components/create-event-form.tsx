'use client';

import React, { useState } from 'react';
import { fetchResilient } from '@/lib/fetch-resilient';
import { Loader, Heart } from 'lucide-react';
import { EVENT_PLANS } from '@/lib/events';
import type { EventType, EventPlanType } from '@/lib/types';

interface CreateEventFormProps {
  onSuccess?: () => void;
}

export function CreateEventForm({ onSuccess }: CreateEventFormProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [planType, setPlanType] = useState<EventPlanType>('basic');

  // Temporada (lote A): o mesmo anúncio em várias datas, num só envio —
  // máximo 24, à maneira das agendas comunitárias. As datas geram-se do
  // início escolhido com a cadência (7/15/30 dias).
  const [emTemporada, setEmTemporada] = useState(false);
  const [cadencia, setCadencia] = useState<7 | 15 | 30>(7);
  const [numDatas, setNumDatas] = useState(4);

  const [formData, setFormData] = useState({
    type: 'festa' as EventType,
    title: '',
    description: '',
    location: '',
    city: '',
    date_time: '',
    is_date_flexible: false,
    looking_for: '',
    min_participants: 2,
    max_participants: 20,
  });

  const handleChange = (
    e: React.ChangeEvent<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >
  ) => {
    const { name, value, type } = e.target;

    if (type === 'checkbox') {
      const target = e.target as HTMLInputElement;
      setFormData((prev) => ({
        ...prev,
        [name]: target.checked,
      }));
    } else {
      setFormData((prev) => ({
        ...prev,
        [name]: name === 'min_participants' || name === 'max_participants' ? parseInt(value) : value,
      }));
    }
  };

  const datasDaTemporada = (): string[] => {
    if (!emTemporada || !formData.date_time) return [];
    const inicio = new Date(formData.date_time);
    if (Number.isNaN(inicio.getTime())) return [];
    const lista: string[] = [];
    for (let i = 1; i < numDatas; i++) {
      const d = new Date(inicio.getTime());
      d.setDate(d.getDate() + cadencia * i);
      lista.push(d.toISOString());
    }
    return lista;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);

    if (emTemporada && !formData.date_time) {
      setError('Choisissez la première date pour publier une saison.');
      setIsLoading(false);
      return;
    }

    try {
      // Passa pela rota do servidor: o creator_id passa a vir da sessão
      // (antes ia do browser com a chave anónima — falsificável).
      const res = await fetchResilient('/api/events', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...formData, plan_type: planType, dates: datasDaTemporada() }),
      });
      const result = await res.json().catch(() => ({}) as { success?: boolean; eventId?: string; error?: string });

      if (!res.ok || !result.success || !result.eventId) {
        setError(result.error || 'Échec de la création de l\'annonce');
        setIsLoading(false);
        return;
      }

      // Redirect to checkout — leva também o eventId: é o que o webhook usa
      // para ativar a publicação depois da confirmação de pagamento.
      const response = await fetchResilient('/api/events/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planType,
          eventTitle: formData.title,
          eventId: result.eventId,
        }),
      });

      if (!response.ok) {
        setError('Échec du traitement du paiement');
        return;
      }

      const { checkoutUrl } = await response.json();
      // O anúncio JÁ está criado (pendente de pagamento): fecha o modal e
      // refresca a lista por baixo — a callback estava morta e nunca chamada.
      onSuccess?.();
      // URL externa do Stripe — router.push do Next trata-a como rota
      // interna e não navega. window.location é o correto.
      window.location.href = checkoutUrl;
    } catch (err) {
      setError('Erreur lors de la création de l\'annonce');
      console.error(err);
    } finally {
      setIsLoading(false);
    }
  };

  const eventTypes = [
    { value: 'festa', label: '🎉 Fête Privée' },
    { value: 'gang_bang', label: '🔥 Gang Bang' },
    { value: 'troca', label: '💑 Échange de Couples' },
    { value: 'other', label: '⭐ Autre Événement' },
  ];

  return (
    <form onSubmit={handleSubmit} className="space-y-6 max-w-2xl">
      {/* Event Type */}
      <div>
        <label className="block text-sm font-bold text-white mb-2">Type d'événement</label>
        <select
          name="type"
          value={formData.type}
          onChange={handleChange}
          className="w-full bg-[#1C102B] border border-[#3D2654] rounded-lg px-4 py-2 text-white focus:outline-none focus:border-[#D4145A] transition-colors"
        >
          {eventTypes.map((type) => (
            <option key={type.value} value={type.value}>
              {type.label}
            </option>
          ))}
        </select>
      </div>

      {/* Title */}
      <div>
        <label className="block text-sm font-bold text-white mb-2">Titre</label>
        <input
          type="text"
          name="title"
          value={formData.title}
          onChange={handleChange}
          placeholder="Ex: Gang Bang Paris - 8 hommes recherchés"
          maxLength={255}
          className="w-full bg-[#1C102B] border border-[#3D2654] rounded-lg px-4 py-2 text-white placeholder-zinc-500 focus:outline-none focus:border-[#D4145A] transition-colors"
          required
        />
        <p className="text-xs text-zinc-400 mt-1">{formData.title.length}/255</p>
      </div>

      {/* Description */}
      <div>
        <label className="block text-sm font-bold text-white mb-2">Description</label>
        <textarea
          name="description"
          value={formData.description}
          onChange={handleChange}
          placeholder="Décrivez votre événement en détail. Incluez ce que vous recherchez, l'ambiance, les règles de sécurité..."
          minLength={50}
          rows={5}
          className="w-full bg-[#1C102B] border border-[#3D2654] rounded-lg px-4 py-2 text-white placeholder-zinc-500 focus:outline-none focus:border-[#D4145A] transition-colors resize-none"
          required
        />
        <p className="text-xs text-zinc-400 mt-1">{formData.description.length} caractères</p>
      </div>

      {/* Location */}
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-bold text-white mb-2">Lieu</label>
          <input
            type="text"
            name="location"
            value={formData.location}
            onChange={handleChange}
            placeholder="Ex: Appartement Paris 11e"
            className="w-full bg-[#1C102B] border border-[#3D2654] rounded-lg px-4 py-2 text-white placeholder-zinc-500 focus:outline-none focus:border-[#D4145A] transition-colors"
          />
        </div>

        <div>
          <label className="block text-sm font-bold text-white mb-2">Ville</label>
          <input
            type="text"
            name="city"
            value={formData.city}
            onChange={handleChange}
            placeholder="Ex: Paris"
            className="w-full bg-[#1C102B] border border-[#3D2654] rounded-lg px-4 py-2 text-white placeholder-zinc-500 focus:outline-none focus:border-[#D4145A] transition-colors"
          />
        </div>
      </div>

      {/* Date */}
      <div>
        <label className="block text-sm font-bold text-white mb-2">Date (Optionnel)</label>
        <div className="flex gap-4 items-end">
          <div className="flex-1">
            <input
              type="datetime-local"
              name="date_time"
              value={formData.date_time}
              onChange={handleChange}
              className="w-full bg-[#1C102B] border border-[#3D2654] rounded-lg px-4 py-2 text-white focus:outline-none focus:border-[#D4145A] transition-colors"
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-zinc-300">
            <input
              type="checkbox"
              name="is_date_flexible"
              checked={formData.is_date_flexible}
              onChange={handleChange}
              className="w-4 h-4"
            />
            Flexible
          </label>
        </div>
      </div>

      {/* Temporada — o mesmo anúncio em várias datas */}
      <div className="p-4 rounded-lg bg-[#160B21] border border-[#3D2654]">
        <label className="flex items-center gap-2 text-sm font-bold text-white cursor-pointer">
          <input
            type="checkbox"
            checked={emTemporada}
            onChange={(e) => setEmTemporada(e.target.checked)}
            className="w-4 h-4"
          />
          Publier une saison (plusieurs dates, un seul envoi)
        </label>
        {emTemporada && (
          <div className="mt-3 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Cadence</label>
                <select
                  value={cadencia}
                  onChange={(e) => setCadencia(Number(e.target.value) as 7 | 15 | 30)}
                  className="w-full bg-[#1C102B] border border-[#3D2654] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#D4145A]"
                >
                  <option value={7}>Toutes les semaines</option>
                  <option value={15}>Toutes les 2 semaines</option>
                  <option value={30}>Tous les mois</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Nombre de dates</label>
                <input
                  type="number"
                  min={2}
                  max={24}
                  value={numDatas}
                  onChange={(e) =>
                    setNumDatas(Math.max(2, Math.min(24, parseInt(e.target.value) || 2)))
                  }
                  className="w-full bg-[#1C102B] border border-[#3D2654] rounded-lg px-3 py-2 text-white text-sm focus:outline-none focus:border-[#D4145A]"
                />
              </div>
            </div>
            <p className="text-xs text-zinc-500">
              {formData.date_time
                ? `${numDatas} dates, toutes les ${cadencia} jours, à partir de la première date.`
                : 'Choisissez d\'abord la première date ci-dessus.'}
            </p>
          </div>
        )}
      </div>

      {/* Participants */}
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-bold text-white mb-2">Participants minimum</label>
          <input
            type="number"
            name="min_participants"
            value={formData.min_participants}
            onChange={handleChange}
            min={1}
            className="w-full bg-[#1C102B] border border-[#3D2654] rounded-lg px-4 py-2 text-white focus:outline-none focus:border-[#D4145A] transition-colors"
          />
        </div>

        <div>
          <label className="block text-sm font-bold text-white mb-2">Participants maximum</label>
          <input
            type="number"
            name="max_participants"
            value={formData.max_participants}
            onChange={handleChange}
            min={1}
            className="w-full bg-[#1C102B] border border-[#3D2654] rounded-lg px-4 py-2 text-white focus:outline-none focus:border-[#D4145A] transition-colors"
          />
        </div>
      </div>

      {/* Looking For */}
      <div>
        <label className="block text-sm font-bold text-white mb-2">Recherche</label>
        <input
          type="text"
          name="looking_for"
          value={formData.looking_for}
          onChange={handleChange}
          placeholder="Ex: 8 hommes actifs, 18-50 ans"
          className="w-full bg-[#1C102B] border border-[#3D2654] rounded-lg px-4 py-2 text-white placeholder-zinc-500 focus:outline-none focus:border-[#D4145A] transition-colors"
        />
      </div>

      {/* Plan Selection */}
      <div>
        <label className="block text-sm font-bold text-white mb-3">Type d'annonce</label>
        <div className="grid grid-cols-3 gap-3">
          {(Object.entries(EVENT_PLANS) as [EventPlanType, (typeof EVENT_PLANS)['basic']][]).map(
            ([key, plan]) => (
              <label
                key={key}
                className={`p-4 rounded-lg border-2 cursor-pointer transition-all ${
                  planType === key
                    ? 'border-[#D4145A] bg-[#D4145A]/10'
                    : 'border-[#3D2654] bg-[#160B21] hover:border-[#D4145A]/40'
                }`}
              >
                <input
                  type="radio"
                  name="planType"
                  value={key}
                  checked={planType === key}
                  onChange={(e) => setPlanType(e.target.value as EventPlanType)}
                  className="mb-2"
                />
                <div className="font-bold text-white text-sm">{plan.name}</div>
                <div className="text-lg font-bold text-[#D4145A]">€{plan.price}</div>
                <div className="text-xs text-zinc-400">{plan.duration} jours</div>
              </label>
            )
          )}
        </div>
      </div>

      {/* Error */}
      {error && (
        <div className="p-3 bg-red-950/50 border border-red-800/50 rounded-lg text-red-300 text-sm">
          {error}
        </div>
      )}

      {/* Submit */}
      <button
        type="submit"
        disabled={isLoading}
        className="w-full py-3 px-4 bg-gradient-to-r from-[#D4145A] to-[#E86B7A] text-white font-bold rounded-lg hover:opacity-95 disabled:opacity-50 flex items-center justify-center gap-2 transition-all"
      >
        {isLoading ? (
          <>
            <Loader className="w-5 h-5 animate-spin" />
            Traitement...
          </>
        ) : (
          <>
            <Heart className="w-5 h-5" />
            Créer l'annonce (€{EVENT_PLANS[planType].price})
          </>
        )}
      </button>
    </form>
  );
}
