/**
 * Visão das fotos por classe de membro — paywall real das fotografias
 * (decisão do dono 26-12: «desfoca todas as fotos, só quem paga verá»).
 *
 * Mecânica à prova de contorno, não cosmética:
 *  - as ORIGINAIS passam a viver num balde PRIVADO («photos»): quem paga
 *    recebe URLs ASSINADAS (1 h) geradas pelo servidor, nunca o ficheiro
 *    público que um FREE podia abrir à mão;
 *  - um segundo balde PÚBLICO («photos-preview») guarda só cópias
 *    desfocadas (sharp, blur 30, 420 px, qualidade 55): é a única coisa
 *    que um membro FREE ou um visitante alguma vez recebe — e a URL da
 *    original nem chega ao browser dele.
 *  - a própria foto do espectador fica sempre nítida (dono/criador).
 *
 * As rotas que devolvem fotos usam mapearFotosVisao() aqui; nenhum
 * componente cliente precisa de saber a mecânica.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { createServiceRoleClient, ServiceRoleKeyManquanteError } from '@/lib/supabase';

export const BUCKET_ORIGINAIS = 'photos';
export const BUCKET_PREVIEW = 'photos-preview';

/** Cliente de serviço para tudo o que toca na Storage — null no dev sem
 *  chave (degrada: URLs originais de dev, nunca faltas de 500). */
export function servidorDeFotos(): SupabaseClient | null {
  try {
    return createServiceRoleClient();
  } catch (e) {
    if (e instanceof ServiceRoleKeyManquanteError) return null;
    throw e;
  }
}

/**
 * Extrai o caminho do objecto do URL do Storage (formatos: public URL,
 * URL assinado /object/sign/<balde>/<caminho>?token=…). Fora do balde das
 * originais (dicebear, domínios externos) devolve null — essa foto não é
 * nossa e não se assina nem se desfoca.
 */
export function caminhoNoBaldeOriginais(
  url: string | null | undefined
): string | null {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  const m = url.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/?]+)\/([^?]+?)(?:\?|$)/);
  if (!m || m[1] !== BUCKET_ORIGINAIS) return null;
  try {
    return decodeURIComponent(m[2]);
  } catch {
    return m[2];
  }
}

/** URL ASSINADA da original (1 h). Sem serviço: devolve a própria URL da
 *  DB — só acontece em dev, nunca na produção (onde a chave existe). */
export async function assinaOriginal(
  caminho: string,
  urlOriginal: string
): Promise<string> {
  const servico = servidorDeFotos();
  if (!servico) return urlOriginal;
  try {
    const { data } = await servico.storage.from(BUCKET_ORIGINAIS).createSignedUrl(caminho, 3600);
    return data?.signedUrl ?? urlOriginal;
  } catch {
    // Erro de assinatura: antes de mostrar um URL morto, mostra o original
    // (o balde ainda público). Com o balde privado a 018, uma falha aqui
    // deixa a imagem falhar — preferível a vazar o ficheiro.
    return urlOriginal;
  }
}

/** Cópia desfocada de uma foto nova (chamada no upload + retro-completar).
 *  Recebe os bytes DA original que a rota já tem na mão. Falhar nunca
 *  impede o upload da original — url_preview fica null e a foto aparece
 *  como «invisível a quem não paga» até o retro-completar a gerar. */
export async function geraPreviewFotografia(
  bufferOriginal: Buffer,
  caminhoOrigem: string
): Promise<string | null> {
  try {
    const servico = servidorDeFotos();
    if (!servico) return null;
    const sharp = (await import('sharp')).default;
    const borrada = await sharp(bufferOriginal)
      .rotate()
      .resize({ width: 420, withoutEnlargement: true })
      .blur(30)
      .jpeg({ quality: 55, mozjpeg: true })
      .toBuffer();
    await servico.storage
      .from(BUCKET_PREVIEW)
      .upload(caminhoOrigem, borrada, {
        contentType: 'image/jpeg',
        cacheControl: '3600',
        upsert: true,
      });
    const { data } = servico.storage.from(BUCKET_PREVIEW).getPublicUrl(caminhoOrigem);
    return data?.publicUrl ?? null;
  } catch (erro) {
    console.warn('[foto-visao] preview falhou (original mantém-se):', erro instanceof Error ? erro.message : erro);
    return null;
  }
}

export interface FotoLinha {
  id: string;
  user_id: string;
  url: string;
  is_cover?: boolean;
  display_order?: number;
  url_preview?: string | null;
}

/**
 * Lê linhas de `photos` por SERVIÇO, tolerando a 018 ainda não aplicada
 * (coluna url_preview inexistente → repete sem ela): o site não fica
 * sem fotos entre o Deploy e a cola do SQL.
 */
export async function lerFotosServico(filtros: {
  user_ids?: string[];
  user_id?: string;
  apenasCapa?: boolean;
  ordenadoPorAlbum?: boolean;
}): Promise<FotoLinha[]> {
  const servico = servidorDeFotos();
  if (!servico) return [];
  const correr = async (comPreview: boolean): Promise<FotoLinha[]> => {
    let q = servico
      .from('photos')
      .select(comPreview ? 'id, user_id, url, is_cover, display_order, url_preview' : 'id, user_id, url, is_cover, display_order');
    if (filtros.apenasCapa) q = q.eq('is_cover', true);
    if (filtros.user_id) q = q.eq('user_id', filtros.user_id);
    if (filtros.user_ids && filtros.user_ids.length > 0) q = q.in('user_id', filtros.user_ids);
    if (filtros.ordenadoPorAlbum) q = q.order('display_order', { ascending: true });
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as unknown as FotoLinha[];
  };
  try {
    return await correr(true);
  } catch (e: any) {
    if (/url_preview|column/i.test(String(e?.message ?? ''))) {
      try {
        return await correr(false);
      } catch (e2) {
        console.warn('[foto-visao] leitura de fotos falhou:', e2 instanceof Error ? e2.message : e2);
        return [];
      }
    }
    console.warn('[foto-visao] leitura de fotos falhou:', e instanceof Error ? e.message : e);
    return [];
  }
}

export interface FotoVisao {
  id: string;
  url: string | null;
  isCover: boolean;
  /** true = a URL entregue é a cópia desfocada (espectador sem passe). */
  desfocada: boolean;
}

/**
 * O coração do paywall: devolve a versão que ESTE espectador pode ver.
 *  - premium OU autor da foto → original (assinada se a chave existe);
 *  - caso contrário → a pré-visualização desfocada, ou null (nenhum
 *    componente renderiza nem um recorte da original).
 */
export async function mapearFotosVisao(
  linhas: FotoLinha[],
  espectador: { id: string; premium: boolean }
): Promise<FotoVisao[]> {
  const podeVer = (foto: FotoLinha) =>
    espectador.premium || foto.user_id === espectador.id;

  const assinadas = new Map<string, string>();
  const paraAssinar = linhas.filter((f) => podeVer(f) && caminhoNoBaldeOriginais(f.url));
  if (paraAssinar.length > 0) {
    const servico = servidorDeFotos();
    if (servico) {
      await Promise.all(
        paraAssinar.map(async (f) => {
          const caminho = caminhoNoBaldeOriginais(f.url)!;
          try {
            const { data } = await servico.storage
              .from(BUCKET_ORIGINAIS)
              .createSignedUrl(caminho, 3600);
            if (data?.signedUrl) assinadas.set(f.url, data.signedUrl);
          } catch {
            /* deixa a URL da DB (dev) — com o balde privado simplesmente
               falha a imagem em vez de vazar nada */
          }
        })
      );
    }
  }

  return linhas.map((f) => {
    if (podeVer(f)) {
      const caminho = caminhoNoBaldeOriginais(f.url);
      const url = caminho ? assinadas.get(f.url) ?? f.url : f.url;
      return { id: f.id, url, isCover: !!f.is_cover, desfocada: false };
    }
    return {
      id: f.id,
      url: f.url_preview ?? null,
      isCover: !!f.is_cover,
      desfocada: true,
    };
  });
}
