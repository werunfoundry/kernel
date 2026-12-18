/**
 * Two fake issuers, the same verifier, both pass. Each other guard falls
 * alone: one thing is wrong, and the refusal names it.
 */

import { strict as assert } from "node:assert";
import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, describe, it } from "node:test";

import { exportJWK, exportSPKI, generateKeyPair, SignJWT, type JWK } from "jose";

import { createAttestation, type AttestationConfig, type VerifiedClaims } from "./attest.js";
import { createMcp, tools } from "./mcp.js";
import { protectedResourceOf } from "./protected-resource.js";
import { createApi } from "./server.js";
import type { DomainManifest } from "@werunfoundry/core/manifest/types";
import type { Fingerprinter } from "@werunfoundry/core/runtime/fingerprint";
import type { Database } from "@werunfoundry/core/runtime/run";

type Pair = Awaited<ReturnType<typeof generateKeyPair>>;
type Keys = Pair & { jwk: JWK };

const SCOPE = "act.read";
const servers: Server[] = [];

after(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

async function key(kid: string): Promise<Keys> {
  const pair = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(pair.publicKey)), kid, alg: "RS256", use: "sig" };
  return { ...pair, jwk };
}

function listen(jwks: () => { keys: JWK[] }, algs: string[]): Promise<{ origin: string; jwks: string; hits: { jwks: number; discovery: number } }> {
  const hits = { jwks: 0, discovery: 0 };
  const server = createServer((req, res) => {
    const url = req.url ?? "";
    if (url.startsWith("/.well-known/openid-configuration")) {
      hits.discovery += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id_token_signing_alg_values_supported: algs }));
      return;
    }
    if (url.startsWith("/jwks")) {
      hits.jwks += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(jwks()));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  servers.push(server);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      resolve({ origin, jwks: `${origin}/jwks`, hits });
    });
  });
}

async function sign(privateKey: Pair["privateKey"], issuer: string, claims: Record<string, unknown>, kid: string, alg = "RS256"): Promise<string> {
  const jwt = new SignJWT(claims).setProtectedHeader({ alg, kid }).setIssuer(issuer).setExpirationTime("1h");
  if (typeof claims.aud === "string") jwt.setAudience(claims.aud);
  return jwt.sign(privateKey);
}

const checked = (issuer: string, exp: number, extra: Partial<VerifiedClaims> & Pick<VerifiedClaims, "sub">): VerifiedClaims => ({
  iss: issuer,
  exp,
  ...extra,
});

describe("two issuers, one verifier", () => {
  it("accepts each issuer from its own keys", async () => {
    const a = await key("a");
    const b = await key("b");
    const left = await listen(() => ({ keys: [a.jwk] }), ["RS256"]);
    const right = await listen(() => ({ keys: [b.jwk] }), ["RS256"]);
    const tokenA = await sign(a.privateKey, left.origin, { scope: SCOPE, aud: "audience-a", sub: "person-a", role: "unwanted" }, "a");
    const tokenB = await sign(b.privateKey, right.origin, { scope: "act.other", aud: "audience-b", sub: "person-b" }, "b");
    const verify = createAttestation;
    const claimsA = await verify({ issuer: left.origin, jwks: left.jwks, audience: "audience-a", scopes: [SCOPE] })(tokenA);
    const claimsB = await verify({ issuer: right.origin, jwks: right.jwks, audience: "audience-b", scopes: ["act.other"] })(tokenB);
    assert.equal(typeof claimsA.exp, "number");
    assert.equal(typeof claimsB.exp, "number");
    assert.deepEqual(claimsA, checked(left.origin, claimsA.exp, { sub: "person-a", aud: "audience-a", scope: [SCOPE] }));
    assert.deepEqual(claimsB, checked(right.origin, claimsB.exp, { sub: "person-b", aud: "audience-b", scope: ["act.other"] }));
    assert.equal("role" in claimsA, false);
  });
});

describe("each guard falls alone", () => {
  async function world(algs = ["RS256"]) {
    const signing = await key("k1");
    const published = { current: [signing.jwk] };
    const host = await listen(() => ({ keys: published.current }), algs);
    const config: AttestationConfig = { issuer: host.origin, jwks: host.jwks, audience: "audience", scopes: [SCOPE] };
    const token = (claims: Record<string, unknown> = {}, kid = "k1", alg = "RS256") =>
      sign(signing.privateKey, host.origin, { scope: SCOPE, aud: "audience", sub: "person", role: "unwanted", ...claims }, kid, alg);
    return { signing, published, host, config, token, verify: createAttestation(config) };
  }

  it("refuses alg none, including when the discovery document lists it", async () => {
    const { host, token } = await world(["RS256", "none"]);
    const body = (await token()).split(".")[1];
    const header = Buffer.from(JSON.stringify({ alg: "none", kid: "k1" })).toString("base64url");
    await assert.rejects(
      createAttestation({ issuer: host.origin, jwks: host.jwks, audience: "audience", scopes: [SCOPE] })(`${header}.${body}.`),
      /the algorithm "none" is not accepted/,
    );
  });

  it("refuses an RS256 key presented as HS256 with the public key as the secret", async () => {
    const { signing, host, token } = await world();
    const jwt = await token();
    const body = jwt.split(".")[1];
    const header = Buffer.from(JSON.stringify({ alg: "HS256", kid: "k1" })).toString("base64url");
    const input = `${header}.${body}`;
    // The signature a verifier would accept if it used the public key as an HMAC secret.
    const sig = createHmac("sha256", await exportSPKI(signing.publicKey)).update(input).digest("base64url");
    await assert.rejects(createAttestation({ issuer: host.origin, jwks: host.jwks, audience: "audience", scopes: [SCOPE] })(`${input}.${sig}`), /the algorithm "HS256" is not accepted/);
  });

  it("refuses an audience the host did not name", async () => {
    const { verify, token } = await world();
    await assert.rejects(verify(await token({ aud: "someone-else" })), /the audience is not the one named/);
  });

  it("refuses an issuer the host did not name", async () => {
    const { signing, host } = await world();
    const jwt = await sign(signing.privateKey, "http://issuer.invalid", { scope: SCOPE, aud: "audience" }, "k1");
    await assert.rejects(createAttestation({ issuer: host.origin, jwks: host.jwks, audience: "audience", scopes: [SCOPE] })(jwt), /the issuer is not the one named/);
  });

  it("refuses an expired token", async () => {
    const { signing, verify, host } = await world();
    const jwt = await new SignJWT({ scope: SCOPE })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(host.origin)
      .setAudience("audience")
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(signing.privateKey);
    await assert.rejects(verify(jwt), /the token has expired/);
  });

  it("refuses a token that lacks a scope the host named", async () => {
    const { verify, token } = await world();
    await assert.rejects(verify(await token({ scope: "other" })), /the token does not carry the scope/);
  });

  it("when the host named email, requires a non-empty email claim and returns it (0099)", async () => {
    const { signing, host } = await world();
    const verify = createAttestation({
      issuer: host.origin,
      jwks: host.jwks,
      audience: "audience",
      scopes: [SCOPE, "email"],
    });
    const withEmail = await sign(
      signing.privateKey,
      host.origin,
      { scope: `${SCOPE} email`, aud: "audience", sub: "person", email: "ops@example.com" },
      "k1",
    );
    const claims = await verify(withEmail);
    assert.deepEqual(claims, checked(host.origin, claims.exp, { sub: "person", aud: "audience", scope: [SCOPE, "email"], email: "ops@example.com" }));
    const without = await sign(
      signing.privateKey,
      host.origin,
      { scope: `${SCOPE} email`, aud: "audience", sub: "person" },
      "k1",
    );
    await assert.rejects(verify(without), /the token carries no email/);
  });

  it("ignores an email claim when the host did not name that scope", async () => {
    const { verify, token } = await world();
    const claims = await verify(await token({ email: "ops@example.com" }));
    assert.equal("email" in claims, false);
  });

  it("refuses a signature from a key the set does not hold", async () => {
    const { host } = await world();
    const other = await key("other");
    const jwt = await sign(other.privateKey, host.origin, { scope: SCOPE, aud: "audience" }, "other");
    await assert.rejects(createAttestation({ issuer: host.origin, jwks: host.jwks, audience: "audience", scopes: [SCOPE] })(jwt), /the signing key is not in the set/);
  });

  it("accepts a rotated key with no change to the configuration", async () => {
    const { signing, published, host, verify, token } = await world();
    const first = await verify(await token());
    assert.equal(first.iss, host.origin);
    assert.equal(host.hits.jwks, 1);
    const next = await key("k2");
    published.current = [next.jwk];
    const rotated = await sign(next.privateKey, host.origin, { scope: SCOPE, aud: "audience", sub: "person" }, "k2");
    const second = await verify(rotated);
    assert.deepEqual(second, checked(host.origin, second.exp, { sub: "person", aud: "audience", scope: [SCOPE] }));
    assert.equal(host.hits.jwks, 2);
    assert.equal(host.hits.discovery, 1);
    assert.ok(signing.jwk.kid === "k1");
  });
});

describe("the configuration", () => {
  it("refuses when the audience and the scope are both omitted, and accepts the issuer alone only when the host names it", async () => {
    const signing = await key("k1");
    const host = await listen(() => ({ keys: [signing.jwk] }), ["RS256"]);
    const token = await sign(signing.privateKey, host.origin, { sub: "person" }, "k1");
    await assert.rejects(
      createAttestation({ issuer: host.origin, jwks: host.jwks })(token),
      /the audience and the scope are omitted, and the issuer alone is not the check/,
    );
    assert.equal(host.hits.jwks, 0);
    const claims = await createAttestation({ issuer: host.origin, jwks: host.jwks, issuerAlone: true })(token);
    assert.deepEqual(claims, checked(host.origin, claims.exp, { sub: "person" }));
    assert.equal("aud" in claims || "scope" in claims, false);
  });

  it("refuses a token that carries no identity", async () => {
    const signing = await key("k1");
    const host = await listen(() => ({ keys: [signing.jwk] }), ["RS256"]);
    const token = await sign(signing.privateKey, host.origin, { scope: SCOPE, aud: "audience" }, "k1");
    await assert.rejects(
      createAttestation({ issuer: host.origin, jwks: host.jwks, audience: "audience", scopes: [SCOPE] })(token),
      /the token carries no identity/,
    );
  });
});

describe("the protected resource", () => {
  const audience = "http://resource.example/mcp";

  it("builds the document and the path from the audience", () => {
    const published = protectedResourceOf("http://issuer.example", audience, [SCOPE]);
    assert.equal(published.pathname, "/.well-known/oauth-protected-resource/mcp");
    assert.equal(published.url, "http://resource.example/.well-known/oauth-protected-resource/mcp");
    assert.deepEqual(published.document, {
      resource: audience,
      authorization_servers: ["http://issuer.example"],
      scopes_supported: [SCOPE],
    });
    assert.equal(JSON.stringify(published.document).includes("jwks"), false);
  });

  it("serves the document with no token, and still requires one for a read", async () => {
    const signing = await key("k1");
    const host = await listen(() => ({ keys: [signing.jwk] }), ["RS256"]);
    const attestation: AttestationConfig = { issuer: host.origin, jwks: host.jwks, audience, scopes: [SCOPE] };
    const api = createServer(
      createApi({
        db: {} as Database,
        fingerprints: {} as Fingerprinter,
        domains: [] as DomainManifest[],
        token: "t".repeat(40),
        attestation,
      }),
    );
    servers.push(api);
    await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
    const document = await fetch(`${origin}/.well-known/oauth-protected-resource/mcp`);
    assert.equal(document.status, 200);
    assert.deepEqual(await document.json(), {
      resource: audience,
      authorization_servers: [host.origin],
      scopes_supported: [SCOPE],
    });
    const health = await fetch(`${origin}/v1/health`);
    assert.equal(health.status, 401);
  });

  it("challenges a request with no token, admits a verified one to the read tools, and refuses a different audience", async () => {
    const signing = await key("k1");
    const host = await listen(() => ({ keys: [signing.jwk] }), ["RS256"]);
    const attestation: AttestationConfig = { issuer: host.origin, jwks: host.jwks, audience, scopes: [SCOPE] };
    const instance = "t".repeat(40);
    const mcp = createServer(
      createMcp({
        db: {} as Database,
        fingerprints: {} as Fingerprinter,
        domains: [] as DomainManifest[],
        token: instance,
        attestation,
      }),
    );
    servers.push(mcp);
    await new Promise<void>((resolve) => mcp.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(mcp.address() as AddressInfo).port}`;
    const challenge = `Bearer resource_metadata="http://resource.example/.well-known/oauth-protected-resource/mcp"`;
    const post = (authorization: string | undefined, method: string) =>
      fetch(origin, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(authorization ? { authorization } : {}),
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: method === "tools/list" ? {} : { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "witness", version: "0" } } }),
      });

    const bare = await post(undefined, "initialize");
    assert.equal(bare.status, 401);
    assert.equal(bare.headers.get("www-authenticate"), challenge);
    assert.equal(host.hits.jwks, 0);

    const lines: string[] = [];
    const previous = console.log;
    console.log = (...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    };
    let wrongStatus = 0;
    try {
      const other = await sign(signing.privateKey, host.origin, { scope: SCOPE, aud: "http://other.example/mcp" }, "k1");
      const wrong = await post(`Bearer ${other}`, "initialize");
      wrongStatus = wrong.status;
    } finally {
      console.log = previous;
    }
    assert.equal(wrongStatus, 401);
    assert.match(lines.join("\n"), /the audience is not the one named/);

    const jwt = await sign(signing.privateKey, host.origin, { scope: SCOPE, aud: audience, sub: "person" }, "k1");
    const listed = await post(`Bearer ${jwt}`, "tools/list");
    assert.equal(listed.status, 200, await listed.clone().text());
    const body = (await listed.json()) as { result?: { tools?: { name: string }[] } };
    const names = (body.result?.tools ?? []).map((tool) => tool.name).sort();
    assert.deepEqual(names, tools.map((tool) => tool.name).sort());
    assert.equal(names.includes("approve"), true);
    assert.equal(names.length, tools.length);
    assert.ok(tools.length > 5);

    const opened = await post(`Bearer ${instance}`, "initialize");
    assert.equal(opened.status, 200);
  });
});
