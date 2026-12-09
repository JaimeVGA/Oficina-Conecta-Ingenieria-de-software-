import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
  isSupabaseServerConfigured,
} from '@/lib/supabase/server';
import { getLocalEngine } from '@/lib/backend/localEngine';
import { buildErrorResult, normalizeRpcResponse } from '@/lib/errors/mapRpcError';
import { isDemoToolsEnabled } from '@/lib/security/validation';
import type {
  ApiResult,
  BitacoraEnriquecida,
  CorreoSimulado,
  Departamento,
  Dictamen,
  DocumentoConVersiones,
  EstadoTarea,
  MetricaSede,
  PerfilUsuario,
  Proyecto,
  Sede,
  SedeId,
  SolicitudEnriquecida,
  TareaEnriquecida,
  TipoSolicitud,
} from '@/lib/supabase/types';

export const LOCAL_SESSION_COOKIE = 'oc_local_session';
const PROD_EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');
const LOCAL_SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000;

function getSessionSecret(): string {
  if (process.env.LOCAL_SESSION_SECRET && process.env.LOCAL_SESSION_SECRET.trim().length > 0) {
    return process.env.LOCAL_SESSION_SECRET;
  }
  return process.env.NODE_ENV === 'production'
    ? PROD_EPHEMERAL_SECRET
    : 'oficina-conecta-502a-equipo1-local-secret';
}

export function signLocalSessionToken(userId: string): string {
  const payload = Buffer.from(JSON.stringify({ sub: userId, iat: Date.now() })).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyLocalSessionToken(token: string | undefined): string | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  try {
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      sub?: string;
      iat?: number;
    };
    if (typeof decoded.sub !== 'string' || typeof decoded.iat !== 'number') return null;
    if (Date.now() - decoded.iat > LOCAL_SESSION_MAX_AGE_MS) return null;
    return decoded.sub;
  } catch {
    return null;
  }
}

export function getBackendMode(): 'supabase' | 'local' {
  return isSupabaseServerConfigured() ? 'supabase' : 'local';
}

export async function getCurrentActor(): Promise<PerfilUsuario | null> {
  if (getBackendMode() === 'supabase') {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return null;
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return null;
    const { data: perfil } = await supabase
      .from('perfiles_usuario')
      .select('*')
      .eq('id', user.id)
      .eq('activo', true)
      .maybeSingle();
    return (perfil as PerfilUsuario | null) ?? null;
  }

  const cookieStore = await cookies();
  const token = cookieStore.get(LOCAL_SESSION_COOKIE)?.value;
  const userId = verifyLocalSessionToken(token);
  if (!userId) return null;
  return getLocalEngine().getPerfilById(userId);
}

export async function loginWithEmailPassword(
  email: string,
  password: string,
  responseObj?: { cookies: { set: (...args: any[]) => any } }
): Promise<{ ok: true; perfil: PerfilUsuario; localToken?: string } | { ok: false; message: string }> {
  if (getBackendMode() === 'supabase') {
    const supabase = await createSupabaseServerClient(responseObj);
    if (!supabase) return { ok: false, message: 'Cliente Supabase no disponible.' };
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || !data.user) {
      console.error('[adapter:login] Error signInWithPassword:', error);
      return { ok: false, message: 'Credenciales inválidas. Verifique su correo y contraseña.' };
    }
    const { data: perfil, error: perfilErr } = await supabase
      .from('perfiles_usuario')
      .select('*')
      .eq('id', data.user.id)
      .eq('activo', true)
      .maybeSingle();
    if (perfilErr) {
      console.error('[adapter:login] Error consultando perfiles_usuario:', perfilErr);
      return { ok: false, message: 'Error interno al verificar el perfil de usuario.' };
    }
    if (!perfil) {
      await supabase.auth.signOut({ scope: 'local' });
      return { ok: false, message: 'Su cuenta no tiene un perfil operativo activo.' };
    }
    return { ok: true, perfil: perfil as PerfilUsuario };
  }

  const perfil = getLocalEngine().authenticate(email, password);
  if (!perfil) {
    return { ok: false, message: 'Credenciales inválidas. Verifique su correo y contraseña.' };
  }
  return { ok: true, perfil, localToken: signLocalSessionToken(perfil.id) };
}

export async function logoutSession(responseObj?: {
  cookies: { set: (...args: any[]) => any };
}): Promise<void> {
  if (getBackendMode() === 'supabase') {
    const supabase = await createSupabaseServerClient(responseObj);
    if (supabase) {
      await supabase.auth.signOut({ scope: 'local' });
    }
  }
}

export async function getCatalogos(actor: PerfilUsuario): Promise<{
  sedes: Sede[];
  departamentos: Departamento[];
  usuarios: PerfilUsuario[];
}> {
  if (getBackendMode() === 'supabase') {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return { sedes: [], departamentos: [], usuarios: [] };
    const sedesClient = createSupabaseAdminClient() ?? supabase;
    const [sedesRes, deptosRes, usersRes] = await Promise.all([
      sedesClient.from('sedes').select('*').order('id'),
      supabase.from('departamentos').select('*').order('nombre'),
      supabase.from('perfiles_usuario').select('*').eq('activo', true).order('nombre_completo'),
    ]);
    if (sedesRes.error) console.error('[adapter:getCatalogos:sedes]', sedesRes.error);
    if (deptosRes.error) console.error('[adapter:getCatalogos:departamentos]', deptosRes.error);
    if (usersRes.error) console.error('[adapter:getCatalogos:usuarios]', usersRes.error);
    return {
      sedes: (sedesRes.data ?? []) as Sede[],
      departamentos: (deptosRes.data ?? []) as Departamento[],
      usuarios: (usersRes.data ?? []) as PerfilUsuario[],
    };
  }
  return getLocalEngine().getCatalogos(actor);
}

export async function listProyectos(actor: PerfilUsuario): Promise<Proyecto[]> {
  if (getBackendMode() === 'supabase') {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return [];
    const { data, error } = await supabase.from('proyectos').select('*').order('creado_en', { ascending: false });
    if (error) console.error('[adapter:listProyectos]', error);
    return (data ?? []) as Proyecto[];
  }
  return getLocalEngine().listProyectos(actor);
}

export async function crearDepartamento(actor: PerfilUsuario, nombre: string): Promise<ApiResult> {
  if (getBackendMode() === 'supabase') {
    if (actor.rol !== 'GS' || !actor.sede_id) {
      return buildErrorResult('ERR-001', 'Solo la Gerencia de Sede puede crear departamentos en su sede.', 403);
    }
    const clean = nombre.trim();
    if (!clean) return buildErrorResult('ERR-002', 'El nombre del departamento es obligatorio.', 422);
    const supabase = createSupabaseAdminClient() ?? (await createSupabaseServerClient());
    if (!supabase) return buildErrorResult('ERR-005', 'Cliente Supabase no disponible.', 500);
    const { data, error } = await supabase
      .from('departamentos')
      .insert({ sede_id: actor.sede_id, nombre: clean })
      .select()
      .single();
    if (error) {
      console.error('[adapter:crearDepartamento]', error);
      if (error.code === '23505') {
        return buildErrorResult('ERR-004', 'Ya existe un departamento con ese nombre en su sede.', 409);
      }
      return buildErrorResult('ERR-005', 'No fue posible registrar el departamento en la sede.', 500);
    }
    return { ok: true, http_status: 201, data: { departamento: data } };
  }
  return getLocalEngine().crearDepartamento(actor, nombre);
}

export async function crearProyecto(
  actor: PerfilUsuario,
  input: { departamento_id: string; nombre: string; descripcion: string; fecha_fin_proyecto: string; sede_id?: string }
): Promise<ApiResult> {
  if (getBackendMode() === 'supabase') {
    if (actor.rol !== 'GS' || !actor.sede_id) {
      return buildErrorResult('ERR-001', 'Solo la Gerencia de Sede puede crear proyectos en su sede.', 403);
    }
    if (input.sede_id && input.sede_id !== actor.sede_id) {
      return buildErrorResult('ERR-001', 'Acceso denegado: no puede crear proyectos en otra sede.', 403);
    }
    const cleanNombre = (input.nombre ?? '').trim();
    const cleanDescripcion = (input.descripcion ?? '').trim();
    const cleanFechaFin = (input.fecha_fin_proyecto ?? '').trim();
    if (!cleanNombre || !input.departamento_id || !cleanFechaFin) {
      return buildErrorResult('ERR-002', 'Nombre, departamento y fecha de fin del proyecto son obligatorios.', 422);
    }
    const supabase = createSupabaseAdminClient() ?? (await createSupabaseServerClient());
    if (!supabase) return buildErrorResult('ERR-005', 'Cliente Supabase no disponible.', 500);

    const { data: depto, error: deptoError } = await supabase
      .from('departamentos')
      .select('id, sede_id')
      .eq('id', input.departamento_id)
      .maybeSingle();
    if (deptoError) {
      console.error('[adapter:crearProyecto:deptoCheck]', deptoError);
      return buildErrorResult('ERR-005', 'No fue posible validar el departamento seleccionado.', 500);
    }
    if (!depto || depto.sede_id !== actor.sede_id) {
      return buildErrorResult('ERR-001', 'Acceso denegado: el departamento no pertenece a su sede.', 403);
    }

    const { data, error } = await supabase
      .from('proyectos')
      .insert({
        sede_id: actor.sede_id,
        departamento_id: input.departamento_id,
        nombre: cleanNombre,
        descripcion: cleanDescripcion,
        fecha_fin_proyecto: cleanFechaFin,
        creado_por: actor.id,
      })
      .select()
      .single();
    if (error) {
      console.error('[adapter:crearProyecto]', error);
      return buildErrorResult('ERR-005', 'No fue posible crear el proyecto en la sede actual.', 500);
    }
    return { ok: true, http_status: 201, data: { proyecto: data } };
  }
  return getLocalEngine().crearProyecto(actor, input);
}

export async function listTareas(actor: PerfilUsuario): Promise<TareaEnriquecida[]> {
  if (getBackendMode() === 'supabase') {
    const supabase = createSupabaseAdminClient() ?? (await createSupabaseServerClient());
    if (!supabase) return [];
    const { data, error } = await supabase
      .from('tareas')
      .select(
        `*,
        sedes(nombre),
        proyectos(nombre, fecha_fin_proyecto),
        departamentos(nombre),
        perfiles_usuario!fk_tarea_responsable_sede(nombre_completo, correo)`
      )
      .order('fecha_limite', { ascending: true });
    if (error) console.error('[adapter:listTareas]', error);
    return (data ?? []).map((row: Record<string, unknown>) => {
      const s = row.sedes as { nombre?: string } | null;
      const p = row.proyectos as { nombre?: string; fecha_fin_proyecto?: string } | null;
      const d = row.departamentos as { nombre?: string } | null;
      const u = row.perfiles_usuario as { nombre_completo?: string; correo?: string } | null;
      return {
        ...(row as unknown as TareaEnriquecida),
        sede_nombre: s?.nombre ?? String(row.sede_id),
        proyecto_nombre: p?.nombre ?? '',
        proyecto_fecha_fin: p?.fecha_fin_proyecto ?? '',
        departamento_nombre: d?.nombre ?? '',
        responsable_nombre: u?.nombre_completo ?? '',
        responsable_correo: u?.correo ?? '',
      };
    });
  }
  return getLocalEngine().listTareas(actor);
}

export async function getTareaById(actor: PerfilUsuario, tareaId: string): Promise<TareaEnriquecida | null> {
  const all = await listTareas(actor);
  return all.find((t) => t.id === tareaId) ?? null;
}

export async function crearTarea(
  actor: PerfilUsuario,
  input: {
    proyecto_id: string;
    departamento_id: string;
    responsable_id: string;
    titulo: string;
    alcance: string;
    fecha_limite: string;
    ahora_referencia?: string;
  }
): Promise<ApiResult> {
  if (getBackendMode() === 'supabase') {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return buildErrorResult('ERR-005', 'Cliente Supabase no disponible.', 500);
    const { data, error } = await supabase.rpc('crear_tarea', {
      p_proyecto_id: input.proyecto_id,
      p_departamento_id: input.departamento_id,
      p_responsable_id: input.responsable_id,
      p_titulo: input.titulo,
      p_alcance: input.alcance,
      p_fecha_limite: input.fecha_limite,
    });
    if (error) {
      console.error('[adapter:crearTarea]', error);
      return buildErrorResult('ERR-005', 'Error al procesar la creación de la tarea.', 500);
    }
    return normalizeRpcResponse(data);
  }
  return getLocalEngine().crearTarea(actor, input);
}

export async function actualizarAvanceTarea(
  actor: PerfilUsuario,
  tareaId: string,
  estado: EstadoTarea,
  porcentajeAvance: number
): Promise<ApiResult> {
  if (getBackendMode() === 'supabase') {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return buildErrorResult('ERR-005', 'Cliente Supabase no disponible.', 500);
    const { data, error } = await supabase.rpc('actualizar_avance_tarea', {
      p_tarea_id: tareaId,
      p_estado: estado,
      p_porcentaje_avance: porcentajeAvance,
    });
    if (error) {
      console.error('[adapter:actualizarAvanceTarea]', error);
      return buildErrorResult('ERR-005', 'Error al actualizar el avance de la tarea.', 500);
    }
    return normalizeRpcResponse(data);
  }
  return getLocalEngine().actualizarAvanceTarea(actor, tareaId, estado, porcentajeAvance);
}

export async function actualizarTareaGerencia(
  actor: PerfilUsuario,
  tareaId: string,
  input: {
    titulo?: string;
    fecha_limite?: string;
    estado?: EstadoTarea;
    motivo_cambio?: string;
    diferir_invalidacion_cp004?: boolean;
  }
): Promise<ApiResult> {
  if (getBackendMode() === 'supabase') {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return buildErrorResult('ERR-005', 'Cliente Supabase no disponible.', 500);
    const { data, error } = await supabase.rpc('actualizar_tarea_gerencia', {
      p_tarea_id: tareaId,
      p_titulo: input.titulo ?? null,
      p_fecha_limite: input.fecha_limite ?? null,
      p_estado: input.estado ?? null,
      p_motivo_cambio: input.motivo_cambio ?? null,
      p_diferir_invalidacion_cp004: Boolean(input.diferir_invalidacion_cp004 && isDemoToolsEnabled()),
    });
    if (error) {
      console.error('[adapter:actualizarTareaGerencia]', error);
      return buildErrorResult('ERR-005', 'Error al actualizar la tarea en el servidor.', 500);
    }
    return normalizeRpcResponse(data);
  }
  return getLocalEngine().actualizarTareaGerencia(actor, tareaId, input);
}

export async function listSolicitudes(actor: PerfilUsuario): Promise<SolicitudEnriquecida[]> {
  if (getBackendMode() === 'supabase') {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return [];
    const { data, error } = await supabase
      .from('solicitudes_autorizacion')
      .select(
        `*,
        sedes(nombre),
        tareas(folio, titulo, fecha_limite, proyectos(nombre, fecha_fin_proyecto)),
        perfiles_usuario!solicitudes_autorizacion_solicitante_id_fkey(nombre_completo, rol),
        bitacora_autorizaciones(*)`
      )
      .order('creado_en', { ascending: false });
    if (error) console.error('[adapter:listSolicitudes]', error);
    return (data ?? []).map((row: Record<string, unknown>) => {
      const s = row.sedes as { nombre?: string } | null;
      const t = row.tareas as {
        folio?: string;
        titulo?: string;
        fecha_limite?: string;
        proyectos?: { nombre?: string; fecha_fin_proyecto?: string } | null;
      } | null;
      const u = row.perfiles_usuario as { nombre_completo?: string; rol?: 'OP' | 'GS' | 'DN' } | null;
      const bitRaw = row.bitacora_autorizaciones;
      const bit = Array.isArray(bitRaw) ? bitRaw[0] ?? null : bitRaw ?? null;
      return {
        ...(row as unknown as SolicitudEnriquecida),
        tarea_folio: t?.folio ?? '',
        tarea_titulo: t?.titulo ?? '',
        tarea_fecha_limite_actual: t?.fecha_limite ?? String(row.fecha_referencia),
        proyecto_nombre: t?.proyectos?.nombre ?? '',
        proyecto_fecha_fin: t?.proyectos?.fecha_fin_proyecto ?? '',
        sede_nombre: s?.nombre ?? String(row.sede_id),
        solicitante_nombre: u?.nombre_completo ?? '',
        solicitante_rol: u?.rol ?? 'OP',
        bitacora: bit,
      };
    });
  }
  return getLocalEngine().listSolicitudes(actor);
}

export async function crearSolicitudAutorizacion(
  actor: PerfilUsuario,
  input: {
    tarea_id: string;
    tipo: TipoSolicitud;
    motivo_solicitud: string;
    idempotency_key: string;
    fecha_propuesta?: string | null;
    alcance_propuesto?: string | null;
  }
): Promise<ApiResult> {
  if (getBackendMode() === 'supabase') {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return buildErrorResult('ERR-005', 'Cliente Supabase no disponible.', 500);
    const { data, error } = await supabase.rpc('crear_solicitud_autorizacion', {
      p_tarea_id: input.tarea_id,
      p_tipo: input.tipo,
      p_motivo_solicitud: input.motivo_solicitud,
      p_idempotency_key: input.idempotency_key,
      p_fecha_propuesta: input.fecha_propuesta ?? null,
      p_alcance_propuesto: input.alcance_propuesto ?? null,
    });
    if (error) {
      console.error('[adapter:crearSolicitudAutorizacion]', error);
      return buildErrorResult('ERR-005', 'Error al registrar la solicitud de autorización.', 500);
    }
    return normalizeRpcResponse(data);
  }
  return getLocalEngine().crearSolicitudAutorizacion(actor, input);
}

export async function resolverSolicitudAutorizacion(
  actor: PerfilUsuario,
  input: {
    solicitud_id: string;
    dictamen: Dictamen;
    motivo_resolucion: string;
    idempotency_key: string;
    simular_fallo_bitacora?: boolean;
  }
): Promise<ApiResult> {
  if (getBackendMode() === 'supabase') {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return buildErrorResult('ERR-005', 'Cliente Supabase no disponible.', 500);
    const { data, error } = await supabase.rpc('resolver_solicitud_autorizacion', {
      p_solicitud_id: input.solicitud_id,
      p_dictamen: input.dictamen,
      p_motivo_resolucion: input.motivo_resolucion,
      p_idempotency_key: input.idempotency_key,
      p_simular_fallo_bitacora: Boolean(input.simular_fallo_bitacora && isDemoToolsEnabled()),
    });
    if (error) {
      console.error('[adapter:resolverSolicitudAutorizacion]', error);
      return buildErrorResult('ERR-005', 'ERR-005: Fallo en escritura de bitácora. Se ejecutó ROLLBACK total.', 500);
    }
    return normalizeRpcResponse(data);
  }
  return getLocalEngine().resolverSolicitudAutorizacion(actor, input);
}

export async function listBitacora(actor: PerfilUsuario, tareaId?: string): Promise<BitacoraEnriquecida[]> {
  if (getBackendMode() === 'supabase') {
    const supabase =
      (tareaId ? createSupabaseAdminClient() : null) ?? (await createSupabaseServerClient());
    if (!supabase) return [];
    let query = supabase
      .from('bitacora_autorizaciones')
      .select(
        `*,
        sedes(nombre),
        tareas(folio, titulo),
        solicitudes_autorizacion(folio, tipo, motivo_solicitud)`
      )
      .order('resuelto_en', { ascending: false });
    if (tareaId) query = query.eq('tarea_id', tareaId);
    const { data, error } = await query;
    if (error) console.error('[adapter:listBitacora]', error);
    return (data ?? []).map((row: Record<string, unknown>) => {
      const s = row.sedes as { nombre?: string } | null;
      const t = row.tareas as { folio?: string; titulo?: string } | null;
      const sol = row.solicitudes_autorizacion as {
        folio?: string;
        tipo?: TipoSolicitud;
        motivo_solicitud?: string;
      } | null;
      return {
        ...(row as unknown as BitacoraEnriquecida),
        solicitud_folio: sol?.folio ?? '',
        solicitud_tipo: sol?.tipo ?? 'PRORROGA_FECHA',
        motivo_solicitud: sol?.motivo_solicitud ?? '',
        tarea_folio: t?.folio ?? '',
        tarea_titulo: t?.titulo ?? '',
        sede_nombre: s?.nombre ?? String(row.sede_id),
      };
    });
  }
  return getLocalEngine().listBitacora(actor, tareaId);
}

export function rechazarMutacionBitacora(operacion: 'PUT' | 'PATCH' | 'DELETE'): ApiResult {
  return getLocalEngine().rechazarMutacionBitacora(operacion);
}

export async function listDocumentosTarea(actor: PerfilUsuario, tareaId: string): Promise<DocumentoConVersiones[] | null> {
  if (getBackendMode() === 'supabase') {
    const supabase = createSupabaseAdminClient() ?? (await createSupabaseServerClient());
    if (!supabase) return null;
    const tarea = await getTareaById(actor, tareaId);
    if (!tarea) return null;
    const { data: docs, error } = await supabase
      .from('documentos_tarea')
      .select('*, documento_versiones(*, perfiles_usuario!documento_versiones_autor_id_fkey(nombre_completo))')
      .eq('tarea_id', tareaId)
      .order('creado_en', { ascending: true });
    if (error) console.error('[adapter:listDocumentosTarea]', error);
    return (docs ?? []).map((doc: Record<string, unknown>) => {
      const { documento_versiones, ...rest } = doc;
      const rawVersiones = Array.isArray(documento_versiones)
        ? (documento_versiones as Record<string, unknown>[])
        : [];
      const versiones = rawVersiones
        .map((v) => {
          const { perfiles_usuario, ...vRest } = v;
          const autor = perfiles_usuario as { nombre_completo?: string } | null;
          return {
            ...(vRest as unknown as DocumentoConVersiones['versiones'][number]),
            ...(autor?.nombre_completo ? { autor_nombre: autor.nombre_completo } : {}),
          };
        })
        .sort((a, b) => a.numero_version - b.numero_version);
      return {
        ...(rest as unknown as Omit<DocumentoConVersiones, 'versiones'>),
        versiones,
      };
    });
  }
  return getLocalEngine().listDocumentosTarea(actor, tareaId);
}

export async function verificarHashDocumento(
  actor: PerfilUsuario,
  tareaId: string,
  nombreDocumento: string,
  hashSha256: string
): Promise<ApiResult> {
  if (getBackendMode() === 'supabase') {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return buildErrorResult('ERR-005', 'Cliente Supabase no disponible.', 500);
    const { data, error } = await supabase.rpc('verificar_hash_documento', {
      p_tarea_id: tareaId,
      p_nombre_documento: nombreDocumento,
      p_hash_sha256: hashSha256,
    });
    if (error) {
      console.error('[adapter:verificarHashDocumento]', error);
      return buildErrorResult('ERR-005', 'Error al verificar el hash del documento.', 500);
    }
    return normalizeRpcResponse(data);
  }
  return getLocalEngine().verificarHashDocumento(actor, tareaId, nombreDocumento, hashSha256);
}

export async function registrarVersionDocumento(
  actor: PerfilUsuario,
  input: {
    tarea_id: string;
    nombre_documento: string;
    nombre_original: string;
    mime_type: string;
    fileBuffer: Buffer;
    descripcion_cambio: string;
  }
): Promise<ApiResult> {
  if (getBackendMode() === 'supabase') {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return buildErrorResult('ERR-005', 'Cliente Supabase no disponible.', 500);
    const tarea = await getTareaById(actor, input.tarea_id);
    if (!tarea) return buildErrorResult('ERR-001', 'Sin acceso a la tarea.', 403);
    const canUpload =
      (actor.rol === 'GS' && tarea.sede_id === actor.sede_id) ||
      (actor.rol === 'OP' && tarea.responsable_id === actor.id);
    if (!canUpload) {
      return buildErrorResult(
        'ERR-001',
        'Acceso denegado: no tiene permisos para cargar documentos en esta tarea.',
        403
      );
    }
    const safeName = input.nombre_original.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `${tarea.sede_id}/${tarea.id}/${crypto.randomUUID()}_${safeName}`;
    const hash = crypto.createHash('sha256').update(input.fileBuffer).digest('hex');

    const { error: upErr } = await supabase.storage
      .from('documentos-tareas')
      .upload(storagePath, input.fileBuffer, { contentType: input.mime_type, upsert: false });
    if (upErr) {
      console.error('[adapter:registrarVersionDocumento:storage]', upErr);
      return buildErrorResult('ERR-001', 'No tiene permisos para cargar documentos en esta tarea.', 403);
    }

    const { data, error } = await supabase.rpc('registrar_version_documento', {
      p_tarea_id: input.tarea_id,
      p_nombre_documento: input.nombre_documento,
      p_archivo_path: storagePath,
      p_nombre_original: input.nombre_original,
      p_mime_type: input.mime_type,
      p_tamano_bytes: input.fileBuffer.byteLength,
      p_hash_sha256: hash,
      p_descripcion_cambio: input.descripcion_cambio,
    });
    if (error) {
      console.error('[adapter:registrarVersionDocumento:rpc]', error);
      await supabase.storage.from('documentos-tareas').remove([storagePath]).catch(() => null);
      return buildErrorResult('ERR-005', 'Error al registrar la versión del documento.', 500);
    }
    const normalized = normalizeRpcResponse(data);
    if (!normalized.ok) {
      await supabase.storage.from('documentos-tareas').remove([storagePath]).catch(() => null);
    }
    return normalized;
  }
  return getLocalEngine().registrarVersionDocumento(actor, input);
}

export async function designarVersionVigente(actor: PerfilUsuario, versionId: string): Promise<ApiResult> {
  if (getBackendMode() === 'supabase') {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return buildErrorResult('ERR-005', 'Cliente Supabase no disponible.', 500);
    const { data, error } = await supabase.rpc('designar_version_vigente', { p_version_id: versionId });
    if (error) {
      console.error('[adapter:designarVersionVigente]', error);
      return buildErrorResult('ERR-005', 'Error al designar la versión oficial vigente.', 500);
    }
    return normalizeRpcResponse(data);
  }
  return getLocalEngine().designarVersionVigente(actor, versionId);
}

export async function getArchivoVersion(
  actor: PerfilUsuario,
  versionId: string
): Promise<
  | { ok: true; buffer: Buffer; mimeType: string; nombreOriginal: string }
  | { ok: true; signedUrl: string }
  | ApiResult
> {
  if (getBackendMode() === 'supabase') {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return buildErrorResult('ERR-005', 'Cliente Supabase no disponible.', 500);
    const { data: ver } = await supabase
      .from('documento_versiones')
      .select('archivo_path, nombre_original')
      .eq('id', versionId)
      .maybeSingle();
    if (!ver) return buildErrorResult('ERR-001', 'Versión no encontrada o sin acceso.', 403);
    const { data: signed, error } = await supabase.storage
      .from('documentos-tareas')
      .createSignedUrl(ver.archivo_path, 60, { download: ver.nombre_original || true });
    if (error || !signed) return buildErrorResult('ERR-001', 'No fue posible generar URL firmada.', 403);
    return { ok: true, signedUrl: signed.signedUrl };
  }
  return getLocalEngine().getArchivoVersion(actor, versionId);
}

export async function listCorreosSimulados(actor: PerfilUsuario): Promise<CorreoSimulado[]> {
  if (getBackendMode() === 'supabase') {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return [];
    const { data, error } = await supabase
      .from('correos_simulados')
      .select('*, sedes(nombre), tareas(folio), solicitudes_autorizacion(folio)')
      .order('fecha_hora_prevista', { ascending: false });
    if (error) console.error('[adapter:listCorreosSimulados]', error);
    return (data ?? []).map((row: Record<string, unknown>) => {
      const s = row.sedes as { nombre?: string } | null;
      const t = row.tareas as { folio?: string } | null;
      const sol = row.solicitudes_autorizacion as { folio?: string } | null;
      return {
        ...(row as unknown as CorreoSimulado),
        sede_nombre: s?.nombre ?? String(row.sede_id),
        tarea_folio: t?.folio ?? null,
        solicitud_folio: sol?.folio ?? null,
      };
    });
  }
  return getLocalEngine().listCorreosSimulados(actor);
}

export async function evaluarRecordatoriosSimulados(
  actor: PerfilUsuario,
  fechaEvaluacionIso?: string
): Promise<ApiResult> {
  if (getBackendMode() === 'supabase') {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return buildErrorResult('ERR-005', 'Cliente Supabase no disponible.', 500);
    const { data, error } = await supabase.rpc('evaluar_recordatorios_simulados', {
      p_fecha_evaluacion: fechaEvaluacionIso ?? new Date().toISOString(),
    });
    if (error) {
      console.error('[adapter:verificarHashDocumento]', error);
      return buildErrorResult('ERR-005', 'Error al verificar el hash del documento.', 500);
    }
    return normalizeRpcResponse(data);
  }
  return getLocalEngine().evaluarRecordatoriosSimulados(actor, fechaEvaluacionIso);
}

export async function obtenerMetricasDashboard(actor: PerfilUsuario): Promise<MetricaSede[]> {
  if (getBackendMode() === 'supabase') {
    const supabase = await createSupabaseServerClient();
    if (!supabase) return [];
    const { data, error } = await supabase.rpc('obtener_metricas_dashboard');
    if (error) console.error('[adapter:obtenerMetricasDashboard]', error);
    const obj = data as { sedes?: MetricaSede[] } | null;
    return obj?.sedes ?? [];
  }
  return getLocalEngine().obtenerMetricasDashboard(actor);
}

export function filterTasksByQuery(
  tareas: TareaEnriquecida[],
  params: { sede_id?: SedeId | null; proyecto_id?: string | null; tarea_id?: string | null }
): TareaEnriquecida[] {
  return tareas.filter((t) => {
    if (params.sede_id && t.sede_id !== params.sede_id) return false;
    if (params.proyecto_id && t.proyecto_id !== params.proyecto_id) return false;
    if (params.tarea_id && t.id !== params.tarea_id) return false;
    return true;
  });
}
