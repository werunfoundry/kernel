/**
 * The protected-resource document, built from the values the host named.
 * The path is the audience's own path with the well-known prefix inserted.
 * No URL is written here.
 */

export type ProtectedResource = {
  /** The path a rewrite sends to the API entry. */
  pathname: string;
  /** The absolute URL a challenge names. */
  url: string;
  document: {
    resource: string;
    authorization_servers: string[];
    scopes_supported?: string[];
  };
};

/**
 * RFC 9728 inserts `/.well-known/oauth-protected-resource` between the host
 * and the resource path. `https://resource.example/mcp` is published at
 * `https://resource.example/.well-known/oauth-protected-resource/mcp`.
 */
export function protectedResourceOf(issuer: string, audience: string, scopes?: readonly string[]): ProtectedResource {
  let resource: URL;
  try {
    resource = new URL(audience);
  } catch {
    throw new Error("the audience is not a URL");
  }
  if (resource.protocol !== "http:" && resource.protocol !== "https:") throw new Error("the audience is not a URL");
  const tail = resource.pathname === "/" ? "" : resource.pathname.replace(/\/$/, "");
  const pathname = `/.well-known/oauth-protected-resource${tail}`;
  const named = (scopes ?? []).filter((scope) => scope !== "");
  return {
    pathname,
    url: new URL(pathname, resource.origin).href,
    document: {
      resource: audience,
      authorization_servers: [issuer],
      ...(named.length > 0 ? { scopes_supported: [...named] } : {}),
    },
  };
}

/** The document, when the host named an audience. Absent one, there is no resource to publish. */
export function resourceOf(config: { issuer: string; audience?: string; scopes?: readonly string[] } | undefined): ProtectedResource | undefined {
  if (!config?.audience) return undefined;
  return protectedResourceOf(config.issuer, config.audience, config.scopes);
}
