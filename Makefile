# Build de la Lambda (sam build usa este target: BuildMethod makefile).
#
# Lista blanca: al paquete solo va lo que se ejecuta en producción.
# Tests, docs, migraciones, políticas IAM, workflows y cualquier .env
# quedan afuera. Las dependencias se instalan desde package-lock.json,
# sin las de desarrollo.

build-DevDeskFunction:
	cp -R src package.json package-lock.json "$(ARTIFACTS_DIR)/"
	cd "$(ARTIFACTS_DIR)" && npm ci --omit=dev --no-audit --no-fund
