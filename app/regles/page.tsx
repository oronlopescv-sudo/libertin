import Link from 'next/link';

export const metadata = {
  title: 'Règles de la communauté — xlibertine',
  description:
    "La charte du site : consentement explicite, discrétion absolue, respect des règles des lieux — ce qui fait de xlibertine un espace sûr pour les membres.",
};

/**
 * Charte de la communauté (lote A, inspiração keyevent) — página estática
 * sem sessão. O texto é o compromisso do site com o que ninguém negociável:
 * consentimento, discrição, respeito.
 */
export default function ReglesPage() {
  return (
    <div className="min-h-screen bg-gradient-to-br from-[#12091A] to-[#1C102B] text-white">
      <main className="max-w-3xl mx-auto px-4 py-16 space-y-10">
        <header className="space-y-3">
          <h1 className="text-4xl font-bold">Les règles de la communauté</h1>
          <p className="text-zinc-400 text-lg">
            Ce que tout le monde accepte en entrant. Ce n&apos;est pas une
            formalité : c&apos;est le fonctionnement du site et des soirées.
          </p>
        </header>

        <section className="bg-[#1C102B] border border-[#2C1B3D] rounded-2xl p-6 space-y-3">
          <h2 className="text-2xl font-bold text-[#E86B7A]">1 · Le consentement, toujours</h2>
          <p className="text-zinc-300">
            Un «&nbsp;non&nbsp;», une hésitation ou un silence veut dire&nbsp;:
            non. On ne presse personne, on ne négocie pas un refus.
            L&apos;accord se fait avant, à voix haute, et se retire quand on
            veut — à tout moment, sans justification.
          </p>
        </section>

        <section className="bg-[#1C102B] border border-[#2C1B3D] rounded-2xl p-6 space-y-3">
          <h2 className="text-2xl font-bold text-[#E86B7A]">2 · La discrétion absolue</h2>
          <p className="text-zinc-300">
            Pas de photos ni de vidéos sans l&apos;accord de tout le monde dans
            le cadre. Ce qui se passe dans une soirée reste dans la soirée. En
            ligne&nbsp;: pas de capture des albums privés, pas de
            partage des profils hors du site, pas de divulgation de l&apos;identité
            réelle d&apos;un membre.
          </p>
        </section>

        <section className="bg-[#1C102B] border border-[#2C1B3D] rounded-2xl p-6 space-y-3">
          <h2 className="text-2xl font-bold text-[#E86B7A]">3 · Le respect des lieux et des organisateurs</h2>
          <p className="text-zinc-300">
            Chaque lieu a ses règles (vestiaire, alcool, pièces fermées)&nbsp;:
            on les suit même quand celles du site sont plus larges. On prévient
            l&apos;organisateur quand on ne peut pas venir — un absent
            prévenu n&apos;est pas un absent.
          </p>
        </section>

        <section className="bg-[#1C102B] border border-[#2C1B3D] rounded-2xl p-6 space-y-3">
          <h2 className="text-2xl font-bold text-[#E86B7A]">4 · Le vrai age gate&nbsp;: 18+</h2>
          <p className="text-zinc-300">
            Le site et les soirées annoncées sont réservés aux majeurs. La
            vérification des profils existe pour ça — mensonge sur l&apos;âge
            = bannissement immédiat.
          </p>
        </section>

        <section className="bg-[#1C102B] border border-[#2C1B3D] rounded-2xl p-6 space-y-3">
          <h2 className="text-2xl font-bold text-[#E86B7A]">5 · Signaler, c&apos;est aider</h2>
          <p className="text-zinc-300">
            Chaque profil et chaque message peut être signalé&nbsp;; les
            signalements sont traités par la modération. Personne n&apos;est
            pénalisé par un signalement en bonne foi — c&apos;est comme ça que
            le site reste sain.
          </p>
        </section>

        <p className="text-sm text-zinc-500 pt-4">
          Envie d&apos;aller plus loin&nbsp;? Lisez aussi nos {' '}
          <Link href="/conditions-generales" className="text-[#E86B7A] hover:underline">
            conditions générales
          </Link>{' '}
          et notre{' '}
          <Link href="/politique-confidentialite" className="text-[#E86B7A] hover:underline">
            politique de confidentialité
          </Link>.
        </p>
      </main>
    </div>
  );
}
