/**
 * A verifier for one attestation (the annex on the four values).
 *
 * The host names the issuer, where the signing keys are read, the audience,
 * and the scopes. Nothing else is configured. What comes back is the claims
 * that were checked. The host translates them. This module does not build
 * an actor.
 *
 * `jose` verifies the signature for an algorithm the caller has already
 * accepted. The token does not choose it.
 */

import { createLocalJWKSet, decodeProtectedHeader, errors, jwtVerify, type JWK, type JWTPayload } from "jose";

/** The four values, and the one named fallback. Audience and scopes may be omitted. */
export type AttestationConfig = {
  issuer: string;
  /** Where the signing keys are read. The host names it. */
  jwks: string;
  audience?: string;
  /** The scopes this act requires. A scope is not a right. */
  scopes?: readonly string[];
  /**
   * The host named the issuer alone as the check. It is reached only when
   * the token carries no audience and the host named no scope.
   */
  issuerAlone?: boolean;
};

/** The claims that were checked, and no others. */
export type VerifiedClaims = {
  iss: string;
  exp: number;
  /** The identity the issuer signed. Written as actorId for an attested approve (0093). */
  sub: string;
  /**
   * Operator email when the host named the `email` scope and the token carried
   * a non-empty claim (0099). Written as actorLabel. Absent otherwise.
   */
  email?: string;
  aud?: string;
  scope?: string[];
};

type KeySet = { keys: JWK[] };

const discoveryOf = (issuer: string): string => {
  const base = issuer.endsWith("/") ? issuer : `${issuer}/`;
  return new URL(".well-known/openid-configuration", base).href;
};

const algorithmsOf = (body: unknown): string[] => {
  const list =
    typeof body === "object" && body !== null
      ? (body as Record<string, unknown>).id_token_signing_alg_values_supported
      : undefined;
  if (!Array.isArray(list) || !list.every((a) => typeof a === "string")) {
    throw new Error("the discovery document declares no signing algorithm");
  }
  // `none` is never a signature, including when the document lists it.
  const accepted = list.filter((a) => a !== "none");
  if (accepted.length === 0) throw new Error("the discovery document declares no signing algorithm");
  return accepted;
};

const keySetOf = (body: unknown): KeySet => {
  const keys = typeof body === "object" && body !== null ? (body as Record<string, unknown>).keys : undefined;
  if (!Array.isArray(keys)) throw new Error("the signing keys could not be read");
  return { keys: keys as JWK[] };
};

async function readJson(url: string): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error("the issuer could not be read");
  return response.json() as Promise<unknown>;
}

const scopesIn = (payload: JWTPayload): string[] => {
  const scope = payload.scope;
  if (typeof scope === "string") return scope.split(" ").filter((s) => s !== "");
  if (Array.isArray(scope) && scope.every((s) => typeof s === "string")) return scope;
  return [];
};

const hasAudience = (payload: JWTPayload): boolean => {
  const aud = payload.aud;
  return (typeof aud === "string" && aud !== "") || (Array.isArray(aud) && aud.length > 0);
};

/**
 * One verifier for one host configuration. The key set is remembered, and
 * read again when a `kid` is not in it: a rotation needs no new configuration.
 */
export function createAttestation(config: AttestationConfig): (token: string) => Promise<VerifiedClaims> {
  const issuer = config.issuer.trim();
  const jwksUrl = config.jwks.trim();
  const audience = config.audience?.trim() ?? "";
  const scopes = (config.scopes ?? []).map((s) => s.trim()).filter((s) => s !== "");
  if (issuer === "" || jwksUrl === "") throw new Error("the issuer and where its keys are read are required");

  let allowed: string[] | undefined;
  let keys: KeySet | undefined;

  const algorithms = async (): Promise<string[]> => {
    allowed ??= algorithmsOf(await readJson(discoveryOf(issuer)));
    return allowed;
  };

  const keySet = async (kid: string | undefined): Promise<KeySet> => {
    keys ??= keySetOf(await readJson(jwksUrl));
    if (kid !== undefined && !keys.keys.some((k) => k.kid === kid)) {
      keys = keySetOf(await readJson(jwksUrl));
    }
    if (kid !== undefined && !keys.keys.some((k) => k.kid === kid)) {
      throw new Error("the signing key is not in the set");
    }
    return keys;
  };

  return async (token) => {
    // Omitting both is a refusal. It is not a silent choice of the issuer alone.
    if (audience === "" && scopes.length === 0 && config.issuerAlone !== true) {
      throw new Error("the audience and the scope are omitted, and the issuer alone is not the check");
    }
    const allow = await algorithms();
    let header: { alg?: string; kid?: string };
    try {
      header = decodeProtectedHeader(token);
    } catch {
      throw new Error("the token could not be read");
    }
    const alg = header.alg ?? "";
    if (!allow.includes(alg)) throw new Error(`the algorithm "${alg}" is not accepted`);

    const set = await keySet(header.kid);
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, createLocalJWKSet(set), {
        algorithms: [alg],
        issuer,
        ...(audience !== "" ? { audience } : {}),
      }));
    } catch (error) {
      if (error instanceof errors.JWTExpired) throw new Error("the token has expired");
      if (error instanceof errors.JWTClaimValidationFailed && error.claim === "iss") {
        throw new Error("the issuer is not the one named");
      }
      if (error instanceof errors.JWTClaimValidationFailed && error.claim === "aud") {
        throw new Error("the audience is not the one named");
      }
      throw new Error("the signature was not verified");
    }

    if (audience === "" && hasAudience(payload)) {
      throw new Error("the token carries an audience and the host named none");
    }
    const carried = scopesIn(payload);
    if (scopes.length > 0 && scopes.some((s) => !carried.includes(s))) {
      throw new Error("the token does not carry the scope");
    }

    const exp = payload.exp;
    const iss = payload.iss;
    const sub = payload.sub;
    if (typeof iss !== "string" || typeof exp !== "number") throw new Error("the token was refused");
    // The identity the issuer signed. Without it there is nobody to write as actorId.
    if (typeof sub !== "string" || sub.trim() === "") throw new Error("the token carries no identity");
    // Same gesture as sub (0099): when the host named email, the claim is checked.
    let email: string | undefined;
    if (scopes.includes("email")) {
      const carried = payload.email;
      if (typeof carried !== "string" || carried.trim() === "") {
        throw new Error("the token carries no email");
      }
      email = carried.trim();
    }
    return {
      iss,
      exp,
      sub,
      ...(email !== undefined ? { email } : {}),
      ...(audience !== "" ? { aud: audience } : {}),
      ...(scopes.length > 0 ? { scope: scopes } : {}),
    };
  };
}
