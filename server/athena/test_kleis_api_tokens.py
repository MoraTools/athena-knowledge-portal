"""Kleis CLI access tokens on the REST API (athena.kleis.api_token_user), through the HTTP client with the fake Kleis."""
import hashlib
import hmac
import json
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from unittest import mock

import jwt
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test import override_settings
from django.test.utils import CaptureQueriesContext
from jwt.utils import base64url_encode

from . import kleis
from .models import ApiKey, Article, Download, KleisLink, ManagedImage
from .test_kleis import ISSUER, KleisTestCase, reply
from .test_kleis_grants import article

INVALID = 'Bearer error="invalid_token"'


def jwk(key, kid='k1', **changes):
    data = {**jwt.algorithms.ECAlgorithm.to_jwk(key.public_key(), as_dict=True), 'kid': kid, 'alg': 'ES256', 'use': 'sig', **changes}
    return {name: value for name, value in data.items() if value is not None}


class ApiTokenTestCase(KleisTestCase):
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.link_admin = KleisLink.objects.create(user=cls.local, subject='kleis-admin')
        cls.open = article('open', is_public=True)
        cls.team = article('team')
        cls.secret = article('secret', is_restricted=True, pdf=b'%PDF-1.4\n%%EOF', pdf_name='secret.pdf')
        cls.draft = article('draft')
        Article.objects.filter(pk=cls.draft.pk).update(published=False)

    def setUp(self):
        super().setUp()
        self.enterContext(mock.patch.object(kleis, 'SIGNING_KEYS', kleis.SigningKeys()))
        self.now = 1000.0
        self.enterContext(mock.patch.object(kleis, 'monotonic', lambda: self.now))

    def claims(self, **changes):
        now = int(time.time())
        claims = {'iss': ISSUER, 'aud': 'athena', 'sub': 'kleis-reader', 'client_id': 'aacode', 'iat': now, 'exp': now + 300,
                  'auth_time': now, 'jti': 'token-1', 'roles': ['reader'], **changes}
        return {name: value for name, value in claims.items() if value is not None}

    def sign(self, payload, key=None, **header):
        """Signs any bytes: jwt.encode refuses some of the wrong claims that these tests send."""
        return jwt.PyJWS().encode(payload, key or self.kleis.key, 'ES256', {'typ': 'at+jwt', 'kid': 'k1', **header})

    def token(self, key=None, header=None, **claims):
        return self.sign(json.dumps(self.claims(**claims)).encode(), key, **(header or {}))

    def call(self, token, path='/api/v1/me/', method='get', **kwargs):
        return getattr(self.client, method)(path, HTTP_AUTHORIZATION='Bearer ' + token, **kwargs)

    def slugs(self, token):
        return {item['slug'] for item in self.call(token, '/api/v1/articles/').json()['results']}

    def fetches(self):
        return self.kleis.calls.count(('GET', ISSUER + '/jwks'))

    def assertInvalid(self, token, **kwargs):
        response = self.call(token, **kwargs)
        self.assertEqual((response.status_code, response['WWW-Authenticate']), (401, INVALID))
        self.assertEqual(response.json(), {'error': 'A valid Bearer API key is required.', 'docs': '/api/docs/'})

    def assertForbidden(self, token, path='/api/v1/me/', method='get', **kwargs):
        response = self.call(token, path, method, **kwargs)
        self.assertEqual(response.status_code, 403, (method, path))
        self.assertEqual(response.json(), {'error': 'Permission denied.', 'docs': '/api/docs/'})


@override_settings(ATHENA_KLEIS_API_TOKENS=True)
class KleisApiTokenTests(ApiTokenTestCase):
    def test_me_shows_the_person_and_a_read_key(self):
        issued = int(time.time())
        response = self.call(self.token(iat=issued, exp=issued + 300))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {
            'user': {'id': self.reader.pk, 'username': 'reader', 'email': '', 'is_superuser': False, 'is_active': True},
            'key': {'name': 'Kleis: aacode', 'scope': 'read', 'created_at': datetime.fromtimestamp(issued, UTC).isoformat(),
                    'expires_at': datetime.fromtimestamp(issued + 300, UTC).isoformat()},
            'can': {'read_articles': True, 'write_articles': False, 'manage_downloads': False, 'manage_users': False}})

    def test_valid_token_reads_as_a_read_key(self):
        self.assertEqual(self.slugs(self.token()), {'open', 'team'})
        self.assertEqual(self.call(self.token(), '/api/v1/articles/team/').json()['body'], '# team')
        self.assertEqual(self.call(self.token(), '/api/v1/downloads/').json(), {'results': []})

    def test_typ_must_be_exactly_at_jwt(self):
        # An ID token has the typ JWT; without a header typ PyJWT writes none.
        for typ in [None, '', 'JWT', 'AT+JWT', 'application/at+jwt', ['at+jwt'], 1]:
            with self.subTest(typ=typ):
                self.assertInvalid(self.token(header={'typ': typ}))
        self.assertEqual(self.fetches(), 0)

    def test_id_token_is_refused(self):
        self.assertInvalid(self.kleis.id_token('nonce-1'))

    def test_wrong_claims_are_refused(self):
        now = int(time.time())
        for claims in [
            {'aud': 'helios'}, {'aud': ['athena']}, {'aud': ['athena', 'helios']}, {'aud': None}, {'aud': ''}, {'aud': 1},
            {'iss': 'https://other.example.test'}, {'iss': ISSUER + '/'}, {'iss': None}, {'iss': 1}, {'iss': [ISSUER]},
            {'exp': None}, {'exp': now - 90}, {'exp': 'soon'}, {'exp': str(now + 300)}, {'exp': [now]}, {'exp': 10 ** 30},
            {'exp': float('inf')}, {'exp': float('nan')},
            {'iat': None}, {'iat': now + 90}, {'iat': 'now'}, {'iat': str(now)}, {'iat': {}}, {'iat': -10 ** 30}, {'nbf': now + 90},
            {'sub': None}, {'sub': ''}, {'sub': 1}, {'sub': ['kleis-reader']}, {'sub': '\ud800'},
            {'client_id': None}, {'client_id': ''}, {'client_id': 1}, {'jti': 1},
        ]:
            with self.subTest(claims=claims):
                self.assertInvalid(self.token(**claims))

    def test_exp_has_60_seconds_of_leeway(self):
        now = int(time.time())
        self.assertEqual(self.call(self.token(iat=now - 330, exp=now - 30)).status_code, 200)
        self.assertInvalid(self.token(iat=now - 390, exp=now - 90))

    def test_alg_none_and_hs256_with_the_public_key_are_refused(self):
        def segments(alg):
            header = {'alg': alg, 'kid': 'k1', 'typ': 'at+jwt'}
            return b'.'.join(base64url_encode(json.dumps(part).encode()) for part in (header, self.claims()))
        public = self.kleis.key.public_key()
        secrets = [public.public_bytes(Encoding.PEM, PublicFormat.SubjectPublicKeyInfo),
                   public.public_bytes(Encoding.DER, PublicFormat.SubjectPublicKeyInfo), json.dumps(jwk(self.kleis.key)).encode()]
        for alg in ['none', 'None', 'HS256', 'ES384', 'es256', None, ['ES256']]:
            with self.subTest(alg=alg):
                self.assertInvalid(segments(alg).decode() + '.')
                for secret in secrets:
                    signature = base64url_encode(hmac.new(secret, segments(alg), hashlib.sha256).digest())
                    self.assertInvalid((segments(alg) + b'.' + signature).decode())

    def test_foreign_key_with_the_same_kid_is_refused(self):
        self.assertInvalid(self.token(key=ec.generate_private_key(ec.SECP256R1())))
        header, payload, signature = self.token().split('.')
        _, other_payload, _ = self.token(sub='kleis-admin', roles=['admin']).split('.')
        self.assertInvalid('.'.join([header, other_payload, signature]))
        self.assertInvalid('.'.join([header, payload, '']))

    def test_malformed_tokens_are_refused(self):
        header, payload, signature = self.token().split('.')
        kidless = {'typ': 'at+jwt', 'alg': 'ES256'}
        for token in ['..', 'a.b.c', '!!.??.**', 'á.é.í', f'ñ{header}.{payload}.{signature}', f' {header}.{payload}.{signature}',
                      f'{header}.{payload}.{signature}=', f'{header}.{payload}.ñ', f'{header}..{signature}',
                      *(base64url_encode(text).decode() + f'.{payload}.{signature}' for text in
                        [b'not json', b'[]', b'null', b'"text"', b'\xff\xfe', b'[' * 3000, b'{"typ": "at+jwt"}',
                         json.dumps(kidless).encode(), json.dumps({**kidless, 'kid': ''}).encode(),
                         json.dumps({**kidless, 'kid': 1}).encode(), json.dumps({**kidless, 'kid': ['k1']}).encode(),
                         json.dumps({**kidless, 'kid': '\ud800'}).encode()]),
                      *(self.sign(body) for body in [b'', b'not json', b'[]', b'null', b'"text"', b'\xff\xfe',
                                                     b'{"exp": ' + b'9' * 5000 + b'}'])]:
            with self.subTest(token=token[:60]):
                self.assertInvalid(token)

    def test_refused_token_never_reaches_the_key_lookup(self):
        token = self.token(aud='helios')
        key = ApiKey(user=self.local, scope='admin', name='same digest')
        key.issue()
        key.digest = hashlib.sha256(token.encode()).hexdigest()
        key.save()
        with self.assertNumQueries(0):
            self.assertInvalid(token)

    def test_unlinked_disabled_or_role_less_person_is_forbidden(self):
        self.assertForbidden(self.token(sub='kleis-stranger'))
        for roles in [None, [], ['unknown'], 'admin', {'admin': True}, [['admin']], [None]]:
            with self.subTest(roles=roles):
                self.assertForbidden(self.token(roles=roles))
        User.objects.filter(pk=self.reader.pk).update(is_active=False)
        self.assertForbidden(self.token())

    def test_listed_user_reads_the_restricted_article_and_an_unlisted_one_does_not(self):
        for path in ['/api/v1/articles/secret/', '/api/v1/articles/secret/pdf/']:
            self.assertEqual(self.call(self.token(), path).status_code, 404, path)
        self.assertNotIn('secret', self.slugs(self.token()))
        self.secret.allowed_users.add(self.reader)
        for path in ['/api/v1/articles/secret/', '/api/v1/articles/secret/pdf/']:
            self.assertEqual(self.call(self.token(), path).status_code, 200, path)
        self.assertIn('secret', self.slugs(self.token()))

    def test_reader_token_of_a_superuser_reads_as_a_reader(self):
        self.assertIn('secret', self.slugs(self.token(sub='kleis-admin', roles=['admin'])))
        for role in ['reader', 'editor']:
            with self.subTest(role=role):
                token = self.token(sub='kleis-admin', roles=[role])
                self.assertEqual(self.slugs(token), {'open', 'team'})
                for path in ['/api/v1/articles/secret/', '/api/v1/articles/secret/pdf/']:
                    self.assertEqual(self.call(token, path).status_code, 404, path)
                self.assertIs(self.call(token).json()['user']['is_superuser'], False)
        self.local.refresh_from_db()
        self.assertEqual((self.local.is_superuser, self.local.is_staff), (True, True))

    def test_user_has_the_lower_of_the_token_role_and_the_athena_role(self):
        for superuser, staff, role, expected in [
            (True, True, 'admin', (True, True)), (True, True, 'editor', (False, True)), (True, True, 'reader', (False, False)),
            (False, True, 'admin', (False, True)), (False, True, 'reader', (False, False)), (False, False, 'admin', (False, False)),
        ]:
            with self.subTest(superuser=superuser, staff=staff, role=role):
                User.objects.filter(pk=self.reader.pk).update(is_superuser=superuser, is_staff=staff)
                user, _ = kleis.api_token_user(self.token(roles=[role]))
                self.assertEqual((user.is_superuser, user.is_staff), expected)

    def test_admin_token_of_a_reader_gets_no_more(self):
        token = self.token(roles=['admin'])
        self.assertIs(self.call(token).json()['user']['is_superuser'], False)
        self.assertEqual(self.slugs(token), {'open', 'team'})
        self.assertEqual(self.call(token, '/api/v1/articles/secret/').status_code, 404)
        self.reader.refresh_from_db()
        self.assertEqual((self.reader.is_superuser, self.reader.is_staff), (False, False))

    def test_admin_token_does_not_see_drafts(self):
        token = self.token(sub='kleis-admin', roles=['admin'])
        self.assertEqual(self.slugs(token), {'open', 'team', 'secret'})
        self.assertEqual(self.call(token, '/api/v1/articles/draft/').status_code, 404)

    def test_every_write_and_the_users_are_forbidden_for_an_admin_token(self):
        download = Download.objects.create(title='Package', section='packages', file=SimpleUploadedFile('package.zip', b'zip'))
        token = self.token(sub='kleis-admin', roles=['admin'])

        def rows():
            return [list(model.objects.order_by('pk').values()) for model in (Article, Download, User, ManagedImage, KleisLink, ApiKey)]
        before = rows()
        etag = self.call(token, '/api/v1/articles/open/')['ETag']
        user = f'/api/v1/users/{self.reader.pk}/'
        body = {'data': '{}', 'content_type': 'application/json', 'HTTP_IF_MATCH': etag}
        for method, path in [('post', '/api/v1/articles/'),
                             ('patch', '/api/v1/articles/open/'), ('delete', '/api/v1/articles/open/'),
                             ('patch', f'/api/v1/downloads/{download.slug}/'), ('delete', f'/api/v1/downloads/{download.slug}/'),
                             ('post', '/api/v1/users/'), ('patch', user), ('delete', user)]:
            with self.subTest(method=method, path=path):
                self.assertForbidden(token, path, method, **body)
        for path in ['/api/v1/articles/open/markdown/', '/api/v1/articles/open/pdf/', '/api/v1/article-images/', '/api/v1/downloads/']:
            with self.subTest(path=path):
                self.assertForbidden(token, path, 'post', data={'file': SimpleUploadedFile('a.md', b'# New')}, HTTP_IF_MATCH=etag)
        self.assertForbidden(token, '/api/v1/users/')
        self.assertForbidden(token, user)
        self.assertEqual(rows(), before)

    def test_only_reads_the_database(self):
        counts = [model.objects.count() for model in (ApiKey, User, KleisLink)]
        with CaptureQueriesContext(connection) as queries:
            for token in [self.token(), self.token(sub='kleis-admin'), self.token(sub='kleis-stranger'), self.token(roles=[])]:
                self.call(token, '/api/v1/articles/')
        self.assertTrue(queries.captured_queries)
        self.assertEqual([query['sql'] for query in queries.captured_queries if not query['sql'].startswith('SELECT')], [])
        self.assertEqual([model.objects.count() for model in (ApiKey, User, KleisLink)], counts)

    def test_token_and_claims_are_never_in_the_logs_or_the_answer(self):
        tokens = [self.token(), self.token(sub='kleis-stranger'), self.token(aud='helios'), self.token(roles=[]),
                  self.token(header={'kid': 'unknown-kid'}), self.token(key=ec.generate_private_key(ec.SECP256R1()))]
        answers = []
        with self.assertLogs(level='DEBUG') as logs:
            self.kleis.down = True
            answers.append(self.call(tokens[0]))
            self.kleis.down = False
            self.now += 31
            answers += [self.call(token) for token in tokens]
        self.assertEqual([answer.status_code for answer in answers], [401, 200, 403, 401, 403, 401, 401])
        self.assertIn('WARNING:athena.kleis:Kleis signing keys not read: ConnectionError', logs.output)
        text = '\n'.join(logs.output + [answer.content.decode() for answer in answers if answer.status_code != 200])
        for token in tokens:
            for part in token.split('.'):
                self.assertNotIn(part, text)
        for claim in ['kleis-reader', 'kleis-stranger', 'token-1', 'helios', 'unknown-kid', 'aacode']:
            self.assertNotIn(claim, text)

    def test_api_key_still_works(self):
        key = ApiKey(user=self.reader, scope='read', name='agent')
        raw = key.issue()
        key.save()
        self.assertEqual(self.call(raw).json()['key']['name'], 'agent')
        for token in [raw + 'x', 'one.dot', 'a.b.c.d']:
            response = self.call(token)
            self.assertEqual((response.status_code, response['WWW-Authenticate']), (401, 'Bearer'))
        self.assertEqual(self.fetches(), 0)


@override_settings(ATHENA_KLEIS_API_TOKENS=True)
class KleisSigningKeysTests(ApiTokenTestCase):
    def publish(self, *keys):
        self.kleis.failures['/jwks'] = reply(200, {'keys': list(keys)})

    def test_many_requests_read_the_keys_once(self):
        for _ in range(15):
            self.assertEqual(self.call(self.token()).status_code, 200)
            self.now += 60
        self.assertEqual(self.fetches(), 1)

    def test_random_kids_read_the_keys_at_most_once_in_30_seconds(self):
        self.assertEqual(self.call(self.token()).status_code, 200)
        for number in range(20):
            self.assertInvalid(self.token(header={'kid': f'random-{number}'}))
        self.assertEqual(self.fetches(), 1)
        self.now += 30
        for number in range(20):
            self.assertInvalid(self.token(header={'kid': f'random-{number}'}))
        self.assertEqual(self.fetches(), 2)
        self.assertEqual(self.call(self.token()).status_code, 200)

    def test_rotation_to_a_new_kid_works_after_the_interval(self):
        new = ec.generate_private_key(ec.SECP256R1())
        self.assertEqual(self.call(self.token()).status_code, 200)
        self.publish(jwk(self.kleis.key), jwk(new, 'k2'))
        self.now += 29
        self.assertInvalid(self.token(key=new, header={'kid': 'k2'}))
        self.now += 1
        self.assertEqual(self.call(self.token(key=new, header={'kid': 'k2'})).status_code, 200)
        self.assertEqual(self.call(self.token()).status_code, 200)
        self.assertEqual(self.fetches(), 2)

    def test_keys_older_than_15_minutes_are_read_again_and_never_used(self):
        self.assertEqual(self.call(self.token()).status_code, 200)
        self.now += 900
        self.assertEqual(self.call(self.token()).status_code, 200)
        self.assertEqual(self.fetches(), 1)
        self.kleis.down = True
        self.now += 1
        with self.assertLogs('athena.kleis', 'WARNING'):
            self.assertInvalid(self.token())
        self.kleis.down = False
        self.assertInvalid(self.token())  # A failed attempt counts for the interval too.
        self.assertEqual(self.fetches(), 2)
        self.now += 30
        self.assertEqual(self.call(self.token()).status_code, 200)
        self.assertEqual(self.fetches(), 3)

    def test_a_key_that_kleis_removed_stops_working(self):
        self.assertEqual(self.call(self.token()).status_code, 200)
        self.publish(jwk(ec.generate_private_key(ec.SECP256R1()), 'k2'))
        self.now += 901
        self.assertInvalid(self.token())

    def test_kleis_down_with_a_cold_cache_is_401(self):
        self.kleis.down = True
        with self.assertLogs('athena.kleis', 'WARNING') as logs:
            for _ in range(5):
                self.assertInvalid(self.token())
        self.assertEqual(logs.output, ['WARNING:athena.kleis:Kleis signing keys not read: ConnectionError'])
        self.assertEqual(self.fetches(), 1)

    def test_failed_read_keeps_the_fresh_keys(self):
        self.assertEqual(self.call(self.token()).status_code, 200)
        self.kleis.down = True
        self.now += 60
        with self.assertLogs('athena.kleis', 'WARNING'):
            self.assertInvalid(self.token(header={'kid': 'other'}))
        self.assertEqual(self.call(self.token()).status_code, 200)

    def test_bad_answers_are_401(self):
        redirect = reply(302, {'keys': [jwk(self.kleis.key)]})
        redirect.headers['Location'] = 'https://other.example.test/jwks'
        text = reply(200, {})
        text._content = b'<html>'
        bad_keys = [None, ['k1'], *([jwk(self.kleis.key, **changes)] for changes in
                                    [{'x': 'AA'}, {'x': None}, {'y': 1}, {'kid': ['k1']}])]
        for answer in [redirect, reply(500, {}), text, reply(200, []), reply(200, {}), *(reply(200, {'keys': keys}) for keys in bad_keys)]:
            with self.subTest(status=answer.status_code, body=answer.content[:80]):
                self.kleis.failures['/jwks'] = answer
                self.now += 30
                with self.assertLogs('athena.kleis', 'WARNING') as logs:
                    self.assertInvalid(self.token())
                self.assertRegex(logs.output[0], r'^WARNING:athena\.kleis:Kleis signing keys not read: \w+$')

    def test_only_p256_keys_with_a_kid_are_used(self):
        p384 = ec.generate_private_key(ec.SECP384R1())
        self.publish({'kty': 'RSA', 'kid': 'rsa', 'n': 'AQAB', 'e': 'AQAB'}, {'kty': 'oct', 'kid': 'oct', 'k': 'c2VjcmV0'},
                     jwk(p384, 'p384'), jwk(self.kleis.key, None), jwk(self.kleis.key, ''), jwk(self.kleis.key))
        self.assertEqual(self.call(self.token()).status_code, 200)
        self.assertEqual(set(kleis.SIGNING_KEYS.cache[0]), {'k1'})

    def test_the_request_has_a_timeout_and_follows_no_redirect(self):
        with mock.patch.object(kleis.requests, 'get', return_value=reply(200, {'keys': [jwk(self.kleis.key)]})) as get:
            self.assertEqual(self.call(self.token()).status_code, 200)
        get.assert_called_once_with(ISSUER + '/jwks', timeout=5, allow_redirects=False)

    def test_parallel_requests_read_the_keys_once(self):
        def slow(*args, **kwargs):
            time.sleep(0.1)
            return reply(200, {'keys': [jwk(self.kleis.key)]})
        with mock.patch.object(kleis.requests, 'get', side_effect=slow) as get, ThreadPoolExecutor(8) as pool:
            keys = list(pool.map(kleis.SIGNING_KEYS.get, ['k1'] * 8))
        self.assertNotIn(None, keys)
        self.assertEqual(get.call_count, 1)


class KleisApiTokensOffTests(ApiTokenTestCase):
    def test_kleis_on_without_the_setting_refuses_tokens_like_an_unknown_key(self):
        unknown = self.call('athena_unknown')
        for token in [self.token(), 'a.b.c']:
            with self.assertNumQueries(0):
                response = self.call(token)
            self.assertEqual((response.status_code, response['WWW-Authenticate'], response.content),
                             (401, unknown['WWW-Authenticate'], unknown.content))
        self.assertEqual(self.kleis.calls, [])
