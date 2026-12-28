/**
 * Server-only helper that exchanges a tenant PAT for a short-lived user bearer token
 * via POST /api/Token/user-exchange (RFC 8693 token exchange). Never run this in a browser.
 *
 * Request:  Authorization: PAT <pat>
 *           { grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
 *             subject_token: <external user id>,
 *             subject_token_type: "urn:hartren:params:oauth:token-type:user-id",
 *             scope?: "reporting" }
 * Response: { access_token, token_type: "Bearer", expires_in, refresh_token?, scope? }
 */
export const TOKEN_EXCHANGE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:token-exchange";
export const USER_ID_TOKEN_TYPE = "urn:hartren:params:oauth:token-type:user-id";
export interface UserExchangeInput {
  readonly apiBaseUrl: string;
  readonly pat: string;
  readonly externalUserId: string;
  readonly email?: string;
  readonly name?: string;
  readonly scopes?: readonly string[];
  readonly fetchImpl?: typeof fetch;
}

export interface UserExchangeResult {
  readonly accessToken: string;
  readonly expiresIn: number;
  readonly tokenType: string;
}

export async function exchangeUserToken(input: UserExchangeInput): Promise<UserExchangeResult> {
  const fetchFn = input.fetchImpl ?? globalThis.fetch;
  const base = input.apiBaseUrl.replace(/\/+$/, "");
  const response = await fetchFn(`${base}/Token/user-exchange`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `PAT ${input.pat}`,
    },
    body: JSON.stringify({
      grant_type: TOKEN_EXCHANGE_GRANT_TYPE,
      subject_token: input.externalUserId,
      subject_token_type: USER_ID_TOKEN_TYPE,
      ...(input.scopes && input.scopes.length > 0 ? { scope: input.scopes.join(" ") } : {}),
    }),
  });

  if (!response.ok) {
    throw new Error(`Token exchange failed with HTTP ${response.status}`);
  }

  const body = (await response.json()) as Record<string, unknown>;
  const accessToken =
    typeof body["access_token"] === "string"
      ? body["access_token"]
      : typeof body["accessToken"] === "string"
        ? body["accessToken"]
        : "";
  if (!accessToken) {
    throw new Error("Token exchange response did not include an access token.");
  }
  const expiresIn =
    typeof body["expires_in"] === "number"
      ? body["expires_in"]
      : typeof body["expiresIn"] === "number"
        ? body["expiresIn"]
        : 900;
  return {
    accessToken,
    expiresIn,
    tokenType: typeof body["token_type"] === "string" ? body["token_type"] : "Bearer",
  };
}
