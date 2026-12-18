'use client';

/**
 * Avatar de iniciais — substitui a «foto fake» universal: um membro SEM foto
 * já não mostra a mesma imagem genérica para toda a gente (que lia-se como
 * «foto impostada pelo site»), mostra as INICIAIS dele, cor determinística
 * pelo username. Nenhuma rede externa, nenhum ficheiro: CSS puro.
 */

const CORES: [string, string][] = [
  ['#D4145A', '#E86B7A'],
  ['#8B5CF6', '#A78BFA'],
  ['#0EA5E9', '#38BDF8'],
  ['#E8590C', '#FAA23C'],
  ['#10B981', '#34D399'],
  ['#EC4899', '#F472B6'],
  ['#6366F1', '#818CF8'],
];

function coresDe(seed: string): [string, string] {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return CORES[h % CORES.length];
}

export function AvatarIniciais({
  nome,
  className,
  fontSize,
}: {
  nome?: string | null;
  className?: string;
  /** ex.: 'text-[10px]' — o tamanho segue o avatar (default text-xs). */
  fontSize?: string;
}) {
  const letra = (nome?.trim()?.[0] ?? '·').toUpperCase();
  const [a, b] = coresDe(nome || '·');
  return (
    <div
      aria-hidden
      style={{ background: `linear-gradient(135deg, ${a}, ${b})` }}
      className={`flex items-center justify-center rounded-full text-white font-bold select-none ${fontSize ?? 'text-xs'} ${className ?? ''}`}
    >
      {letra}
    </div>
  );
}
