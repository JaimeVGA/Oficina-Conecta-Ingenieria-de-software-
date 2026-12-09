-- ============================================================================
-- OFICINA CONECTA — MIGRACIÓN 0005: VISIBILIDAD DE TAREAS DE SOLO LECTURA ENTRE SEDES
-- Permite que cualquier usuario autenticado consulte sedes y tareas de las demás
-- sucursales en modo observación. Todas las escrituras permanecen revocadas en RLS
-- y protegidas por RPCs (0003_funciones_rpc.sql) con validación de sede_id y responsable_id.
-- ============================================================================

DROP POLICY IF EXISTS pol_sedes_select ON public.sedes;
CREATE POLICY pol_sedes_select ON public.sedes FOR SELECT TO authenticated
USING (TRUE);

DROP POLICY IF EXISTS pol_tareas_select ON public.tareas;
CREATE POLICY pol_tareas_select ON public.tareas FOR SELECT TO authenticated
USING (TRUE);
