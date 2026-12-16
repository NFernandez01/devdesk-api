// Se carga antes de cualquier test (npm test usa --import con este archivo).
// Los tests crean y borran datos: si la base configurada no es local, se
// cancela todo antes de conectarse. Sin esta protección, un .env con la URL
// de producción haría que `npm test` escriba en producción.
import "dotenv/config";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

// Hosts extra permitidos (por ejemplo, el nombre de un servicio de Docker),
// separados por comas.
const extraHosts = (process.env.TEST_DATABASE_ALLOWED_HOSTS ?? "")
  .split(",")
  .map((host) => host.trim().toLowerCase())
  .filter(Boolean);

function targetHost() {
  if (process.env.DATABASE_URL) {
    try {
      return new URL(process.env.DATABASE_URL).hostname.toLowerCase();
    } catch {
      return "(DATABASE_URL inválida)";
    }
  }

  // Sin URL local, la app la buscaría en Parameter Store: nunca en tests.
  if (process.env.DATABASE_URL_PARAMETER) {
    return "(Parameter Store)";
  }

  return (process.env.DB_HOST ?? "").toLowerCase() || "(sin configurar)";
}

const host = targetHost();

if (!LOCAL_HOSTS.has(host) && !extraHosts.includes(host)) {
  console.error(
    [
      "",
      `Tests cancelados: la base configurada no es local (host: ${host}).`,
      "Los tests escriben y borran datos. Apuntá DATABASE_URL (o DB_HOST) a una",
      "base local, o agregá el host a TEST_DATABASE_ALLOWED_HOSTS si es de prueba.",
      ""
    ].join("\n")
  );
  process.exit(1);
}

// Los avisos de vencimiento del SLA se buscan solos al consultar avisos o
// colas. En los tests se apagan: un barrido en medio de otro archivo de
// tests podría avisar de incidentes ajenos. tests/sla.test.js lo llama
// directamente.
process.env.SLA_ALERTS_AUTO ??= "false";
