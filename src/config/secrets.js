import "dotenv/config";
import {
  SSMClient,
  GetParameterCommand
} from "@aws-sdk/client-ssm";

const ssm = new SSMClient({});

async function loadSecret(environmentVariable, parameterVariable) {
  // Desarrollo local: utilizar el valor del archivo .env.
  const localValue = process.env[environmentVariable];

  if (localValue) {
    return localValue;
  }

  // AWS Lambda: recuperar el secreto desde Parameter Store.
  const parameterName = process.env[parameterVariable];

  if (!parameterName) {
    return null;
  }

  const response = await ssm.send(
    new GetParameterCommand({
      Name: parameterName,
      WithDecryption: true
    })
  );

  const value = response.Parameter?.Value;

  if (!value) {
    throw new Error(
      `The parameter ${parameterName} does not contain a value`
    );
  }

  return value;
}

// Un secreto corto se puede adivinar por fuerza bruta: con un JWT_SECRET
// débil, cualquiera podría firmar tokens válidos. Se exige un mínimo al
// arrancar para que el error aparezca en el deploy y no en producción.
const MIN_SECRET_LENGTH = 32;

function requireStrongSecret(name, value) {
  if (value && value.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `${name} must contain at least ${MIN_SECRET_LENGTH} characters`
    );
  }

  return value;
}

export const databaseUrl = await loadSecret(
  "DATABASE_URL",
  "DATABASE_URL_PARAMETER"
);

export const jwtSecret = requireStrongSecret(
  "JWT_SECRET",
  await loadSecret("JWT_SECRET", "JWT_SECRET_PARAMETER")
);

export const refreshRotationSecret = requireStrongSecret(
  "REFRESH_ROTATION_SECRET",
  await loadSecret(
    "REFRESH_ROTATION_SECRET",
    "REFRESH_ROTATION_SECRET_PARAMETER"
  )
);
