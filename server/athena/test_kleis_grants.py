"""kleis_sync_grants: restricted articles published to Kleis, their users replaced by the Kleis grants."""
import io

from django.contrib.auth.models import User
from django.core.management import CommandError, call_command
from django.db import connection
from django.test import override_settings
from django.test.utils import CaptureQueriesContext

from .models import Article, KleisLink, KleisSyncState
from .test_kleis import KleisTestCase, reply

ALLOWED = Article.allowed_users.through._meta.db_table


def article(slug, **fields):
    return Article.objects.create(title=fields.pop('title', slug.title()), slug=slug, summary='s', author='a',
                                  body='# ' + slug, published=True, **fields)


def user_grant(subject, pk):
    return {'subject_type': 'user', 'subject_id': subject, 'object_type': 'article', 'object_id': str(pk), 'narrowing': None}


@override_settings(ATHENA_KLEIS_GRANT_SYNC=True)
class KleisGrantSyncTests(KleisTestCase):
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.member = User.objects.create_user('member')
        KleisLink.objects.create(user=cls.member, subject='kleis-member')
        cls.secret = article('secret', title='Plan «secreto»', is_restricted=True)
        cls.other = article('other', is_restricted=True)
        cls.team = article('team')
        cls.open = article('open', is_public=True)

    def sync(self):
        output = io.StringIO()
        call_command('kleis_sync_grants', stdout=output, stderr=output)
        return output.getvalue()

    def allowed(self):
        return {(article.slug, user.username) for article in Article.objects.filter(is_restricted=True)
                for user in article.allowed_users.all()}

    def test_off_makes_no_call_and_no_change(self):
        self.secret.allowed_users.add(self.local)
        for flag in (False, None):
            with self.subTest(flag=flag), override_settings(ATHENA_KLEIS_GRANT_SYNC=False):
                self.assertIn('Kleis grant sync is off', self.sync())
        self.assertEqual(self.kleis.calls, [])
        self.assertEqual(self.allowed(), {('secret', 'local-admin')})
        self.assertFalse(KleisSyncState.objects.exists())

    def test_publish_body_is_exactly_the_restricted_articles(self):
        self.sync()
        self.assertEqual(self.kleis.published, [{'objects': [
            {'type': 'article', 'id': str(self.secret.pk), 'name': 'Plan «secreto»'},
            {'type': 'article', 'id': str(self.other.pk), 'name': 'Other'}]}])

    def test_user_and_org_grants_through_members_and_unlinked_ids_skipped(self):
        self.secret.allowed_users.add(self.local)  # An admin edit: the sync replaces it.
        self.kleis.grants = {
            'organizations': [{'id': 'org-1', 'name': 'Cliente'}],
            'members': [{'user_id': 'kleis-member', 'organization_id': 'org-1'},
                        {'user_id': 'kleis-unlinked', 'organization_id': 'org-1'}],
            'grants': [user_grant('kleis-reader', self.secret.pk), user_grant('kleis-nobody', self.secret.pk),
                       {'subject_type': 'org', 'subject_id': 'org-1', 'object_type': 'article',
                        'object_id': str(self.other.pk), 'narrowing': []},
                       user_grant('kleis-reader', self.team.pk),  # Not restricted in Athena: ignored.
                       {**user_grant('kleis-reader', 'x'), 'object_type': 'tool'}],
            'version': 'v1'}
        output = self.sync()
        self.assertEqual(self.allowed(), {('secret', 'reader'), ('other', 'member')})
        self.assertFalse(self.team.allowed_users.exists())
        self.assertIn('2 restricted articles published, grants changed, 2 users added, 1 removed, '
                      '2 Kleis ids without an Athena link.', output)
        state = KleisSyncState.objects.get(pk=1)
        self.assertEqual(state.grants, self.kleis.grants)
        self.assertTrue(state.etag.startswith('"'))
        self.assertIsNotNone(state.synced_at)

    def test_304_writes_nothing_but_still_replaces_admin_edits(self):
        self.kleis.grants['grants'] = [user_grant('kleis-reader', self.secret.pk)]
        self.sync()
        with CaptureQueriesContext(connection) as queries:
            output = self.sync()
        self.assertIn('grants unchanged (304), 0 users added, 0 removed', output)
        self.assertFalse([q['sql'] for q in queries if ALLOWED in q['sql'] and not q['sql'].startswith('SELECT')])
        self.assertEqual(self.allowed(), {('secret', 'reader')})
        # Kleis answers 304, but the stored answer still undoes a change made in the admin.
        self.secret.allowed_users.add(self.local)
        self.other.allowed_users.add(self.reader)
        self.assertIn('grants unchanged (304), 0 users added, 2 removed', self.sync())
        self.assertEqual(self.allowed(), {('secret', 'reader')})

    def test_updated_at_unchanged(self):
        before = dict(Article.objects.values_list('pk', 'updated_at'))
        self.kleis.grants['grants'] = [user_grant('kleis-reader', self.secret.pk)]
        self.sync()
        self.kleis.grants['grants'] = []
        self.sync()
        self.assertEqual(dict(Article.objects.values_list('pk', 'updated_at')), before)

    def test_reader_added_can_read_and_removed_cannot(self):
        self.client.force_login(self.reader)
        self.assertEqual(self.client.get('/content/secret.md').status_code, 404)
        self.kleis.grants['grants'] = [user_grant('kleis-reader', self.secret.pk)]
        self.sync()
        self.assertEqual(self.client.get('/content/secret.md').status_code, 200)
        self.assertEqual(self.client.get('/content/other.md').status_code, 404)
        self.kleis.grants['grants'] = []
        self.sync()
        self.assertEqual(self.client.get('/content/secret.md').status_code, 404)

    def test_any_error_changes_nothing_and_exits_non_zero(self):
        self.kleis.grants['grants'] = [user_grant('kleis-reader', self.secret.pk)]
        self.sync()
        state = KleisSyncState.objects.values().get(pk=1)
        self.kleis.grants['grants'] = []
        bad_json = reply(200, None)
        bad_json._content = b'not json'
        failures = [
            ('down', None),
            ('/token', reply(401, {'error': 'invalid_client'})),
            ('/api/v1/objects', reply(400, {'error': 'the id 1 is listed twice'})),
            ('/api/v1/grants', reply(500, {})),
            ('/api/v1/grants', reply(302, {})),
            ('/api/v1/grants', bad_json),
            ('/api/v1/grants', reply(200, [])),
            ('/api/v1/grants', reply(200, {'members': [], 'grants': [{'subject_type': 'user'}]})),
            ('/api/v1/grants', reply(200, {'members': [], 'grants': [{**user_grant(7, self.secret.pk)}]})),
            ('/api/v1/grants', reply(200, {'members': [], 'grants': [{**user_grant('kleis-reader', self.other.pk), 'subject_type': 'team'}]})),
        ]
        for path, response in failures:
            with self.subTest(path=path, status=response is not None and response.status_code):
                self.kleis.down = path == 'down'
                self.kleis.failures = {path: response} if response is not None else {}
                output = io.StringIO()
                with self.assertRaises(CommandError):
                    call_command('kleis_sync_grants', stdout=output, stderr=output)
                self.assertRegex(output.getvalue(), r'^Kleis grant sync failed, nothing changed: \w+\n$')
                self.assertNotIn('service-token', output.getvalue())
                self.assertEqual(self.allowed(), {('secret', 'reader')})
                self.assertEqual(KleisSyncState.objects.values().get(pk=1), state)

    def test_help_line_only_when_the_sync_is_on(self):
        self.client.force_login(self.breakglass)
        line = 'Kleis sincroniza esta lista cada 5 minutos; los cambios hechos aquí se reemplazan.'
        url = f'/admin/athena/article/{self.secret.pk}/change/'
        self.assertContains(self.client.get(url), line)
        with override_settings(ATHENA_KLEIS_GRANT_SYNC=False):
            self.assertNotContains(self.client.get(url), line)
        # The admin keeps editing the list as today.
        self.assertContains(self.client.get(url), 'name="allowed_users"')


class KleisGrantSyncOffTests(KleisTestCase):
    def test_kleis_on_without_the_setting_is_off(self):
        output = io.StringIO()
        call_command('kleis_sync_grants', stdout=output)
        self.assertIn('Kleis grant sync is off', output.getvalue())
        self.assertEqual(self.kleis.calls, [])
