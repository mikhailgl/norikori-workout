"""Synthetic signed JWT fixture only; never imported by production create_app."""
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import UUID
import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from workout_mcp.auth import SupabaseTokenVerifier

A="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
B="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
CLIENT="synthetic-workout-app"
BASE="https://identity.example.test"

def fixture(resource):
    key=rsa.generate_private_key(public_exponent=65537,key_size=2048)
    check=SupabaseTokenVerifier(BASE,resource,CLIENT)
    # Inject only the synthetic JWKS key. Actual production JWT verification code runs.
    check.jwks.get_signing_key_from_jwt=lambda _:SimpleNamespace(key=key.public_key())
    def mint(subject=A,**changes):
        timestamp=int(datetime.now(timezone.utc).timestamp())
        claims={"sub":subject,"exp":timestamp+600,"iat":timestamp,"iss":check.issuer,"aud":"authenticated",
                "client_id":CLIENT,"resource":resource,"scope":"profile","role":"authenticated","is_anonymous":False}
        claims.update(changes)
        return jwt.encode(claims,key,algorithm="RS256",headers={"kid":"synthetic"})
    return check,mint
