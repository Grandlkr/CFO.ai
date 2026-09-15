import os
import jwt
from dotenv import load_dotenv
from fastapi import Header, HTTPException
from jwt import PyJWKClient

load_dotenv()

SUPABASE_URL = os.environ["SUPABASE_URL"]

# This project signs access tokens with ES256 (asymmetric) rather than the
# legacy shared-secret HS256 scheme -- verified directly against a real
# token's header before writing this. Verifying against the fixed
# SUPABASE_JWT_SECRET (as this function used to) rejects every real login;
# that's exactly why it had never been wired up as a dependency anywhere.
# PyJWKClient fetches + caches Supabase's public signing key(s) by `kid`.
_jwk_client = PyJWKClient(f"{SUPABASE_URL}/auth/v1/.well-known/jwks.json")


def get_current_user(authorization: str | None = Header(default=None)) -> str:
    # A plain required Header(...) makes FastAPI reject a missing header with
    # its own generic 422 before this function body ever runs -- optional +
    # the explicit check below keeps "no auth" a clean 401 either way.
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing or invalid authorization header")

    token = authorization[len("Bearer "):].strip()
    if not token:
        raise HTTPException(status_code=401, detail="Missing or invalid authorization header")

    try:
        signing_key = _jwk_client.get_signing_key_from_jwt(token)
        # leeway=10: PyJWT's default is zero tolerance on iat/nbf/exp, which
        # rejects a token minted moments ago as "not yet valid (iat)" the
        # instant this server's clock is even a few seconds behind
        # Supabase's -- confirmed directly (a token issued 5s in this
        # server's "future" by wall-clock got rejected outright). A few
        # seconds of clock drift between two different servers is normal,
        # not a sign of a forged/expired token.
        payload = jwt.decode(token, signing_key.key, algorithms=["ES256"], audience="authenticated", leeway=10)
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired token")

    user_id = payload.get("sub")  # "sub" is the standard JWT field holding the user's id
    if not user_id:
        raise HTTPException(status_code=401, detail="Invalid or expired token")

    return user_id