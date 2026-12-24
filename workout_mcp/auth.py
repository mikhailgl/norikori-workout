from dataclasses import dataclass
from uuid import UUID

import jwt
from jwt import PyJWKClient
from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.auth.provider import AccessToken
from starlette.concurrency import run_in_threadpool


class SupabaseTokenVerifier:
    """Accept only Supabase OAuth tokens explicitly issued for this MCP resource."""

    def __init__(self, supabase_url: str, resource_url: str, client_id: str):
        self.issuer = f"{supabase_url.rstrip('/')}/auth/v1"
        self.resource_url = resource_url
        self.client_id = client_id
        self.jwks = PyJWKClient(f"{self.issuer}/.well-known/jwks.json", timeout=10)

    async def verify_token(self, token: str) -> AccessToken | None:
        if not isinstance(token, str) or len(token)>8192:return None
        try:
            key = await run_in_threadpool(self.jwks.get_signing_key_from_jwt, token)
            claims = jwt.decode(
                token, key.key, algorithms=["RS256", "ES256"],
                issuer=self.issuer, audience="authenticated",
                options={"require": ["sub", "exp", "iat", "iss", "aud", "client_id", "resource"]},
            )
            subject = str(UUID(claims["sub"]))
            scopes = claims.get("scope", "").split()
            if (
                claims["client_id"] != self.client_id
                or claims["resource"] != self.resource_url
                or claims.get("role") != "authenticated"
                or claims.get("is_anonymous") is True
                or "profile" not in scopes
            ):
                return None
            return AccessToken(
                token=token, subject=subject, client_id=self.client_id,
                scopes=scopes, expires_at=claims["exp"],
                resource=self.resource_url, claims=claims,
            )
        except (jwt.PyJWTError, ValueError, TypeError, AttributeError, RecursionError):
            return None


@dataclass(frozen=True)
class Identity:
    user_id: str
    access_token: str


def current_identity() -> Identity:
    token = get_access_token()
    if not token or not token.subject:
        raise PermissionError("Connect your NoriKori account before using this tool.")
    return Identity(user_id=str(UUID(token.subject)), access_token=token.token)
