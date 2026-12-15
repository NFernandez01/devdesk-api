// Parámetros fijos del access token (JWT). Se usan al firmarlo y al
// verificarlo: un token con otro algoritmo, emisor o destinatario se rechaza.
export const JWT_OPTIONS = Object.freeze({
  algorithm: "HS256",
  issuer: "devdesk-api",
  audience: "devdesk-web"
});
