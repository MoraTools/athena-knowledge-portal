"""Sign-in with Kleis (OIDC code flow, PKCE S256, ES256 ID tokens); on only when ATHENA_KLEIS_URL is set.

mozilla-django-oidc does the code flow. It decodes the ID token without the audience and the issuer, so
KleisBackend checks both. Users are matched only by KleisLink.subject (the ID token sub), never by email.
"""
import logging
from datetime import timedelta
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
