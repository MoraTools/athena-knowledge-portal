"""Sign-in with Kleis (OIDC code flow, PKCE S256, ES256 ID tokens); on only when ATHENA_KLEIS_URL is set.

mozilla-django-oidc does the code flow. It decodes the ID token without the audience and the issuer, so
KleisBackend checks both. Users are matched only by KleisLink.subject (the ID token sub), never by email.
api_token_user checks the access tokens of the Kleis CLI for the REST API (ATHENA_KLEIS_API_TOKENS).
"""
import logging
from datetime import UTC, datetime, timedelta
from threading import Lock
from time import monotonic
from urllib.parse import urlencode

import jwt
import requests
from django.conf import settings
from django.contrib import messages
from django.contrib.auth.backends import ModelBackend
from django.contrib.sessions.models import Session
from django.core.exceptions import SuspiciousOperation
from django.http import HttpResponseRedirect
from django.shortcuts import render
from django.utils import timezone
from mozilla_django_oidc.auth import OIDCAuthenticationBackend
from mozilla_django_oidc.views import OIDCAuthenticationCallbackView

from .models import KleisLink

LOGGER = logging.getLogger(__name__)

# Kleis roles of Athena, highest first. Edit areas (permissions and groups) stay in Athena and are not changed.
ROLES = ('admin', 'editor', 'reader')
SIGN_IN_FAILED = 'No se pudo iniciar sesión con Kleis. Intente de nuevo.'
STALE_AFTER = timedelta(hours=24)
KEYS_MAX_AGE, KEYS_RETRY_AFTER = 15 * 60, 30  # Seconds. A leaked key that Kleis removed works at most 15 minutes.


def top_role(roles):
    """The highest Athena role in a Kleis roles list; None when there is no list or no known role."""
    if not isinstance(roles, list):
        return None
    return next((role for role in ROLES if role in roles), None)


def apply_role(user, role):
    """admin: superuser and staff; editor: staff only; reader: neither. Never touches the password: API keys
    (ApiKey.password_digest) depend on its hash."""
    user.is_superuser, user.is_staff = role == 'admin', role in ('admin', 'editor')
    user.save(update_fields=['is_superuser', 'is_staff'])
    KleisLink.objects.filter(user=user).update(role=role, checked_at=timezone.now())


def service_token():
    """A client_credentials bearer token for the Kleis APIs (5 minutes); raises on any failure."""
    reply = requests.post(f'{settings.ATHENA_KLEIS_URL}/token', data={'grant_type': 'client_credentials'},
                          auth=(settings.OIDC_RP_CLIENT_ID, settings.OIDC_RP_CLIENT_SECRET), timeout=10)
    reply.raise_for_status()
    token = reply.json()['access_token']
    if not isinstance(token, str) or not token:
        raise ValueError('no access token')
    return token


def end_user_sessions(user):
    """Deletes every session of the user (database sessions keep the user id only in the encoded data)."""
    user_id = str(user.pk)
    keys = [session.session_key for session in Session.objects.filter(expire_date__gt=timezone.now())
            if session.get_decoded().get('_auth_user_id') == user_id]
    Session.objects.filter(session_key__in=keys).delete()
    return len(keys)


class KleisBackend(OIDCAuthenticationBackend):
    def authenticate(self, request, **kwargs):
        if 'nonce' not in kwargs:  # Only the callback view signs in through Kleis; never a password form.
            return None
        return super().authenticate(request, **kwargs)

    # The library's get_user returns inactive users too; Django's keeps them signed out.
    get_user = ModelBackend.get_user

    def get_userinfo(self, access_token, id_token, payload):
        """Kleis has no UserInfo endpoint: the claims are the verified ID token, after the checks the library skips."""
        if payload.get('iss') != settings.ATHENA_KLEIS_URL:
            raise SuspiciousOperation('The Kleis ID token has another issuer.')
        if payload.get('aud') not in (self.OIDC_RP_CLIENT_ID, [self.OIDC_RP_CLIENT_ID]):
            raise SuspiciousOperation('The Kleis ID token has another audience.')
        return payload

    def verify_claims(self, claims):
        return isinstance(claims.get('sub'), str) and bool(claims['sub']) and top_role(claims.get('roles')) is not None

    def describe_user_by_claims(self, claims):
        return f"Kleis subject {claims.get('sub')}"

    def filter_users_by_claims(self, claims):
        users = self.UserModel.objects.filter(kleis_link__subject=claims['sub'])
        if not users:
            self.request.kleis_refusal = 'not-linked'
        return users

    def update_user(self, user, claims):
        apply_role(user, top_role(claims['roles']))
        return user


class BreakGlassBackend(ModelBackend):
    """With Kleis on, a password signs in only ATHENA_BREAKGLASS_USERNAME, and only on /accounts/local-login/."""

    def authenticate(self, request, username=None, password=None, **kwargs):
        allowed = settings.ATHENA_BREAKGLASS_USERNAME
        if not allowed or username != allowed or request is None or request.path != '/accounts/local-login/':
            return None
        return super().authenticate(request, username=username, password=password, **kwargs)


class TokenInvalid(Exception):
    """Not a good Kleis access token for Athena (401)."""


class TokenForbidden(Exception):
    """A good token of a person without access to Athena (403)."""


class SigningKeys:
    """The Kleis signing keys, cached per process. Not PyJWKClient: it reads the JWKS again for every unknown kid."""

    def __init__(self):
        self.lock, self.tried_at = Lock(), float('-inf')
        self.cache = {}, float('-inf')  # The keys and their time in one tuple: get() reads it without the lock.

    def cached(self, kid):
        keys, read_at = self.cache
        return keys.get(kid) if monotonic() - read_at <= KEYS_MAX_AGE else None

    def get(self, kid):
        """The key; None when it is unknown or Kleis did not answer for 15 minutes."""
        key = self.cached(kid)
        if key is None:
            with self.lock:
                key = self.cached(kid)  # Another thread may have read the keys during the wait.
                now = monotonic()
                if key is None and now - self.tried_at >= KEYS_RETRY_AFTER:
                    self.tried_at = now
                    try:
                        self.cache = self.read(), now
                    except (requests.RequestException, jwt.PyJWTError, ValueError, KeyError, TypeError, AttributeError) as error:
                        LOGGER.warning('Kleis signing keys not read: %s', type(error).__name__)
                    key = self.cached(kid)
        return key

    @staticmethod
    def read():
        reply = requests.get(settings.OIDC_OP_JWKS_ENDPOINT, timeout=5, allow_redirects=False)
        if reply.status_code != 200:
            raise requests.HTTPError(f'HTTP {reply.status_code}')
        return {key['kid']: jwt.algorithms.ECAlgorithm.from_jwk(key) for key in reply.json()['keys']
                if key.get('kty') == 'EC' and key.get('crv') == 'P-256' and key.get('kid')}


SIGNING_KEYS = SigningKeys()


def api_token_user(token):
    """The user and the claims (iat and exp as datetimes) of a Kleis CLI access token; TokenInvalid or TokenForbidden.

    The user has the lower of the token's role and the role in Athena, in memory only: NEVER save it.
    """
    try:
        header = jwt.get_unverified_header(token)
        # An ID token has the same key, issuer and audience: only its typ (JWT) is different.
        if header.get('typ') != 'at+jwt' or header.get('alg') != 'ES256' or not header.get('kid'):
            raise TokenInvalid
        key = SIGNING_KEYS.get(header['kid'])
        if key is None:
            raise TokenInvalid
        claims = jwt.decode(token, key, algorithms=['ES256'], issuer=settings.ATHENA_KLEIS_URL,
                            audience=settings.OIDC_RP_CLIENT_ID, leeway=60,
                            options={'strict_aud': True, 'require': ['iss', 'aud', 'sub', 'iat', 'exp']})
        if not claims['sub'] or not isinstance(claims.get('client_id'), str) or not claims['client_id']:
            raise TokenInvalid
        claims.update({name: datetime.fromtimestamp(claims[name], UTC) for name in ('iat', 'exp')})
        link = KleisLink.objects.select_related('user').filter(subject=claims['sub']).first()
    except (jwt.PyJWTError, ValueError, TypeError, OverflowError, OSError):
        raise TokenInvalid from None  # The library's message can hold parts of the token.
    role = top_role(claims.get('roles'))
    if link is None or not link.user.is_active or role is None:
        raise TokenForbidden
    # A read key of a superuser reads every restricted article; a reader token must not, also before Athena has
    # applied the lower role.
    user = link.user
    user.is_superuser, user.is_staff = user.is_superuser and role == 'admin', user.is_staff and role in ('admin', 'editor')
    return user, claims


def end_session_url(request):
    """Kleis RP logout for a Kleis session; a break-glass session (no ID token) signs out as without Kleis."""
    id_token = request.session.get('oidc_id_token')
    if not id_token:
        return settings.LOGOUT_REDIRECT_URL
    return f'{settings.ATHENA_KLEIS_URL}/end_session?' + urlencode({
        'id_token_hint': id_token, 'post_logout_redirect_uri': settings.PUBLIC_ORIGIN + '/accounts/login/'})


def no_access(request):
    not_linked = request.GET.get('reason') == 'not-linked'
    return render(request, 'registration/no_access.html', {'not_linked': not_linked}, status=403)


class KleisCallbackView(OIDCAuthenticationCallbackView):
    def get(self, request):
        # RFC 9207: a response that does not name Kleis as its issuer may come from another provider (mix-up).
        if request.GET.get('iss') != settings.ATHENA_KLEIS_URL:
            LOGGER.warning('Kleis callback refused: missing or wrong iss parameter.')
            return self.login_failure()
        try:
            response = super().get(request)
        except (SuspiciousOperation, requests.RequestException, jwt.InvalidTokenError, ValueError) as error:
            # Names only the error class: an HTTPError message can hold the token endpoint's reply.
            LOGGER.warning('Kleis sign-in failed: %s', type(error).__name__)
            return self.login_failure()
        return response

    def login_failure(self):
        user = getattr(self, 'user', None)
        if self.request.GET.get('error') == 'access_denied' and self.request.GET.get('iss') == settings.ATHENA_KLEIS_URL:
            # Kleis: the person has no role in Athena.
            return HttpResponseRedirect('/accounts/no-access/')
        if getattr(self.request, 'kleis_refusal', None) == 'not-linked':
            return HttpResponseRedirect('/accounts/no-access/?reason=not-linked')
        if user is not None and not user.is_active:
            return HttpResponseRedirect('/accounts/no-access/')
        messages.error(self.request, SIGN_IN_FAILED)
        return HttpResponseRedirect(settings.LOGIN_URL)
