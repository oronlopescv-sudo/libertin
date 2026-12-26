-- 017 — Moderação prévia de anúncios + temporadas (várias datas por anúncio)
--       + coordenadas do criador para «événements près de moi».
-- Decisão do dono 26-12 (lote A, inspirado no keyevent.systeme.io):
--   anúncio criado → fila («pending») → admin publica («published») ou recusa
--   («rejected») → só «published» fica visível ao público.

-- ① Estado de moderação. Todo o material já vivo continua «published».
ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS status VARCHAR(20) DEFAULT 'pending';

-- A coluna nasce em todos os registos: o que já estava no ar fica em linha.
UPDATE public.events SET status = 'published' WHERE status IS NULL;

-- ② Coordenadas aproximadas do criador (cópia no momento da criação) para
--    ordenar «près de moi». Sem PostGIS: distância calculada no servidor.
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION;
ALTER TABLE public.events ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION;

-- ③ Temporada: datas extra do mesmo anúncio (até 24 por envio).
CREATE TABLE IF NOT EXISTS public.event_dates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  date_time TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_event_dates_event
  ON public.event_dates(event_id, date_time);

-- ── RLS de event_dates ──────────────────────────────────────────────────────
ALTER TABLE public.event_dates ENABLE ROW LEVEL SECURITY;

CREATE POLICY xlib_event_dates_select_public ON public.event_dates
  FOR SELECT USING (true);

-- O criador do anúncio é quem alimenta as datas próprias.
CREATE POLICY xlib_event_dates_insert_criador ON public.event_dates
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.events e
      WHERE e.id = event_id AND e.creator_id = (select auth.uid())
    )
  );

-- ── Fechar a leitura de filas não publicadas ────────────────────────────────
-- events é lido publicamente; «pending»/«rejected» passam a ver-se só pelo
-- criador (o público mantém «published»). O serviço/webhook passa sempre
-- (service_role).
DROP POLICY IF EXISTS xlib_events_select_public ON public.events;
CREATE POLICY xlib_events_select_public ON public.events
  FOR SELECT USING (
    status = 'published'
    OR status IS NULL                                       -- material antigo
    OR (select auth.uid()) = creator_id                     -- o próprio criador
  );

-- ── Guardar o status contra escrita do criador ──────────────────────────────
-- O dono da linha não pode publicar-se a si próprio; quem muda status é o
-- service_role (webhook/admin). As restantes colunas continuam editáveis.
CREATE OR REPLACE FUNCTION public.eventos_protege_status()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status
     AND (select auth.role()) <> 'service_role' THEN
    RAISE EXCEPTION 'estado de moderação só muda pela moderação';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_eventos_protege_status ON public.events;
CREATE TRIGGER trg_eventos_protege_status
  BEFORE UPDATE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.eventos_protege_status();
