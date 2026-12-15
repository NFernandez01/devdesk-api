# Operaciones de base de datos

Procedimientos para cambiar el esquema de DevDesk, revertir cambios y recuperar datos.

| Entorno | Dónde está | Cómo se conecta dbmate |
|---|---|---|
| Local | Docker (`devdesk-database`, PostgreSQL 16) | `MIGRATIONS_DATABASE_URL` en `.env.dbmate` |
| CI | Contenedor de GitHub Actions (PostgreSQL 16) | Se genera `.env.dbmate` en el workflow |
| Producción | Neon, branch `production` (PostgreSQL 18) | `PRODUCTION_DATABASE_URL`, solo en la sesión de terminal |

> La URL de producción vive en AWS Parameter Store (`/devdesk/prod/database-url`). Nunca se guarda en archivos del repositorio ni en `.env.dbmate`.

---

## 1. Conceptos

- **Migración:** archivo SQL numerado en `database/migrations/` con dos secciones:
  - `-- migrate:up`: aplica el cambio.
  - `-- migrate:down`: lo revierte.
- **`schema_migrations`:** tabla donde dbmate registra qué migraciones se aplicaron en cada base. `db:migrate` solo ejecuta las que faltan.
- **Rollback de migración:** revertir un **cambio de esquema** ejecutando su `down`. No recupera datos borrados.
- **Recuperación desde backup:** volver los **datos** a un momento anterior usando Neon. Es la única forma de recuperar datos perdidos.

---

## 2. Crear y aplicar una migración

### 2.1. Crear el archivo

```powershell
npm run db:new -- add_incident_category
```

dbmate crea `database/migrations/<fecha>_add_incident_category.sql`. Completar ambas secciones:

```sql
-- migrate:up
ALTER TABLE incidents ADD COLUMN category VARCHAR(50);

-- migrate:down
ALTER TABLE incidents DROP COLUMN category;
```

### 2.2. Probar en local

```powershell
npm run db:migrate      # aplica
npm run db:rollback     # revierte (prueba el down)
npm run db:migrate      # vuelve a aplicar
npm test
```

### 2.3. Pull Request

El CI aplica todas las migraciones sobre una base vacía, revierte todas, las vuelve a aplicar y corre los tests. Si el `down` falla, el PR no se puede mergear.

### 2.4. Aplicar en producción

El deploy **no** ejecuta migraciones: se aplican a mano, con este procedimiento.

1. Completar la [checklist previa](#5-checklist-antes-de-tocar-producción).
2. Iniciar sesión en AWS y cargar la URL de producción **solo en la terminal actual**:

   ```powershell
   aws login --profile devdesk
   ```

   ```powershell
   $env:PRODUCTION_DATABASE_URL = aws ssm get-parameter --name /devdesk/prod/database-url --with-decryption --query Parameter.Value --output text --region us-east-2 --profile devdesk
   ```

3. Ver qué se va a aplicar:

   ```powershell
   npm run db:prod:status
   ```

4. Aplicar:

   ```powershell
   npm run db:prod:migrate
   ```

5. Confirmar que no quedan pendientes y borrar la variable:

   ```powershell
   npm run db:prod:status
   ```

   ```powershell
   Remove-Item Env:PRODUCTION_DATABASE_URL
   ```

### 2.5. Orden entre migración y deploy

El código en producción y la base cambian en momentos distintos, así que **cada migración tiene que funcionar con la versión actual del código y con la nueva**.

| Tipo de cambio | Orden |
|---|---|
| Agregar tabla, columna opcional o índice | 1) migración en producción → 2) merge del código que la usa |
| Agregar columna obligatoria | Agregarla con `DEFAULT`, o en dos pasos: nullable → completar datos → `NOT NULL` |
| Borrar o renombrar columna/tabla | Dos pasos: 1) deploy de código que ya no la usa → 2) migración que la borra |

### 2.6. Reglas

- **Nunca editar una migración ya aplicada en producción.** Si hay que corregirla, crear una nueva.
- Cada migración hace **un** cambio lógico y tiene su `down`.
- Si el `down` destruye datos, dejar un comentario `-- ATENCIÓN:` explicando qué se pierde.
- No mezclar cambios de esquema con cargas masivas de datos en la misma migración.

---

## 3. Rollback de una migración

Usar cuando una migración recién aplicada rompe la aplicación y **el problema es el esquema**, no datos perdidos.

### En local

```powershell
npm run db:rollback
```

Revierte **solo la última** migración aplicada. Repetir para revertir más.

### En producción

1. Evaluar si el `down` destruye datos (buscar `-- ATENCIÓN:` en el archivo). Si los destruye, **crear antes un branch de respaldo** ([sección 4.1](#41-crear-un-branch-de-respaldo)).
2. Si el código desplegado depende de la migración, revertir primero el código (revert del PR → deploy automático).
3. Con `PRODUCTION_DATABASE_URL` cargada (ver 2.4):

   ```powershell
   npx dbmate --env-file .env.dbmate --env PRODUCTION_DATABASE_URL --migrations-dir database/migrations --no-dump-schema down
   ```

4. Verificar con `npm run db:prod:status` y probar la aplicación.
5. Corregir la migración **con un archivo nuevo** y repetir el flujo de la sección 2.

> Alternativa sin rollback: crear una migración nueva que corrija el problema ("roll forward"). Suele ser más segura en producción porque deja historial del arreglo.

---

## 4. Recuperación de datos (Neon)

Neon guarda el historial de cambios de la base durante una **ventana de restauración** que depende del plan (ver **Settings → Storage / Instant restore** en la consola). Dentro de esa ventana se puede volver a cualquier momento exacto.

### 4.1. Crear un branch de respaldo

Antes de cualquier operación riesgosa en producción:

1. Consola de Neon → **Branches → Create branch**.
2. **Parent:** `production`. **Tipo:** *Branch data and schema* (hasta este momento).
3. **Nombre:** `backup-<motivo>-<AAAA-MM-DD>`.
4. **Auto-delete:** 7 días (o manual).

Es una copia instantánea: no ocupa espacio extra hasta que las bases divergen.

### 4.2. Inspeccionar datos de un momento anterior (sin tocar producción)

Para recuperar **algunas filas** (por ejemplo, un usuario borrado por error):

1. **Branches → Create branch** → *Branch data and schema from a past point in time* → elegir fecha y hora previas al problema.
2. Conectarse a ese branch (Dashboard → Connect → seleccionar el branch) y consultar los datos.
3. Copiar a producción solo lo necesario con `INSERT`/`UPDATE` manuales.
4. Borrar el branch temporal.

### 4.3. Restaurar producción completa a un momento anterior

Para pérdidas o corrupción masivas. **Revierte TODOS los cambios posteriores** al momento elegido, también los legítimos.

1. Consola de Neon → **Branches → `production` → Restore**.
2. Elegir **From history** (fecha y hora) o **From another branch** (por ejemplo, un branch de respaldo).
3. Confirmar. Neon guarda automáticamente el estado anterior como un branch `production_old_<fecha>`, así que la restauración también se puede deshacer.
4. La connection string no cambia: la API sigue funcionando sin reconfigurar nada.
5. Verificar:
   - `npm run db:prod:status`: la tabla `schema_migrations` vuelve al estado de ese momento. Si había migraciones posteriores, volver a aplicarlas.
   - Iniciar sesión en el frontend de producción y revisar incidentes.

### 4.4. Backup fuera de Neon (opcional)

Para tener una copia independiente del proveedor. Requiere `pg_dump` de la **misma versión mayor que producción (18)**:

```powershell
docker run --rm -e PRODUCTION_DATABASE_URL postgres:18 sh -c 'pg_dump "$PRODUCTION_DATABASE_URL" --format=custom --no-owner' > devdesk-prod-AAAA-MM-DD.dump
```

Restaurar en una base vacía:

```powershell
docker run --rm -i -e TARGET_DATABASE_URL postgres:18 sh -c 'pg_restore --dbname="$TARGET_DATABASE_URL" --no-owner' < devdesk-prod-AAAA-MM-DD.dump
```

> El archivo `.dump` contiene datos personales y hashes de contraseñas: guardarlo cifrado y nunca en el repositorio.

---

## 5. Checklist antes de tocar producción

- [ ] La migración pasó el CI (incluida la verificación de rollback).
- [ ] Probé `db:migrate` y `db:rollback` en local.
- [ ] Es compatible con el código actual **y** con el nuevo (sección 2.5).
- [ ] Creé un branch de respaldo en Neon (sección 4.1).
- [ ] Revisé `npm run db:prod:status` y sé exactamente qué se va a aplicar.
- [ ] Tengo a mano el procedimiento de rollback (sección 3).

---

## 6. Registro de verificaciones

| Fecha | Operación | Resultado |
|---|---|---|
| 2026-12-15 | Baseline de producción: `schema_migrations` con 000–004 | ✅ `Applied: 5, Pending: 0`. Respaldo previo: branch `backup-pre-baseline-2026-12-15` |
