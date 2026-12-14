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

export const databaseUrl = await loadSecret(
  "DATABASE_URL",
  "DATABASE_URL_PARAMETER"
);

export const jwtSecret = await loadSecret(
  "JWT_SECRET",
  "JWT_SECRET_PARAMETER"
);

export const refreshRotationSecret = await loadSecret(
  "REFRESH_ROTATION_SECRET",
  "REFRESH_ROTATION_SECRET_PARAMETER"
);
