'use client';

import React, { useEffect, useState } from 'react';
import { fetchResilient } from '@/lib/fetch-resilient';
import { Navbar } from '@/components/navbar';
import Link from 'next/link';
import { Lock, Heart, MessageSquare, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/context/auth-context';
import { useRouter } from 'next/navigation';
import { AvatarIniciais } from '@/components/avatar-iniciais';
import { CITIES, COUNTRIES } from '@/lib/geo';

interface Profile {
  id: string;
  username: string;
  age: number;
  gender: string;
  sexualOrientation: string;
  location: string;
  isVerified?: boolean;
  coverPhoto?: string | null;
}

const ORIENTATION_LABELS: Record<string, string> = {
  hetero: 'Hétérosexuel(le)',
  homo: 'Homosexuel(le)',
  bi: 'Bisexuel(le)',
  libertin: 'Libertin(e)',
};

export default function Decouvrir() {
  // Utilisateur connecté depuis le contexte d'authentification (Supabase Auth).
  // L'ancienne version décodait `localStorage.auth_token` (base64 + Buffer) :
  // jeton mort, jamais écrit par la nouvelle auth, et Buffer indéfini dans le
  // navigateur — la page voyait toujours un visiteur, même connecté.
  const { user, isLoading: authLoading } = useAuth();
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const router = useRouter();
  const [messageEnCours, setMessageEnCours] = useState<string | null>(null);

  const handleOpenMessage = async (profileId: string) => {
    setMessageEnCours(profileId);
    try {
      const res = await fetchResilient('/api/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetUserId: profileId }),
      });
      const data = await res.json();

      if (res.ok && data.groupId) {
        router.push(`/chat/${data.groupId}`);
        return;
      }
      if (data.premiumRequired) {
        router.push('/abonnements');
        return;
      }
      if (res.status === 401) {
        router.push('/login');
        return;
      }
      setError(data.error ?? "Impossible d'ouvrir la conversation");
    } catch {
      setError('Erreur réseau. Vérifiez votre connexion et réessayez.');
    } finally {
      setMessageEnCours(null);
    }
  };
  const [likedUsers, setLikedUsers] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  
  // Filtres
  const [location, setLocation] = useState('');
  const [ageMin, setAgeMin] = useState(18);
  const [ageMax, setAgeMax] = useState(60);
  const [gender, setGender] = useState('');
  const [orientation, setOrientation] = useState('');
  const [page, setPage] = useState(1);
  // Total de páginas devolvido pela API: sem isto, "Suivant" permitia paginar
  // indefinidamente para além da última página (grelhas vazias).
  const [totalPages, setTotalPages] = useState(1);

  useEffect(() => {
    const loadData = async () => {
      try {
        // La consultation des profils est ouverte à tout membre connecté.
        // Seuls le like et l'envoi de messages sont réservés au Premium
        // (vérifié côté serveur dans les routes /api/likes et /api/conversations).
        if (user) {
          const params = new URLSearchParams();
          if (location) params.append('location', location);
          if (ageMin) params.append('ageMin', String(ageMin));
          if (ageMax) params.append('ageMax', String(ageMax));
          if (gender) params.append('gender', gender);
          if (orientation) params.append('sexualOrientation', orientation);
          params.append('page', String(page));

          const res = await fetchResilient(`/api/discovery?${params.toString()}`);
          const data = await res.json();
          if (res.ok) {
            setProfiles(data.profiles);
            setTotalPages(Math.max(1, data.pagination?.pages ?? 1));
          }

          // Charger mes likes
          const likesRes = await fetchResilient('/api/likes');
          const likesData = await likesRes.json();
          if (likesRes.ok) {
            setLikedUsers(new Set(likesData.likes));
          }
        }
      } catch (error) {
        console.error('Error loading data:', error);
      } finally {
        setLoading(false);
      }
    };

    loadData();
  }, [user, location, ageMin, ageMax, gender, orientation, page]);

  if (loading || authLoading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-[#12091A] to-[#1C102B]">
        <Navbar />
        <div className="flex items-center justify-center min-h-[80vh] text-white">
          Chargement...
        </div>
      </div>
    );
  }

  // Tous les utilisateurs authentifiés peuvent voir les profils.
  // La règle Premium s'applique uniquement à l'envoi de messages.
  if (!user) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-[#12091A] to-[#1C102B]">
        <Navbar />
        <div className="flex items-center justify-center min-h-[80vh] px-4">
          <div className="max-w-md text-center space-y-6">
            <div className="w-20 h-20 bg-[#D4145A]/20 rounded-full flex items-center justify-center mx-auto">
              <Lock className="w-10 h-10 text-[#D4145A]" />
            </div>
            <div>
              <h1 className="text-3xl font-bold text-white mb-2">Découvrir les profils</h1>
              <p className="text-zinc-400 mb-6">
                Les profils de la communauté sont réservés aux membres inscrits
                — discrétion oblige.
              </p>
            </div>
            <div className="space-y-3">
              <Link
                href="/register"
                className="block py-3 px-6 bg-gradient-to-r from-[#D4145A] to-[#E86B7A] rounded-lg font-semibold text-white hover:opacity-90 transition"
              >
                Créer mon compte gratuit
              </Link>
              <Link
                href="/login"
                className="block py-3 px-6 bg-[#2C1B3D] rounded-lg font-semibold text-white hover:bg-[#3C2B4D] transition"
              >
                Se connecter
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const handleLike = async (profileId: string) => {
    const res = await fetchResilient('/api/likes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ likedUserId: profileId }),
    });
    const data = await res.json().catch(() => ({}));

    if (res.ok) {
      if (data.liked) {
        setLikedUsers(new Set([...likedUsers, profileId]));
      } else {
        const newLiked = new Set(likedUsers);
        newLiked.delete(profileId);
        setLikedUsers(newLiked);
      }
      return;
    }
    if (data.premiumRequired) {
      router.push('/abonnements');
      return;
    }
    if (res.status === 401) {
      router.push('/login');
      return;
    }
    setError(data.error ?? 'Erreur lors du like');
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#12091A] to-[#1C102B]">
      <Navbar />

      <div className="max-w-6xl mx-auto px-4 py-8">
        <h1 className="text-4xl font-bold text-white mb-8">Découvrir les profils</h1>

        {error && (
          <div className="p-3 rounded-xl bg-rose-950/80 border border-rose-800/40 text-rose-300 text-sm mb-6">
            {error}
          </div>
        )}

        {/* Filtres */}
        <div className="bg-[#1C102B] rounded-lg p-6 border border-[#2C1B3D] mb-8">
          <h2 className="text-lg font-semibold text-white mb-4">Filtres</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {/* Localisation */}
            <div>
              <label className="text-sm text-zinc-400">Localisation</label>
              <select
                value={location}
                onChange={(e) => { setLocation(e.target.value); setPage(1); }}
                className="w-full mt-1 px-3 py-2 bg-[#2C1B3D] border border-[#3C2B4D] rounded-lg text-white focus:outline-none focus:border-[#D4145A]"
              >
                <option value="">Toutes les villes</option>
                {COUNTRIES.filter((c) => c.code !== 'ALL').map((c) => (
                  <optgroup key={c.code} label={`${c.flag} ${c.name}`}>
                    {Object.values(CITIES)
                      .filter((ci) => ci.country === c.name)
                      .sort((a, b) => a.name.localeCompare(b.name))
                      .map((ci) => (
                        <option key={ci.name} value={ci.name}>
                          {ci.name}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </div>

            {/* Âge Min */}
            <div>
              <label className="text-sm text-zinc-400">Âge Min: {ageMin}</label>
              <input
                type="range"
                min="18"
                max="99"
                value={ageMin}
                onChange={(e) => { setAgeMin(parseInt(e.target.value)); setPage(1); }}
                className="w-full mt-1"
              />
            </div>

            {/* Âge Max */}
            <div>
              <label className="text-sm text-zinc-400">Âge Max: {ageMax}</label>
              <input
                type="range"
                min="18"
                max="99"
                value={ageMax}
                onChange={(e) => { setAgeMax(parseInt(e.target.value)); setPage(1); }}
                className="w-full mt-1"
              />
            </div>

            {/* Genre */}
            <div>
              <label className="text-sm text-zinc-400">Genre</label>
              <select
                value={gender}
                onChange={(e) => { setGender(e.target.value); setPage(1); }}
                className="w-full mt-1 px-3 py-2 bg-[#2C1B3D] border border-[#3C2B4D] rounded-lg text-white focus:outline-none focus:border-[#D4145A]"
              >
                <option value="">Tous</option>
                <option value="femme">Femme</option>
                <option value="homme">Homme</option>
                <option value="couple">Couple</option>
              </select>
            </div>

            {/* Orientation */}
            <div>
              <label className="text-sm text-zinc-400">Orientation</label>
              <select
                value={orientation}
                onChange={(e) => { setOrientation(e.target.value); setPage(1); }}
                className="w-full mt-1 px-3 py-2 bg-[#2C1B3D] border border-[#3C2B4D] rounded-lg text-white focus:outline-none focus:border-[#D4145A]"
              >
                <option value="">Toutes</option>
                <option value="hetero">Hétérosexuel(le)</option>
                <option value="homo">Homosexuel(le)</option>
                <option value="bi">Bisexuel(le)</option>
                <option value="libertin">Libertin(e)</option>
              </select>
            </div>
          </div>
        </div>

        {/* Profils */}
        {profiles.length === 0 ? (
          <div className="text-center text-zinc-400 py-12">
            Aucun profil ne correspond à ces critères
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {profiles.map((profile) => (
              <div
                key={profile.id}
                className="bg-[#1C102B] rounded-lg border border-[#2C1B3D] overflow-hidden hover:border-[#D4145A] transition"
              >
                <Link href={`/profil/${profile.id}`} className="block relative">
                  <div className="h-48 bg-gradient-to-br from-[#D4145A]/20 to-[#E86B7A]/20 overflow-hidden">
                    {profile.coverPhoto ? (
                      <img
                        src={profile.coverPhoto}
                        alt={profile.username}
                        className="w-full h-full object-cover"
                        loading="lazy"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center gap-2">
                        <AvatarIniciais
                          nome={profile.username}
                          className="w-16 h-16 border-2 border-white/20"
                          fontSize="text-2xl"
                        />
                        <span className="text-zinc-500 text-xs">Aucune photo</span>
                      </div>
                    )}
                  </div>
                  {profile.isVerified && (
                    <span
                      className="absolute top-2 right-2 bg-emerald-500/90 rounded-full p-1 shadow-md"
                      title="Profil vérifié"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-white" />
                    </span>
                  )}
                </Link>

                <div className="p-4">
                  <div className="flex items-start justify-between mb-2">
                    <Link href={`/profil/${profile.id}`} className="block">
                      <h3 className="text-lg font-bold text-white hover:text-[#E86B7A] transition flex items-center gap-1">
                        {profile.username}
                        {profile.isVerified && <ShieldCheck className="w-4 h-4 text-emerald-400" />}
                      </h3>
                      <p className="text-sm text-zinc-400">{profile.age} ans • {profile.location}</p>
                    </Link>
                  </div>

                  <div className="flex gap-2 mb-4 flex-wrap">
                    <span className="text-xs bg-[#D4145A]/20 text-[#D4145A] px-2 py-1 rounded">
                      {profile.gender === 'femme' ? '♀️ Femme' : profile.gender === 'homme' ? '♂️ Homme' : '💞 Couple'}
                    </span>
                    <span className="text-xs bg-[#2C1B3D] text-zinc-400 px-2 py-1 rounded">
                      {ORIENTATION_LABELS[profile.sexualOrientation] ?? profile.sexualOrientation}
                    </span>
                  </div>

                  <div className="flex gap-2">
                    <button
                      onClick={() => handleLike(profile.id)}
                      className={`flex-1 py-2 rounded-lg font-semibold transition flex items-center justify-center gap-2 ${
                        likedUsers.has(profile.id)
                          ? 'bg-[#D4145A] text-white'
                          : 'bg-[#2C1B3D] text-white hover:bg-[#3C2B4D]'
                      }`}
                    >
                      <Heart className={`w-4 h-4 ${likedUsers.has(profile.id) ? 'fill-current' : ''}`} />
                      {likedUsers.has(profile.id) ? 'Liké' : 'Liker'}
                    </button>
                    <button
                      onClick={() => handleOpenMessage(profile.id)}
                      disabled={messageEnCours === profile.id}
                      className="flex-1 py-2 rounded-lg font-semibold bg-gradient-to-r from-[#D4145A] to-[#E86B7A] text-white hover:opacity-90 transition flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      <MessageSquare className="w-4 h-4" />
                      {messageEnCours === profile.id ? '...' : 'Message'}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Paginaction */}
        {profiles.length > 0 && (
          <div className="flex justify-center gap-2 mt-8">
            <button
              onClick={() => setPage(Math.max(1, page - 1))}
              disabled={page === 1}
              className="px-4 py-2 bg-[#2C1B3D] rounded-lg text-white disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Précédent
            </button>
            <span className="px-4 py-2 text-white">Page {page}</span>
            <button
              onClick={() => setPage(page + 1)}
              disabled={page >= totalPages}
              className="px-4 py-2 bg-[#2C1B3D] rounded-lg text-white hover:bg-[#3C2B4D] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Suivant
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
