# Operaciones de base de datos

Procedimientos para cambiar el esquema de DevDesk, revertir cambios y recuperar datos.

| Entorno | Dónde está | Cómo se conecta dbmate |
|---|---|---|
| Local | Docker (`devdesk-database`, PostgreSQL 16) | `MIGRATIONS_DATABASE_URL` en `.env.dbmate` |
| CI | Contenedor de GitHub Actions (PostgreSQL 16) | Se genera `.env.dbmate` en el workflow |
| Producción | Neon, branch `production` (PostgreSQL 18) | `PRODUCTION_DATABASE_URL`, solo en la sesión de terminal |

> Producción usa **dos usuarios de base** (ver [7. Roles de base de datos](#7-roles-de-base-de-datos)), cada uno con su URL en AWS Parameter Store:
>
> - `/devdesk/prod/migrations-database-url`: `neondb_owner`, dueño de las tablas. **Para migraciones, rollbacks y backups.** La Lambda no puede leerlo.
> - `/devdesk/prod/database-url`: `devdesk_app`, solo lee y escribe datos. **Lo usa la API.**
>
> Las URLs nunca se guardan en archivos del repositorio ni en `.env.dbmate`.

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

El job de deploy (`.github/workflows/ci.yml`) aplica las migraciones pendientes **antes** de desplegar la Lambda, en cada push a `main`. Lee la URL de `/devdesk/prod/migrations-database-url` con el rol de GitHub Actions. Si la migración falla, el deploy no corre y el código anterior sigue en producción.

Por eso, **mergear a `main` es tocar producción**: completar la [checklist previa](#5-checklist-antes-de-tocar-producción) antes del merge, y cuidar que la migración funcione con el código que todavía está desplegado (sección 2.5).

A mano, solo para aplicar una migración fuera del pipeline o revisar el estado:

1. Completar la [checklist previa](#5-checklist-antes-de-tocar-producción).
2. Iniciar sesión en AWS y cargar la URL de producción **solo en la terminal actual**:

   ```powershell
   aws login --profile devdesk
   ```

   ```powershell
   $env:PRODUCTION_DATABASE_URL = aws ssm get-parameter --name /devdesk/prod/migrations-database-url --with-decryption --query Parameter.Value --output text --region us-east-2 --profile devdesk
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
| Agregar tabla, columna opcional o índice | Mismo PR: el pipeline migra y después despliega |
| Agregar columna obligatoria | Agregarla con `DEFAULT`, o en dos pasos: nullable → completar datos → `NOT NULL` |
| Borrar o renombrar columna/tabla | Dos PRs: 1) código que ya no la usa → 2) migración que la borra |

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

Para tener una copia independiente del proveedor. Requiere `pg_dump` de la **misma versión mayor que producción (18)** y la URL de migraciones (`/devdesk/prod/migrations-database-url`, cargada como en 2.4): `devdesk_app` no puede leer `schema_migrations`.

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

---

## 7. Roles de base de datos

| Rol | Permisos | Quién lo usa | URL en Parameter Store |
|---|---|---|---|
| `neondb_owner` | Dueño de las tablas: cambia el esquema, crea roles | dbmate (migraciones), backups, este runbook | `/devdesk/prod/migrations-database-url` |
| `devdesk_app` | `SELECT`, `INSERT`, `UPDATE`, `DELETE` en las tablas de datos. Sin DDL, sin `TRUNCATE`, sin acceso a `schema_migrations`. Consultas cortadas a los 10 segundos. | La API (Lambda) | `/devdesk/prod/database-url` |

**Por qué:** si alguna vez apareciera una inyección SQL o se filtrara la URL de la API, el daño queda limitado a los datos. No se podrían borrar tablas, cambiar el esquema, crear usuarios ni alterar el registro de migraciones. Además, la Lambda solo tiene permiso de IAM para leer `/devdesk/prod/database-url`, no la URL del dueño.

**Tablas nuevas:** `database/roles/app-role.sql` configura *default privileges*. Toda tabla que cree una migración (ejecutada con `neondb_owner`) le da los permisos de datos a `devdesk_app` automáticamente. No hay que agregar `GRANT` en las migraciones.

**Excepción, `audit_logs`:** la auditoría es de solo agregar. Su migración le quita a `devdesk_app` los permisos `UPDATE`, `DELETE` y `TRUNCATE`, y `app-role.sql` repite ese `REVOKE` si se vuelve a ejecutar. Además, un trigger rechaza modificaciones y borrados incluso para `neondb_owner`. Para borrar el registro habría que quitar el trigger con un cambio de esquema, que solo puede hacer el dueño y que queda en una migración revisada.

### 7.1. Crear el rol o cambiar su contraseña

El script es idempotente: sirve para crearlo y para rotar la contraseña.

1. Cargar la URL del dueño (como en 2.4) y generar una contraseña nueva sin mostrarla:

   ```powershell
   $env:APP_PASSWORD = node -e "console.log(require('crypto').randomBytes(30).toString('base64url'))"
   ```

2. Ejecutar el script con el rol dueño:

   ```powershell
   Get-Content database/roles/app-role.sql | docker run --rm -i -e PRODUCTION_DATABASE_URL -e APP_PASSWORD postgres:18 sh -c 'psql "$PRODUCTION_DATABASE_URL" -v ON_ERROR_STOP=1 -v app_password="$APP_PASSWORD" -f -'
   ```

3. Armar la URL de `devdesk_app` (mismo host y base que la del dueño, otro usuario y contraseña) y guardarla en `/devdesk/prod/database-url` con `aws ssm put-parameter --type SecureString --overwrite`.

4. Reciclar la Lambda para que tome la URL nueva (lee los secretos al arrancar): cualquier cambio de configuración, por ejemplo la descripción, crea instancias nuevas.

   ```powershell
   aws lambda update-function-configuration --function-name devdesk-api --description "DevDesk Express API running on AWS Lambda (recycled AAAA-MM-DD)" --region us-east-2 --profile devdesk
   ```

5. Verificar `/health` y un login en producción. Borrar las variables: `Remove-Item Env:APP_PASSWORD, Env:PRODUCTION_DATABASE_URL`.

### 7.2. Volver atrás

Si la API falla con el usuario nuevo, `/devdesk/prod/database-url` conserva sus versiones anteriores. Restaurar la anterior y reciclar la Lambda:

```powershell
aws ssm get-parameter-history --name /devdesk/prod/database-url --with-decryption --region us-east-2 --profile devdesk
```

Copiar el valor de la versión anterior a un `put-parameter --overwrite` sin pegarlo en ningún chat ni archivo, y repetir el paso 4 de 7.1.
