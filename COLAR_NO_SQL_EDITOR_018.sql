-- 018 — PAYWALL REAL DAS FOTOS (decisão do dono 26-12):
--       «desfoca todas as fotos — só quem paga verá»
--
-- ① Ordem de colar: APÓS o Deploy do código novo (o antigo entrega URLs
--   públicas: fechar o balde antes do Deploy deixa imagens mortas).
-- ② Depois de colar, corre /root/scripts/xli-preview-desfocar.mjs para
--   gerar as cópias desfocadas das fotos que já existem (sementes/reais).

-- ① Coluna da pré-visualização desfocada (nula = ainda sem cópia).
ALTER TABLE public.photos ADD COLUMN IF NOT EXISTS url_preview TEXT;

-- ② Balde PÚBLICO das pré-visualizações: só borres lá vivem, sem privacidade.
INSERT INTO storage.buckets (id, name, public)
VALUES ('photos-preview', 'photos-preview', true)
ON CONFLICT (id) DO UPDATE SET public = true;

DROP POLICY IF EXISTS photos_preview_read ON storage.objects;
CREATE POLICY photos_preview_read ON storage.objects
  FOR SELECT USING (bucket_id = 'photos-preview');

-- ③ A balde das ORIGINAIS fecha (era público desde 30-09 — era o buraco
--   que um FREE podia abrir à mão). Quem paga passa a receber URLs
--   assinadas geradas pelo servidor; uploads continuam a funcionar
--   (service) e o dono do ficheiro mantém leitura/escrita pela pasta dele.
UPDATE storage.buckets SET public = false WHERE id = 'photos';

DROP POLICY IF EXISTS photos_public_read ON storage.objects;

DROP POLICY IF EXISTS photos_owner_read ON storage.objects;
CREATE POLICY photos_owner_read ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'photos'
    AND (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- ④ A TABELA photos fecha a leitura directa (a URL original sem paywall
--   saía daqui por REST com a chave anónima ou qualquer membro).
--   As rotas da app leem por serviço; o dono da foto mantém a leitura
--   própria (GET /api/photos via retomada).
DROP POLICY IF EXISTS xlib_photos_select_public ON public.photos;
CREATE POLICY xlib_photos_select_propria ON public.photos
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);
