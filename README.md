# Oficina Conecta — Sistema Web de Gestión Multisede

![Next.js](https://img.shields.io/badge/Next.js-14.2.35-black?logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-3.4-06B6D4?logo=tailwind-css&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL_15-3ECF8E?logo=supabase&logoColor=white)
![Vercel](https://img.shields.io/badge/Vercel-Production-000000?logo=vercel)

Plataforma web centralizada para la gestión operativa, control documental, autorizaciones atómicas, resiliencia sin conexión y seguimiento de fechas límite en **3 sedes piloto**, desarrollada por el **Grupo 502-A, Equipo I** con base en [`502_A_1.pdf`](502_A_1.pdf) (Línea Base v1.0, acuerdo `FUE-011`).

- 🌐 **Aplicación en Producción:** [oficina-conecta-ingenieria-de-softw.vercel.app](https://oficina-conecta-ingenieria-de-softw.vercel.app)
- 📄 **Documentación Técnica Completa (PDF / LaTeX — Referencia Archivo por Archivo):** [`docs/DOCUMENTACION_PROYECTO.pdf`](docs/DOCUMENTACION_PROYECTO.pdf) · [`docs/DOCUMENTACION_PROYECTO.tex`](docs/DOCUMENTACION_PROYECTO.tex)

---

## Tabla de Contenidos

1. [Descripción General](#1-descripción-general)
2. [Arquitectura y Flujo Principal](#2-arquitectura-y-flujo-principal)
3. [Instalación y Uso](#3-instalación-y-uso)
4. [Estructura de Carpetas](#4-estructura-de-carpetas)

---

## 1. Descripción General

### 1.1 Propósito y Alcance (`RES-001` y `RES-003`)
**Oficina Conecta** centraliza la operación diaria de proyectos, tareas, prórrogas, cambios de alcance y entregables documentales para **3 sedes piloto cerradas**:

| Sede (`sede_id`) | Código Corto | Departamentos Base |
| :--- | :--- | :--- |
| **Ciudad de México (`CDMX`)** | `CDMX` | *Operaciones*, *Infraestructura* |
| **Oaxaca de Juárez (`OAXACA`)** | `OAX` | *Logística*, *Supervisión Regional* |
| **Puebla de Zaragoza (`PUEBLA`)** | `PUE` | *Mantenimiento*, *Redes y Soporte* |

- **Zona horaria (`RES-003`):** Toda regla de negocio (cálculo de días naturales, fecha fin de proyecto y despliegue al usuario) se evalúa en `America/Mexico_City`; el almacenamiento en PostgreSQL es `TIMESTAMPTZ` (UTC).

### 1.2 Roles y Matriz de Permisos (RBAC con Aislamiento por Sede)
- **Personal Operativo (`OP`):** Consulta y registra avances (`ASIGNADA`, `EN_PROCESO`, `COMPLETADA`), carga revisiones documentales (`v1`, `v2`...) y emite solicitudes únicamente sobre sus tareas asignadas. Sin acceso a tareas de otros responsables o sedes (`HTTP 403 / ERR-001`).
- **Gerencia de Sede (`GS`):** Consulta y administra departamentos, proyectos, tareas, documentos, solicitudes y bitácora únicamente de su propia sede; resuelve prórrogas locales `<= 5 días naturales` dentro de `fecha_fin_proyecto`; es el **único rol** facultado para marcar una versión documental como *Oficial / Vigente* en su sede. Sin acceso a registros de otras sucursales.
- **Dirección Nacional (`DN`):** Único rol con consulta transversal de métricas, proyectos, tareas y bitácora de las 3 sedes; resuelve prórrogas `> 5 días`, ampliaciones de fin de proyecto, cambios de alcance y solicitudes emitidas por gerentes. No edita tareas locales ni designa versiones oficiales. Ningún rol puede auto-aprobar su propia solicitud (`ERR-003`).

### 1.3 Módulos del Sistema y Referencia Archivo por Archivo
La documentación técnica completa en [`docs/DOCUMENTACION_PROYECTO.pdf`](docs/DOCUMENTACION_PROYECTO.pdf) abarca tanto la arquitectura por módulos (12 módulos) como una **sección dedicada por cada archivo del repositorio** (más de 95 archivos), explicando todas sus funciones, componentes, handlers HTTP, RPCs PL/pgSQL, variables de estado, constantes, tipos y columnas SQL:

| # | Módulo | Rutas / Archivos Clave | Resumen Funcional |
| :--- | :--- | :--- | :--- |
| 1 | **Autenticación y Sesiones** | `/login`, `/api/auth/*`, `useInactivityTimer.ts` | Login SSR/HMAC, rate limit por cuenta sin IP y expiración real `13m`/`15m` incluso offline. |
| 2 | **Tablero Principal (`Dashboard`)** | `/`, `/api/dashboard/metricas` | KPIs consolidados (pendientes, retrasadas, completadas, avance promedio) por rol y sede. |
| 3 | **Sedes, Deptos y Proyectos** | `/proyectos`, `/api/proyectos`, `ProyectosClient.tsx` | Jerarquía `Sede → Depto → Proyecto`, exclusividad `GS`, tope `fecha_fin_proyecto` y borradores locales. |
| 4 | **Tareas y Aislamiento por Sede** | `/tareas`, `/tareas/[id]`, `/api/tareas/*`, `0002_*.sql` | Creación (`GS`), avance (`OP`), edición (`GS`), filtro por sede exclusivo de `DN` y aislamiento estricto por sede/responsable. |
| 5 | **Autorizaciones Atómicas** | `/autorizaciones`, `/api/solicitudes/*`, `SolicitudFormModal` | Prórrogas/alcance con UUID idempotente, enrutamiento `RN-001`, `SELECT FOR UPDATE` e invalidación `CP-004`. |
| 6 | **Bitácora Inmutable** | `/bitacora`, `/api/bitacora`, `BitacoraClient.tsx` | Registro *append-only* (`REVOKE` + trigger `42501` + `HTTP 403` ante `PUT`/`PATCH`/`DELETE`) sin IP. |
| 7 | **Control Documental (`SHA-256`)** | `DocumentosTareaPanel`, `SubirVersionModal`, `sha256.ts` | Múltiples documentos por tarea, versiones `v1, v2...`, detección de duplicados y vigencia exclusiva `GS`. |
| 8 | **Calendario `.ics` (RFC 5545)** | `ExportIcsButton`, `ics/generator.ts`, `/api/calendario/export` | `UID` persistente, `SEQUENCE` incremental y plegado UTF-8 a 75 octetos para Google Calendar y Thunderbird. |
| 9 | **Notificaciones y Recordatorios** | `/notificaciones`, `/api/notificaciones/*`, `BandejaSimuladaTable` | Avisos idempotentes por `clave_evento` y 5 umbrales de recordatorio (`48h`/`24h`/`<24h`). |
| 10 | **Preferencias y UI Responsiva** | `/preferencias`, `PreferencesProvider`, `AppShell`, `globals.css` | 3 idiomas (`es-MX`, `en-US`, `pt-BR`), 4 temas, densidad, directorio RBAC y diseño *mobile-first*. |
| 11 | **Resiliencia Offline** | `public/sw.js`, `lib/offline/client.ts`, `/api/health`, `error.tsx` | Service Worker con caché de vistas/assets, purga al cerrar sesión, bloqueo de enlaces y cero auto-envío. |
| 12 | **Seguridad, Adaptador y QA** | `next.config.mjs`, `validation.ts`, `adapter.ts`, `tests/unit/*` | CSP/HSTS/CSRF, adaptador dual Supabase/Local ACID, 15 pruebas Vitest y suite `verify:cp` (`CP-001`–`CP-007`). |

- **Exclusiones estrictas (`RES-002`):** Sin módulos de presupuesto/costos, sin firma digital criptográfica, sin captura o almacenamiento de direcciones IP en tablas, logs o rate limiters, y sin integración directa por API con Google/Microsoft Calendar (se usa exportación estándar `.ics`).

---

## 2. Arquitectura y Flujo Principal

### 2.1 Stack Tecnológico y Arquitectura Dual
| Capa | Tecnología / Implementación |
| :--- | :--- |
| **Frontend / Fullstack** | Next.js 14.2.35 (App Router), React 18, TypeScript estricto (`strict` + `noUncheckedIndexedAccess`), Tailwind CSS 3.4, Lucide Icons |
| **Adaptador de Backend** | `src/lib/backend/adapter.ts` selecciona automáticamente entre **Supabase** o **Motor Local Transaccional** según variables de entorno |
| **Base de Datos (Nube)** | Supabase PostgreSQL 15 (`us-east-1`), RLS en 10 tablas, procedimientos almacenados PL/pgSQL (`SECURITY DEFINER`) y bucket privado `documentos-tareas` |
| **Respaldo Local ACID** | `src/lib/backend/localEngine.ts` persiste en `.oficina-conecta-local-db.json` con cola mutex (`withWriteLock`) y `ROLLBACK` por snapshot |
| **Resiliencia Offline** | Service Worker (`public/sw.js`), borradores en `sessionStorage` (`useIdempotentDraft`), sondeo `/api/health`, Error Boundaries e inactividad `13m`/`15m` |
| **Pruebas** | Vitest (`tests/unit/`, 5 archivos / 15 pruebas) y suite integral ATDD (`scripts/verify-all-cp.ts`, `E2E` + `CP-001`–`CP-007`) |

### 2.2 Flujo Principal End-to-End

```mermaid
flowchart LR
    A["1. Autenticación\nSupabase Auth / Cookie Local\nMonitor Inactividad 13m / 15m"] --> B["2. Gerencia de Sede (GS)\nCrea Proyecto y Asigna Tarea\n(sequence_ics = 0 + Avisos 48h/24h)"]
    B --> C["3. Operación y Documentos\nAvances OP + Versiones v1, v2\nHash SHA-256 + Vigencia GS"]
    C --> D["4. Solicitud Idempotente\nBorrador sessionStorage + UUID\nEnrutamiento automático GS o DN"]
    D --> E["5. Resolución Atómica\nSELECT FOR UPDATE + Vigencia\nBitácora Append-Only (PER-008)"]
    E --> F["6. Salidas Operativas\nTarea actualizada (seq + 1)\nBandeja Avisos + Export .ics"]
```

### 2.3 Integridad Transaccional, Resiliencia Offline y Seguridad
- **Concurrencia y Bitácora Inmutable (`ADR-0001`):** `resolver_solicitud_autorizacion` aplica orden fijo de bloqueo (`tareas` → `solicitudes_autorizacion` → `proyectos`). Las colisiones concurrentes devuelven `HTTP 409 / ERR-004` detallando quién resolvió y cuándo; si cambia `fecha_limite` antes de resolver, la solicitud pasa a `INVALIDADA_POR_DESACTUALIZACION` conservando ambos motivos. La tabla `bitacora_autorizaciones` revoca `UPDATE`/`DELETE`/`TRUNCATE` y posee trigger `SQLSTATE 42501` (`HTTP 403`).
- **Modo Offline Resiliente:** `public/sw.js` cachea activos `/_next/static/*` (`oc-static-v1`) y las vistas HTML visitadas (`oc-pages-v1`) excluyendo siempre `/api/*` y peticiones RSC (`RSC: 1` / `?_rsc`). Al perder conexión, `SessionInactivityGuard` bloquea navegación destructiva, preserva borradores en `sessionStorage` sin auto-envío al reconectar, permite verificar red contra `HEAD /api/health` y purga tanto `sessionStorage` como `oc-pages-v1` al cerrar sesión o expirar tras 15 minutos sin actividad.
- **Seguridad Web:** Cabeceras en [`next.config.mjs`](next.config.mjs) (`CSP` con `worker-src 'self'`, `X-Frame-Options: DENY`, `HSTS`, `nosniff`, `no-store` en `/api/*` y `/sw.js`), defensa CSRF (`Origin` / `Sec-Fetch-Site`), rate limiting por cuenta sin IP (`HTTP 429`), validación de UUIDs y bloqueo de archivos peligrosos (`.html`, `.svg`, `.js`, `.exe`, máx. `50 MB`).

### 2.4 Catálogo de Endpoints REST (`src/app/api/`)
| Endpoint | Métodos | Función Principal |
| :--- | :--- | :--- |
| `/api/auth/login`, `/logout`, `/me` | `POST`, `POST`, `GET` | Inicio/cierre de sesión, rate limit por cuenta y sesión actual + catálogos |
| `/api/health` | `GET`, `HEAD` | Sondeo ligero de conectividad para el modo offline |
| `/api/dashboard/metricas` | `GET` | Indicadores consolidados por sede según rol |
| `/api/proyectos` | `GET`, `POST` | Listado y creación de departamentos/proyectos (`GS` en su sede) |
| `/api/tareas` y `/api/tareas/[id]` | `GET`, `POST`, `PATCH` | Consulta aislada por rol/sede, creación (`GS`), avance (`OP`) y edición (`GS`) |
| `/api/tareas/[id]/documentos` y `/verificar-hash` | `GET`, `POST` | Listado documental, carga de versiones (`v1, v2...`) y detección de `SHA-256` duplicado |
| `/api/documentos/versiones/[versionId]/descarga` y `/vigente` | `GET`, `POST` | Descarga segura (Signed URL / archivo) y designación oficial exclusiva de `GS` |
| `/api/solicitudes` y `/api/solicitudes/[id]/resolver` | `GET`, `POST` | Registro idempotente (`UUID`) y dictamen atómico (`GS` o `DN`) |
| `/api/bitacora` | `GET` (`PUT`/`PATCH`/`DELETE` → `403`) | Consulta de auditoría y rechazo estricto de mutaciones (`ERR-005` / `42501`) |
| `/api/notificaciones` y `/simular-tiempo` | `GET`, `POST` | Bandeja de avisos y evaluación idempotente de recordatorios `48h`/`24h` |
| `/api/calendario/export` | `GET` | Generación de calendario `.ics` (RFC 5545) con `UID` fijo y `SEQUENCE` incremental |

---

## 3. Instalación y Uso

### 3.1 Requisitos Previos
- **Node.js `20+`** (recomendado `20` o `22` LTS) y `npm`.
- *(Opcional)* Proyecto en [Supabase](https://supabase.com). Si las variables de Supabase se dejan vacías, el sistema arranca automáticamente con el **Motor Local Transaccional ACID**.

### 3.2 Instalación Local Paso a Paso
1. **Clonar el repositorio e instalar dependencias:**
   ```bash
   git clone https://github.com/JaimeVGA/Oficina-Conecta-Ingenieria-de-software-.git
   cd Oficina-Conecta-Ingenieria-de-software-
   npm install
   ```
2. **Configurar variables de entorno:** copia [`.env.example`](.env.example) a `.env.local`:
   ```env
   NEXT_PUBLIC_SUPABASE_URL=https://TU_PROYECTO.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=tu_anon_key
   SUPABASE_SERVICE_ROLE_KEY=tu_service_role_key
   ```
   *(Déjalas vacías para operar en Modo Motor Local sin configurar nube).*
3. **Inicializar Supabase *(solo si usas base de datos en la nube)*:** ejecuta en orden las **4 migraciones** de `supabase/migrations/` en el SQL Editor de Supabase:
   1. `0001_schema_y_restricciones.sql`
   2. `0002_rls_y_storage.sql`
   3. `0003_funciones_rpc.sql`
   4. `0004_seed_piloto.sql`

   Luego siembra los 8 usuarios piloto y proyectos base:
   ```bash
   node --env-file=.env.local --import tsx scripts/seed-users.ts
   ```
4. **Iniciar servidor de desarrollo:**
   ```bash
   npm run dev
   ```
   Accede en [http://localhost:3000](http://localhost:3000).

### 3.3 Comandos y Suite de Pruebas
| Comando | Descripción |
| :--- | :--- |
| `npm run dev` | Servidor de desarrollo Next.js |
| `npm run build` / `npm start` | Compilación y arranque en modo producción |
| `npm run typecheck` | Verificación estricta de TypeScript (`tsc --noEmit --incremental false`) |
| `npm test` | Ejecuta las 15 pruebas unitarias con Vitest (`tests/unit/`) |
| `npm run verify:cp` | Recorrido E2E + validación integral de `CP-001` a `CP-007` |
| `npm run seed` | Siembra usuarios piloto y proyectos iniciales en Supabase |

### 3.4 Cuentas Piloto de Demostración
Contraseña por defecto (configurable con `DEMO_USER_PASSWORD`): `OficinaConecta2026!`

| Rol | Nombre | Correo Institucional | Sede / Departamento |
| :--- | :--- | :--- | :--- |
| **Dirección Nacional (`DN`)** | Roberto Salinas | `roberto.salinas@oficinaconecta.mx` | Global (Todas las sedes) |
| **Gerencia de Sede (`GS`)** | Carlos Méndez | `carlos.mendez@oficinaconecta.mx` | Puebla (`Mantenimiento`) |
| **Gerencia de Sede (`GS`)** | Laura Gómez | `laura.gomez@oficinaconecta.mx` | CDMX (`Operaciones`) |
| **Gerencia de Sede (`GS`)** | Elena Vásquez | `elena.vasquez@oficinaconecta.mx` | Oaxaca (`Logística`) |
| **Personal Operativo (`OP`)** | Sofía Morales | `sofia.morales@oficinaconecta.mx` | Puebla (`Mantenimiento`) |
| **Personal Operativo (`OP`)** | Pedro Ramírez | `pedro.ramirez@oficinaconecta.mx` | Puebla (`Redes y Soporte`) |
| **Personal Operativo (`OP`)** | Miguel Torres | `miguel.torres@oficinaconecta.mx` | CDMX (`Operaciones`) |
| **Personal Operativo (`OP`)** | Diego Cruz | `diego.cruz@oficinaconecta.mx` | Oaxaca (`Logística`) |

### 3.5 Despliegue en Producción (Vercel + Supabase)
1. Configura `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` y `SUPABASE_SERVICE_ROLE_KEY` en **Vercel → Settings → Environment Variables**.
2. En **Supabase → Authentication → URL Configuration**, registra el dominio de Vercel en **Site URL** y **Redirect URLs**.
3. Antes de operación productiva real: desactiva *"Allow new users to sign up"* en Supabase Auth y establece `permitir_fallo_bitacora_cp002 = FALSE` en `public.configuracion_pruebas`.

---

## 4. Estructura de Carpetas

```text
Oficina-Conecta-Ingenieria-de-software-/
├── docs/
│   ├── adr/                             # Decisiones de arquitectura (ADR-0001, ADR-0002)
│   ├── evidencias/cp006/                # Archivos .ics v0/v1 e instrucciones de CP-006
│   ├── DOCUMENTACION_PROYECTO.pdf       # Documentación técnica compilada en PDF
│   ├── DOCUMENTACION_PROYECTO.tex       # Código fuente LaTeX de la documentación
│   ├── EVIDENCIA_CASOS_PRUEBA.md        # Registro de verificación CP-001..CP-007
│   ├── PLAN_IMPLEMENTACION.md           # Plan técnico y contratos DDL/RPC
│   └── REPORTE_METRICAS_CALIDAD_CLIENTE.txt
├── public/
│   └── sw.js                            # Service Worker para modo offline y caché segura
├── scripts/
│   ├── seed-users.ts                    # Siembra de usuarios piloto y proyectos base en Supabase
│   └── verify-all-cp.ts                 # Suite ATDD integral (E2E + CP-001..CP-007)
├── src/
│   ├── app/
│   │   ├── (dashboard)/                 # Layout autenticado, error.tsx y 7 módulos (/, tareas, tareas/[id], proyectos, autorizaciones, bitacora, notificaciones, preferencias)
│   │   ├── api/                         # 18 endpoints REST (/auth, /health, /dashboard, /proyectos, /tareas, /documentos, /solicitudes, /bitacora, /notificaciones, /calendario)
│   │   ├── login/page.tsx               # Inicio de sesión responsivo con perfiles desplegables
│   │   ├── error.tsx / global-error.tsx # Error Boundaries con recuperación offline
│   │   ├── globals.css                  # Estilos globales, temas dark/midnight y reglas móviles
│   │   └── layout.tsx                   # RootLayout, metadatos y viewport
│   ├── components/
│   │   ├── autorizaciones/              # AutorizacionesClient, SolicitudFormModal, ResolverSolicitudModal, SolicitudEstadoBadge
│   │   ├── bitacora/                    # BitacoraClient (historial inmutable)
│   │   ├── documentos/                  # DocumentosTareaPanel, SubirVersionModal
│   │   ├── layout/                      # AppShell (sidebar, drawer, bottom nav, SW) y RoleBadge
│   │   ├── notificaciones/              # NotificacionesClient y BandejaSimuladaTable
│   │   ├── preferences/                 # PreferencesProvider (i18n/temas), PreferenciasClient, UserAvatar
│   │   ├── proyectos/                   # ProyectosClient (departamentos y proyectos con borradores)
│   │   ├── session/                     # SessionInactivityGuard y NetworkStatusBanner
│   │   └── tareas/                      # TareasListClient, TareaDetalleClient, CrearTareaModal, EditarTareaGerenciaModal, AvanceOperativoForm, ExportIcsButton
│   ├── hooks/
│   │   ├── useIdempotentDraft.ts        # Borradores locales en sessionStorage con UUID estable
│   │   └── useInactivityTimer.ts        # Temporizador real de inactividad (13m aviso / 15m purga)
│   └── lib/
│       ├── backend/                     # adapter.ts, localEngine.ts, http.ts
│       ├── crypto/                      # sha256.ts (Web Crypto API)
│       ├── dates/                       # mexicoCity.ts (America/Mexico_City <-> UTC)
│       ├── errors/                      # mapRpcError.ts (ERR-001..ERR-005)
│       ├── ics/                         # generator.ts (RFC 5545)
│       ├── offline/                     # client.ts (SW, caché, sondeo /api/health y borradores)
│       ├── security/                    # validation.ts y rateLimit.ts
│       └── supabase/                    # client.ts, server.ts, types.ts
├── supabase/migrations/                 # 0001_schema.. a 0004_seed_piloto.sql
├── tests/unit/                          # 5 suites Vitest (dates, ics, security, offline, engine-cps)
├── GLOSSARY.md                          # Glosario canónico del dominio
├── 502_A_1.pdf                          # Especificación SRS IEEE 830 (Línea Base FUE-011)
├── next.config.mjs                      # Configuración Next.js, CSP y headers de seguridad
├── package.json / tsconfig.json / tailwind.config.ts / vitest.config.ts / .env.example
```

### Documentación Relacionada
- [Documentación Técnica Completa (PDF)](docs/DOCUMENTACION_PROYECTO.pdf) · [Fuente LaTeX](docs/DOCUMENTACION_PROYECTO.tex)
- [Glosario de Dominio (`GLOSSARY.md`)](GLOSSARY.md)
- [Plan Técnico de Implementación](docs/PLAN_IMPLEMENTACION.md)
- [Evidencia de Casos de Prueba (`CP-001` a `CP-007`)](docs/EVIDENCIA_CASOS_PRUEBA.md)
- [ADR-0001: Concurrencia, Atomicidad y Bitácora Append-Only](docs/adr/0001-concurrencia-atomicidad-bitacora.md)
- [ADR-0002: Control Documental, Hash SHA-256 y Vigencia Exclusiva GS](docs/adr/0002-control-documental-vigencia-gerencia.md)
