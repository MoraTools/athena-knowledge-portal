"""Sign-in with Kleis (athena/kleis.py), with a fake Kleis behind requests and ES256 ID tokens signed here."""
import base64
import hashlib
import importlib
import io
import json
import os
import subprocess
import sys
import tempfile
import time
from datetime import timedelta
from pathlib import Path
from unittest import mock
from urllib.parse import parse_qs, urlsplit

import jwt
import requests
from cryptography.hazmat.primitives.asymmetric import ec
from django.conf import settings
from django.contrib.auth.models import User
from django.contrib.sessions.models import Session
from django.core.management import CommandError, call_command
from django.test import Client, TestCase, override_settings
from django.urls import clear_url_caches
from django.utils import timezone

from . import notify, urls
from .models import ApiKey, Article, KleisLink
from .test_notify import SyncThread

ISSUER = 'https://kleis.example.test'
KLEIS = dict(
    ATHENA_KLEIS_URL=ISSUER, ATHENA_BREAKGLASS_USERNAME='breakglass',
    AUTHENTICATION_BACKENDS=['athena.kleis.KleisBackend', 'athena.kleis.BreakGlassBackend'],
    OIDC_RP_CLIENT_ID='athena', OIDC_RP_CLIENT_SECRET='test-client-secret',
    OIDC_OP_AUTHORIZATION_ENDPOINT=ISSUER + '/authorize', OIDC_OP_TOKEN_ENDPOINT=ISSUER + '/token',
    OIDC_OP_JWKS_ENDPOINT=ISSUER + '/jwks', OIDC_OP_USER_ENDPOINT='', OIDC_RP_SIGN_ALGO='ES256', OIDC_RP_SCOPES='openid',
    OIDC_USE_PKCE=True, OIDC_PKCE_CODE_CHALLENGE_METHOD='S256', OIDC_AUTH_REQUEST_EXTRA_PARAMS={'response_mode': 'query'},
    OIDC_TOKEN_USE_BASIC_AUTH=True, OIDC_STORE_ID_TOKEN=True, OIDC_CREATE_USER=False, OIDC_TIMEOUT=10,
    OIDC_CALLBACK_CLASS='athena.kleis.KleisCallbackView', OIDC_OP_LOGOUT_URL_METHOD='athena.kleis.end_session_url',
    SECURE_SSL_REDIRECT=False, SESSION_COOKIE_SECURE=False, ATHENA_NTFY_SERVER='https://ntfy.invalid',
    PASSWORD_HASHERS=['django.contrib.auth.hashers.MD5PasswordHasher'],
)
PASSWORD = 'Kleis-Test-Password-8824!'


def reload_urls():
    clear_url_caches()
    importlib.reload(urls)


def reply(status, body):
    response = requests.Response()
    response.status_code, response._content = status, json.dumps(body).encode()
    response.headers['Content-Type'] = 'application/json'
    return response


class FakeKleis:
    """The token, JWKS, check, objects and grants endpoints; records every request."""

    def __init__(self):
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.claims, self.challenge, self.down, self.check, self.calls = {}, None, False, {}, []
        self.published, self.grants, self.failures = [], {'organizations': [], 'members': [], 'grants': []}, {}

    def grants_reply(self, headers):
        etag = '"' + hashlib.sha256(json.dumps(self.grants, sort_keys=True).encode()).hexdigest() + '"'
        response = reply(304, None) if (headers or {}).get('If-None-Match') == etag else reply(200, self.grants)
        response.headers['ETag'] = etag
        return response

    def id_token(self, nonce):
        now = int(time.time())
        claims = {'iss': ISSUER, 'sub': 'kleis-reader', 'aud': 'athena', 'exp': now + 300, 'iat': now, 'nonce': nonce,
                  'auth_time': now, 'email': 'person@example.test', 'name': 'Person', 'roles': ['reader']}
        claims.update(self.claims)
        return jwt.encode({k: v for k, v in claims.items() if v is not None}, self.key, algorithm='ES256', headers={'kid': 'k1'})

    def request(self, session, method, url, **kwargs):
        method = method.upper()
        self.calls.append((method, url))
        if self.down:
            raise requests.ConnectionError('Kleis is down')
        path = urlsplit(url).path
        if path in self.failures:
            return self.failures[path]
        if method == 'GET' and path == '/jwks':
            jwk = jwt.algorithms.ECAlgorithm.to_jwk(self.key.public_key(), as_dict=True)
            return reply(200, {'keys': [{**jwk, 'kid': 'k1', 'alg': 'ES256', 'use': 'sig'}]})
        if method == 'POST' and path == '/token':
            auth = kwargs['auth']
            assert (auth if isinstance(auth, tuple) else (auth.username, auth.password)) == ('athena', 'test-client-secret')
            data = kwargs['data']
            assert 'client_secret' not in data  # client_secret_basic only.
            if data['grant_type'] == 'client_credentials':
                return reply(200, {'access_token': 'service-token', 'token_type': 'Bearer', 'expires_in': 300})
            verifier = data['code_verifier'].encode()
            assert base64.urlsafe_b64encode(hashlib.sha256(verifier).digest()).rstrip(b'=').decode() == self.challenge
            assert data['redirect_uri'] == 'http://testserver/oidc/callback/'
            return reply(200, {'access_token': 'user-token', 'token_type': 'Bearer', 'expires_in': 300,
                               'id_token': self.id_token(self.nonce)})
        if method == 'GET' and path == '/api/v1/check':
            assert session.headers.get('Authorization') == 'Bearer service-token'
            answer = self.check.get(kwargs['params']['sub'])
            if isinstance(answer, Exception):
                raise answer
            return reply(200, answer or {'active': False, 'roles': []})
        if method == 'PUT' and path == '/api/v1/objects':
            assert session.headers.get('Authorization') == 'Bearer service-token'
            self.published.append(kwargs['json'])
            return reply(200, {'published': {'article': len(kwargs['json']['objects'])}})
        if method == 'GET' and path == '/api/v1/grants':
            assert session.headers.get('Authorization') == 'Bearer service-token'
            return self.grants_reply(kwargs.get('headers'))
        raise AssertionError(f'unexpected Kleis request {method} {url}')


class KleisTestCase(TestCase):
    @classmethod
    def setUpClass(cls):
        override = override_settings(**KLEIS)
        override.enable()
        cls.addClassCleanup(reload_urls)  # Class cleanups run last first: the URLs are rebuilt after the settings.
        cls.addClassCleanup(override.disable)
        reload_urls()
        super().setUpClass()

    @classmethod
    def setUpTestData(cls):
        cls.reader = User.objects.create_user('reader', password=PASSWORD)
        cls.link = KleisLink.objects.create(user=cls.reader, subject='kleis-reader')
        cls.breakglass = User.objects.create_superuser('breakglass', password=PASSWORD)
        cls.local = User.objects.create_superuser('local-admin', password=PASSWORD)

    def setUp(self):
        self.kleis = FakeKleis()
        self.enterContext(mock.patch.object(requests.Session, 'request', autospec=True, side_effect=self.kleis.request))
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (folder / 'topic').write_text('test-topic\n')
        self.enterContext(override_settings(DATA_DIR=folder, MEDIA_ROOT=folder / 'media', ATHENA_NTFY_TOPIC_FILE=str(folder / 'topic')))
        self.ntfy = self.enterContext(mock.patch.object(notify, 'post'))
        self.enterContext(mock.patch.object(notify, 'Thread', SyncThread))

    def authorize(self, next_url='/#/guides'):
        response = self.client.get('/oidc/authenticate/', {'next': next_url})
        self.assertEqual(response.status_code, 302)
        location = urlsplit(response['Location'])
        self.assertEqual(f'{location.scheme}://{location.netloc}{location.path}', ISSUER + '/authorize')
        query = {key: values[0] for key, values in parse_qs(location.query).items()}
        self.kleis.challenge, self.kleis.nonce = query['code_challenge'], query['nonce']
        return query

    def sign_in(self, iss=ISSUER, **claims):
        self.kleis.claims = claims
        state = self.authorize()['state']
        params = {'code': 'code-1', 'state': state}
        if iss is not None:
            params['iss'] = iss
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.get('/oidc/callback/', params)

    def signed_in_user(self):
        return self.client.session.get('_auth_user_id')

    def assertRefusedToLogin(self, response):
        self.assertEqual(response.status_code, 302)
        self.assertEqual(response['Location'], '/accounts/login/')
        self.assertIsNone(self.signed_in_user())
        page = self.client.get('/accounts/login/').content.decode()
        self.assertIn('No se pudo iniciar sesión con Kleis. Intente de nuevo.', page)


class KleisSignInTests(KleisTestCase):
    def test_authorize_redirect_uses_code_flow_with_pkce_s256_and_query_mode(self):
        query = self.authorize()
        self.assertEqual(query['response_type'], 'code')
        self.assertEqual(query['scope'], 'openid')
        self.assertEqual(query['client_id'], 'athena')
        self.assertEqual(query['redirect_uri'], 'http://testserver/oidc/callback/')
        self.assertEqual(query['code_challenge_method'], 'S256')
        self.assertEqual(query['response_mode'], 'query')
        self.assertEqual(len(query['code_challenge']), 43)
        self.assertTrue(query['state'] and query['nonce'])

    def test_linked_reader_signs_in_and_lands_on_next_with_the_ntfy_notice(self):
        response = self.sign_in()
        self.assertEqual(response.status_code, 302)
        self.assertEqual(response['Location'], '/#/guides')
        self.assertEqual(self.signed_in_user(), str(self.reader.pk))
        self.assertIn(('GET', ISSUER + '/jwks'), self.kleis.calls)
        self.assertFalse([url for _, url in self.kleis.calls if 'userinfo' in url])
        self.assertEqual([call.args[2] for call in self.ntfy.call_args_list], ['Athena: inicio de sesión'])
        link = KleisLink.objects.get(pk=self.link.pk)
        self.assertEqual(link.role, 'reader')
        self.assertIsNotNone(link.checked_at)

    def test_role_mapping(self):
        for roles, superuser, staff in [(['admin'], True, True), (['editor'], False, True), (['reader'], False, False),
                                        (['reader', 'admin'], True, True), (['editor', 'reader'], False, True)]:
            with self.subTest(roles=roles):
                self.client.logout()
                self.sign_in(roles=roles)
                self.reader.refresh_from_db()
                self.assertEqual((self.reader.is_superuser, self.reader.is_staff), (superuser, staff))
                self.assertEqual(self.signed_in_user(), str(self.reader.pk))

    def test_editor_keeps_the_edit_areas_of_athena(self):
        from .forms import permissions
        self.reader.user_permissions.set(permissions(['athena.change_article']))
        self.sign_in(roles=['editor'])
        self.reader.refresh_from_db()
        self.assertTrue(self.reader.has_perm('athena.change_article'))
        self.assertFalse(self.reader.has_perm('athena.delete_download'))

    def test_password_hash_unchanged_and_api_key_still_works(self):
        key = ApiKey(user=self.reader, scope='read', name='agent')
        raw = key.issue()
        key.save()
        password = self.reader.password
        self.sign_in(roles=['admin'])
        self.reader.refresh_from_db()
        self.assertEqual(self.reader.password, password)
        self.assertTrue(self.reader.has_usable_password())
        self.assertEqual(Client().get('/api/v1/me/', HTTP_AUTHORIZATION='Bearer ' + raw).status_code, 200)

    def test_missing_or_wrong_iss_parameter_is_refused_before_the_token_request(self):
        for iss in [None, 'https://other.example.test', ISSUER + '/']:
            with self.subTest(iss=iss):
                self.kleis.calls.clear()
                self.assertRefusedToLogin(self.sign_in(iss=iss))
                self.assertFalse([url for _, url in self.kleis.calls if url.endswith('/token')])

    def test_wrong_audience_or_issuer_claim_or_alg_is_refused(self):
        for claims in [{'aud': 'helios'}, {'aud': ['athena', 'helios']}, {'aud': None}, {'iss': 'https://other.example.test'},
                       {'iss': None}, {'roles': []}, {'roles': None}, {'roles': ['unknown']}, {'sub': None},
                       {'exp': int(time.time()) - 10}, {'nonce': 'other-nonce'}]:
            with self.subTest(claims=claims):
                self.assertRefusedToLogin(self.sign_in(**claims))

    def test_access_denied_shows_the_no_access_page(self):
        state = self.authorize()['state']
        response = self.client.get('/oidc/callback/', {'error': 'access_denied', 'state': state, 'iss': ISSUER,
                                                       'error_description': 'you have no role in this application'})
        self.assertEqual(response['Location'], '/accounts/no-access/')
        self.assertNotIn(state, self.client.session.get('oidc_states', {}))
        page = self.client.get('/accounts/no-access/')
        self.assertEqual(page.status_code, 403)
        self.assertContains(page, 'Su cuenta de Kleis no tiene acceso a Athena.', status_code=403)
        self.assertContains(page, 'Pida acceso al administrador de Athena.', status_code=403)
        self.assertContains(page, 'href="/?biblioteca=publica"', status_code=403)
        # Without the iss parameter the same error is a sign-in failure, not a statement by Kleis.
        state = self.authorize()['state']
        self.assertRefusedToLogin(self.client.get('/oidc/callback/', {'error': 'access_denied', 'state': state}))

    def test_other_kleis_error_goes_back_to_sign_in(self):
        state = self.authorize()['state']
        self.assertRefusedToLogin(self.client.get('/oidc/callback/', {'error': 'server_error', 'state': state, 'iss': ISSUER}))

    def test_unlinked_person_gets_the_not_linked_page(self):
        response = self.sign_in(sub='kleis-stranger', email=self.reader.email or 'reader@example.test')
        self.assertEqual(response['Location'], '/accounts/no-access/?reason=not-linked')
        self.assertIsNone(self.signed_in_user())
        page = self.client.get(response['Location'])
        self.assertContains(page, 'no está vinculada a una cuenta de Athena', status_code=403)
        self.assertEqual(User.objects.count(), 3)  # OIDC_CREATE_USER is off.

    def test_users_match_only_by_subject_never_by_email(self):
        self.local.email = 'person@example.test'
        self.local.save()
        response = self.sign_in(sub='kleis-stranger')
        self.assertEqual(response['Location'], '/accounts/no-access/?reason=not-linked')

    def test_inactive_linked_user_gets_the_no_access_page(self):
        self.reader.is_active = False
        self.reader.save()
        response = self.sign_in()
        self.assertEqual(response['Location'], '/accounts/no-access/')
        self.assertIsNone(self.signed_in_user())

    def test_kleis_down_goes_back_to_sign_in(self):
        state = self.authorize()['state']
        self.kleis.down = True
        self.assertRefusedToLogin(self.client.get('/oidc/callback/', {'code': 'c', 'state': state, 'iss': ISSUER}))

    def test_unknown_state_goes_back_to_sign_in(self):
        self.authorize()
        self.assertRefusedToLogin(self.client.get('/oidc/callback/', {'code': 'c', 'state': 'forged', 'iss': ISSUER}))

    def test_sign_in_page_has_one_kleis_button_and_the_public_articles(self):
        page = self.client.get('/accounts/login/', {'next': '/downloads/x'})
        self.assertContains(page, '<form method="get" action="/oidc/authenticate/">')
        self.assertContains(page, '<input type="hidden" name="next" value="/downloads/x">')
        self.assertContains(page, '<button class="btn" type="submit">Iniciar sesión</button>')
        self.assertContains(page, 'href="/?biblioteca=publica"')
        self.assertNotContains(page, 'name="password"')
        self.assertIn(f"form-action 'self' {ISSUER}", page['Content-Security-Policy'])
        # The old password form posts here: it no longer signs in anyone, the break-glass user included.
        response = self.client.post('/accounts/login/', {'username': 'breakglass', 'password': PASSWORD})
        self.assertIsNone(self.signed_in_user())
        self.assertNotEqual(response.status_code, 302)

    def test_admin_login_redirects_to_the_sign_in_page(self):
        response = self.client.get('/admin/login/', {'next': '/admin/athena/article/'})
        self.assertEqual(response['Location'], '/accounts/login/?next=/admin/athena/article/')
        self.assertEqual(self.client.get('/admin/')['Location'], '/admin/login/?next=/admin/')
        self.assertEqual(self.client.post('/admin/login/', {'username': 'breakglass', 'password': PASSWORD}).status_code, 302)
        self.assertIsNone(self.signed_in_user())

    def test_break_glass_signs_in_only_the_configured_user(self):
        response = self.client.post('/accounts/local-login/', {'username': 'local-admin', 'password': PASSWORD})
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'Usuario o contraseña incorrectos.')
        self.assertIsNone(self.signed_in_user())
        response = self.client.post('/accounts/local-login/', {'username': 'breakglass', 'password': PASSWORD, 'next': '/admin/'})
        self.assertEqual(response['Location'], '/admin/')
        self.assertEqual(self.signed_in_user(), str(self.breakglass.pk))
        self.assertEqual(self.client.get('/admin/').status_code, 200)
        # Sign-out of a session without an ID token stays in Athena.
        self.assertEqual(self.client.post('/accounts/logout/')['Location'], '/accounts/login/')
        self.assertIsNone(self.signed_in_user())

    def test_break_glass_needs_a_configured_username(self):
        with override_settings(ATHENA_BREAKGLASS_USERNAME=''):
            response = self.client.post('/accounts/local-login/', {'username': 'breakglass', 'password': PASSWORD})
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(self.signed_in_user())

    def test_local_login_lockout(self):
        for _ in range(5):
            self.assertEqual(Client().post('/accounts/local-login/', {'username': 'breakglass', 'password': 'wrong'}).status_code, 200)
        response = Client().post('/accounts/local-login/', {'username': 'breakglass', 'password': PASSWORD})
        self.assertEqual(response.status_code, 429)
        self.assertContains(response, 'Demasiados intentos', status_code=429)
        self.assertContains(response, 'name="password"', status_code=429)

    def test_sign_out_goes_to_kleis_end_session_with_the_id_token_hint(self):
        for logout in ['/accounts/logout/', '/admin/logout/']:
            with self.subTest(logout=logout):
                self.sign_in(roles=['admin'])
                id_token = self.client.session['oidc_id_token']
                self.assertEqual(self.client.get(logout).status_code, 405)
                response = self.client.post(logout)
                location = urlsplit(response['Location'])
                self.assertEqual(f'{location.scheme}://{location.netloc}{location.path}', ISSUER + '/end_session')
                self.assertEqual(parse_qs(location.query), {
                    'id_token_hint': [id_token], 'post_logout_redirect_uri': [settings.PUBLIC_ORIGIN + '/accounts/login/']})
                self.assertIsNone(self.signed_in_user())

    def test_sign_out_needs_csrf(self):
        self.sign_in()
        strict = Client(enforce_csrf_checks=True)
        strict.cookies = self.client.cookies
        self.assertEqual(strict.post('/accounts/logout/').status_code, 403)
        self.assertEqual(self.signed_in_user(), str(self.reader.pk))

    def test_public_article_reads_without_a_session(self):
        Article.objects.create(title='Open', slug='open', summary='s', author='a', body='# Open', published=True, is_public=True)
        Article.objects.create(title='Team', slug='team', summary='s', author='a', body='# Team', published=True, is_public=False)
        self.assertEqual(self.client.get('/content/open.md').status_code, 200)
        self.assertEqual(self.client.get('/content/team.md').status_code, 404)
        self.assertEqual(self.client.get('/').status_code, 200)
        self.assertEqual(self.client.get('/README.md').status_code, 200)
        self.assertFalse(self.kleis.calls)

    def test_inactive_user_session_ends(self):
        self.sign_in()
        User.objects.filter(pk=self.reader.pk).update(is_active=False)
        self.assertFalse(self.client.get('/').wsgi_request.user.is_authenticated)


class KleisCheckTests(KleisTestCase):
    def check(self):
        output = io.StringIO()
        call_command('kleis_check', stdout=output, stderr=output)
        return output.getvalue()

    def session_for(self, user):
        client = Client()
        client.force_login(user, backend='athena.kleis.KleisBackend')
        return client

    def key_for(self, user):
        key = ApiKey(user=user, scope='read', name='agent')
        key.issue()
        key.save()

    def test_inactive_or_no_role_disables_the_user_and_ends_access(self):
        for answer in [{'active': False, 'roles': []}, {'active': True, 'roles': []}, {'active': True, 'roles': ['unknown']}]:
            with self.subTest(answer=answer):
                User.objects.filter(pk=self.reader.pk).update(is_active=True)
                KleisLink.objects.filter(pk=self.link.pk).update(disabled_by_kleis=False)
                self.kleis.check = {'kleis-reader': answer}
                other = self.session_for(self.local)
                self.session_for(self.reader)
                self.key_for(self.reader)
                self.check()
                self.reader.refresh_from_db()
                link = KleisLink.objects.get(pk=self.link.pk)
                self.assertFalse(self.reader.is_active)
                self.assertTrue(link.disabled_by_kleis)
                self.assertFalse(ApiKey.objects.filter(user=self.reader).exists())
                self.assertEqual([s.get_decoded()['_auth_user_id'] for s in Session.objects.all()], [str(self.local.pk)])
                self.assertTrue(other.get('/').wsgi_request.user.is_authenticated)
                Session.objects.all().delete()

    def test_active_applies_the_role_and_re_enables_only_users_kleis_disabled(self):
        self.kleis.check = {'kleis-reader': {'active': True, 'roles': ['editor']}}
        User.objects.filter(pk=self.reader.pk).update(is_active=False)
        KleisLink.objects.filter(pk=self.link.pk).update(disabled_by_kleis=True)
        self.check()
        self.reader.refresh_from_db()
        link = KleisLink.objects.get(pk=self.link.pk)
        self.assertTrue(self.reader.is_active)
        self.assertTrue(self.reader.is_staff)
        self.assertFalse(self.reader.is_superuser)
        self.assertFalse(link.disabled_by_kleis)
        self.assertEqual(link.role, 'editor')
        self.assertIsNotNone(link.checked_at)
        # A local admin disabled the user: the Kleis answer never re-enables it.
        User.objects.filter(pk=self.reader.pk).update(is_active=False)
        self.check()
        self.reader.refresh_from_db()
        self.assertFalse(self.reader.is_active)
        # And a Kleis disable of that user does not mark it as Kleis-disabled.
        self.kleis.check = {'kleis-reader': {'active': False, 'roles': []}}
        self.check()
        self.kleis.check = {'kleis-reader': {'active': True, 'roles': ['reader']}}
        self.check()
        self.reader.refresh_from_db()
        self.assertFalse(self.reader.is_active)

    def test_password_is_never_changed(self):
        password = self.reader.password
        self.kleis.check = {'kleis-reader': {'active': True, 'roles': ['admin']}}
        self.check()
        self.kleis.check = {'kleis-reader': {'active': False, 'roles': []}}
        self.check()
        self.reader.refresh_from_db()
        self.assertEqual(self.reader.password, password)

    def test_unreachable_kleis_keeps_the_last_answer_and_fails(self):
        KleisLink.objects.filter(pk=self.link.pk).update(checked_at=timezone.now() - timedelta(hours=1), role='reader')
        self.session_for(self.reader)
        self.key_for(self.reader)
        self.kleis.down = True
        with self.assertRaises(CommandError):
            self.check()
        self.reader.refresh_from_db()
        self.assertTrue(self.reader.is_active)
        self.assertEqual(Session.objects.count(), 1)
        self.assertTrue(ApiKey.objects.filter(user=self.reader).exists())

    def test_error_for_one_person_keeps_that_answer(self):
        KleisLink.objects.create(user=self.local, subject='kleis-local', checked_at=timezone.now())
        self.kleis.check = {'kleis-reader': {'active': False, 'roles': []}, 'kleis-local': requests.Timeout()}
        with self.assertRaises(CommandError):
            self.check()
        self.reader.refresh_from_db()
        self.local.refresh_from_db()
        self.assertFalse(self.reader.is_active)
        self.assertTrue(self.local.is_active)

    def test_no_answer_for_24_hours_ends_sessions_but_keeps_the_user(self):
        KleisLink.objects.filter(pk=self.link.pk).update(checked_at=timezone.now() - timedelta(hours=25))
        self.session_for(self.reader)
        self.session_for(self.local)
        self.kleis.down = True
        with self.assertRaises(CommandError):
            self.check()
        self.reader.refresh_from_db()
        self.assertTrue(self.reader.is_active)
        self.assertEqual([s.get_decoded()['_auth_user_id'] for s in Session.objects.all()], [str(self.local.pk)])

    def test_check_logs_counts_and_never_the_token(self):
        self.kleis.check = {'kleis-reader': {'active': True, 'roles': ['reader']}}
        text = self.check()
        self.assertIn('Kleis check: 1 links, 1 active, 0 enabled again, 0 disabled', text)
        self.assertNotIn('service-token', text)
        self.kleis.down = True
        with self.assertRaises(CommandError):
            call_command('kleis_check', stdout=io.StringIO(), stderr=(errors := io.StringIO()))
        self.assertEqual(errors.getvalue(), 'Kleis token request failed: ConnectionError\n')


class LinkKleisTests(KleisTestCase):
    def csv(self, text):
        file = tempfile.NamedTemporaryFile('w', suffix='.csv', delete=False)
        self.addCleanup(os.unlink, file.name)
        file.write(text)
        file.close()
        return file.name

    def run_command(self, *args):
        out, self.errors = io.StringIO(), io.StringIO()
        call_command('link_kleis', *args, stdout=out, stderr=self.errors)
        return out.getvalue()

    def test_dry_run_changes_nothing(self):
        name = self.csv('username,subject\nlocal-admin,kleis-local\nreader,kleis-reader-2\n')
        out = self.run_command(name, '--dry-run')
        self.assertIn('Would create: local-admin -> kleis-local', out)
        self.assertIn('Would update: reader -> kleis-reader-2', out)
        self.assertIn('Dry run, nothing saved: 1 created, 1 updated, 0 unchanged.', out)
        self.assertEqual(list(KleisLink.objects.values_list('subject', flat=True)), ['kleis-reader'])

    def test_real_run_creates_and_updates_and_keeps_passwords(self):
        passwords = dict(User.objects.values_list('username', 'password'))
        name = self.csv('local-admin,kleis-local\nreader,kleis-reader-2\nbreakglass,kleis-bg\n')
        out = self.run_command(name)
        self.assertIn('Saved: 2 created, 1 updated, 0 unchanged.', out)
        self.assertEqual(dict(KleisLink.objects.values_list('user__username', 'subject')),
                         {'local-admin': 'kleis-local', 'reader': 'kleis-reader-2', 'breakglass': 'kleis-bg'})
        self.assertEqual(dict(User.objects.values_list('username', 'password')), passwords)
        out = self.run_command(name)
        self.assertIn('Saved: 0 created, 0 updated, 3 unchanged.', out)

    def test_unknown_usernames_and_duplicate_subjects_change_nothing(self):
        User.objects.create_user('other')
        name = self.csv('local-admin,kleis-x\nother,kleis-x\nghost,kleis-g\nbreakglass,kleis-reader\n')
        with self.assertRaises(CommandError):
            self.run_command(name)
        self.assertEqual(list(KleisLink.objects.values_list('subject', flat=True)), ['kleis-reader'])
        text = self.errors.getvalue()
        self.assertIn('Duplicate subject in the file: kleis-x', text)
        self.assertIn('Unknown username: ghost', text)
        self.assertIn('Subject kleis-reader is already linked to reader', text)


class KleisOffTests(TestCase):
    def test_kleis_off_keeps_the_password_sign_in(self):
        self.assertEqual(settings.ATHENA_KLEIS_URL, '')
        page = self.client.get('/accounts/login/')
        self.assertContains(page, 'name="password"')
        self.assertIn("form-action 'self'\"", '"' + page['Content-Security-Policy'] + '"')
        self.assertEqual(self.client.get('/accounts/local-login/').status_code, 302)  # The portal's catch-all.
        self.assertNotIn('kleis', ' '.join(settings.AUTHENTICATION_BACKENDS))


class KleisSettingsTests(TestCase):
    def settings_error(self, setting='ATHENA_KLEIS_URL', **environment):
        env = {**os.environ, 'ATHENA_SECRET_KEY': 'x', 'ATHENA_DEBUG': '1', 'DJANGO_SETTINGS_MODULE': 'athena.settings',
               'ATHENA_KLEIS_CLIENT_ID': 'athena', 'ATHENA_KLEIS_CLIENT_SECRET': 'secret', **environment}
        result = subprocess.run([sys.executable, '-c', f'from django.conf import settings; print(settings.{setting})'],
                                cwd=settings.BASE_DIR / 'server', env=env, capture_output=True, text=True)
        return result.stdout.strip() if result.returncode == 0 else result.stderr.strip().splitlines()[-1]

    def test_fail_fast(self):
        self.assertEqual(self.settings_error(ATHENA_KLEIS_URL='https://auth.example.test/'), 'https://auth.example.test')
        self.assertEqual(self.settings_error(ATHENA_KLEIS_URL='http://localhost:8080'), 'http://localhost:8080')
        self.assertEqual(self.settings_error(ATHENA_KLEIS_URL='http://127.0.0.1:8080'), 'http://127.0.0.1:8080')
        for url in ['http://auth.example.test', 'ftp://localhost', 'localhost:8080']:
            self.assertIn('must be an https URL', self.settings_error(ATHENA_KLEIS_URL=url))
        self.assertIn('needs ATHENA_KLEIS_CLIENT_ID', self.settings_error(ATHENA_KLEIS_URL=ISSUER, ATHENA_KLEIS_CLIENT_SECRET=''))
        self.assertIn('needs ATHENA_KLEIS_CLIENT_ID', self.settings_error(ATHENA_KLEIS_URL=ISSUER, ATHENA_KLEIS_CLIENT_ID=''))

    def test_grant_sync_and_api_tokens_need_kleis_and_a_true_value(self):
        for setting in ('ATHENA_KLEIS_GRANT_SYNC', 'ATHENA_KLEIS_API_TOKENS'):
            for kleis_url, value, expected in [('', 'true', 'False'), (ISSUER, '', 'False'), (ISSUER, 'no', 'False'),
                                               (ISSUER, 'true', 'True'), (ISSUER, 'TRUE', 'True'), (ISSUER, '1', 'True')]:
                with self.subTest(setting=setting, kleis_url=kleis_url, value=value):
                    self.assertEqual(self.settings_error(setting, ATHENA_KLEIS_URL=kleis_url, **{setting: value}), expected)
