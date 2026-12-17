# Permisos de AWS

Quién puede hacer qué en la cuenta de AWS de DevDesk. Las políticas están versionadas en la raíz del repo; **el repo es la referencia, pero AWS no las toma solas**: cada cambio se aplica a mano (ver abajo) y conviene compararlas después.

| Rol | Quién lo usa | Política | Puede |
|---|---|---|---|
| `DevDeskGitHubActionsDeployRole` | GitHub Actions, solo desde `main` de este repo (OIDC, `github-oidc-trust-policy.json`) | `github-actions-deploy-policy.json` | Subir el paquete a S3 y crear o ejecutar change sets del stack `devdesk-api`. Le pasa el trabajo a CloudFormation. Leer `/devdesk/prod/migrations-database-url` para aplicar las migraciones antes del deploy: quien pueda cambiar el workflow en `main` puede cambiar el esquema de producción. |
| `DevDeskCloudFormationExecutionRole` | CloudFormation (`cloudformation-trust-policy.json`) | `cloudformation-execution-policy.json` | Crear y actualizar la Lambda, la HTTP API y el rol de la Lambda, **siempre dentro del techo** |
| `devdesk-api-DevDeskFunctionRole-*` | La Lambda (lo crea SAM) | Logs y `ssm:GetParameter` de sus 3 secretos | Escribir sus logs y leer `database-url`, `jwt-secret` y `refresh-rotation-secret` |

## Techo de permisos de la Lambda (permissions boundary)

`lambda-permissions-boundary-policy.json` se publica como la política gestionada `DevDeskLambdaPermissionsBoundary` y se asigna al rol de la Lambda desde `template.yaml`. Es un **techo**: los permisos efectivos de la Lambda son lo que dicen sus políticas **y** el techo a la vez.

**Por qué:** CloudFormation puede escribir las políticas del rol de la Lambda. Sin techo, un template malicioso mergeado a `main` podría darle permisos de administrador y, desde el código, leer la URL de migraciones o tocar cualquier recurso. Con el techo:

- La Lambda nunca supera "escribir sus logs y leer sus 3 secretos", tenga las políticas que tenga.
- CloudFormation solo puede crear el rol o cambiar sus políticas si el rol tiene este techo, y no puede quitarlo ni reemplazarlo por otro. `tests/template-security.test.js` controla ambas cosas en el repo.
- Nadie del flujo de deploy puede editar la política techo: no tienen permisos sobre políticas gestionadas.

Si la Lambda necesita un permiso nuevo (por ejemplo, otro parámetro de SSM), hay que agregarlo **en su política (template) y en el techo**. Si solo se agrega en el template, AWS lo niega.

## Aplicar un cambio de política

```powershell
aws iam put-role-policy --role-name DevDeskCloudFormationExecutionRole --policy-name DevDeskCloudFormationExecutionPolicy --policy-document file://cloudformation-execution-policy.json --profile devdesk
```

```powershell
aws iam put-role-policy --role-name DevDeskGitHubActionsDeployRole --policy-name DevDeskGitHubActionsDeployPolicy --policy-document file://github-actions-deploy-policy.json --profile devdesk
```

Para el techo (política gestionada), crear una versión nueva y marcarla como predeterminada (se guardan hasta 5; borrar la más vieja si hace falta):

```powershell
aws iam create-policy-version --policy-arn arn:aws:iam::970085859917:policy/DevDeskLambdaPermissionsBoundary --policy-document file://lambda-permissions-boundary-policy.json --set-as-default --profile devdesk
```

Antes de aplicar, se puede probar con el simulador de IAM (`aws iam simulate-custom-policy`), que no cambia nada.
