import hashlib
import io
import json
import re
import tempfile
import zipfile
from pathlib import Path
from unittest import mock

from django.contrib.auth.models import User
from django.core.files.base import ContentFile
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.test import Client, TestCase, override_settings

from .models import ApiKey, Download, DownloadEvent

KEY = 'test-key-for-the-installer-link-0123456789-'
INSTRUCTIONS = '# Instalación\r\n\r\nPaso 1: descargue el archivo.\n'.encode()


def installer(text=INSTRUCTIONS, name='INSTALL.md'):
    data = io.BytesIO()
    with zipfile.ZipFile(data, 'w', zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(name, text)
    return data.getvalue()


@override_settings(SECURE_SSL_REDIRECT=False, SESSION_COOKIE_SECURE=False, PUBLIC_ORIGIN='https://athena.test')
class OuroborosInstallerTests(TestCase):
    """The installer of Ouroboros: one link with a key, no account (DL-0038)."""

    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.key_file = folder / 'ouroboros-key'
        self.key_file.write_text(KEY + '\n')
        self.enterContext(override_settings(MEDIA_ROOT=folder / 'media', ATHENA_OUROBOROS_KEY_FILE=str(self.key_file)))
        self.link = f'/ouroboros/{KEY}/'
        self.newest = self.add('ouroboros-0.10.0.zip', note='Corrige la actualización')
        self.older = self.add('ouroboros-0.9.1.zip')  # Uploaded later: the version number decides, not the date.
        self.root = User.objects.create_superuser('root')

    def add(self, name, data=None, **fields):
        data = installer(name.encode() + b'\n' + INSTRUCTIONS) if data is None else data
        return Download.objects.create(**{'title': name, 'section': 'ouroboros', 'file': ContentFile(data, name=name), **fields})

    def assertHeaders(self, response):
        self.assertIn('no-store', response['Cache-Control'])
        self.assertIn('noindex', response['X-Robots-Tag'])
        self.assertFalse(response.cookies)
        self.assertNotIn(KEY, str(response.headers))

    def assertNotFound(self, url):
        response = self.client.get(url)
        self.assertEqual(response.status_code, 404, url)
        self.assertHeaders(response)
        self.assertNotIn(KEY.encode(), response.content)
        return response.content

    def test_link_gives_the_instructions_of_the_newest_version(self):
        response = self.client.get(self.link)
        self.assertEqual((response.status_code, response['Content-Type']), (200, 'text/markdown; charset=utf-8'))
        self.assertEqual(response.content, b'ouroboros-0.10.0.zip\n' + INSTRUCTIONS)
        self.assertHeaders(response)
        self.assertFalse(DownloadEvent.objects.exists())

    def test_latest_json_describes_the_newest_version(self):
        response = self.client.get(self.link + 'latest.json')
        self.assertEqual((response.status_code, response['Content-Type']), (200, 'application/json'))
        self.assertEqual(response.json(), {
            'version': '0.10.0', 'filename': 'ouroboros-0.10.0.zip', 'size': self.newest.size, 'sha256': self.newest.sha256,
            'note': 'Corrige la actualización', 'created_at': self.newest.created_at.isoformat()})
        self.assertHeaders(response)
        self.assertFalse(DownloadEvent.objects.exists())

    def test_each_published_version_downloads_and_is_logged_without_the_key(self):
        self.client.force_login(self.root)  # Also a signed-in browser is the installer here.
        client = Client()
        with mock.patch('athena.notify.start') as start, self.captureOnCommitCallbacks(execute=True):
            for browser, item in [(client, self.newest), (self.client, self.older)]:
                response = browser.get(self.link + item.filename)
                data = b''.join(response.streaming_content)
                self.assertEqual((response.status_code, response['Content-Type']), (200, 'application/zip'))
                self.assertEqual(int(response['Content-Length']), len(data))
                self.assertEqual(hashlib.sha256(data).hexdigest(), item.sha256)
                self.assertHeaders(response)
        start.assert_not_called()
        self.assertEqual(list(DownloadEvent.objects.order_by('pk').values_list(
            'user', 'username', 'download_id', 'title', 'filename', 'size', 'sha256', 'path')), [
            (None, 'instalador de Ouroboros', item.pk, item.title, item.filename, item.size, item.sha256, '/ouroboros/' + item.filename)
            for item in [self.newest, self.older]])
        # The admin shows a row that has no account.
        page = self.client.get('/admin/').content.decode()
        self.assertIn('<strong>instalador de Ouroboros</strong> descargó', page)
        listing = self.client.get('/admin/athena/downloadevent/')
        self.assertContains(listing, '<td class="field-username">instalador de Ouroboros</td>', html=True)
        detail = self.client.get(f'/admin/athena/downloadevent/{DownloadEvent.objects.first().pk}/change/')
        self.assertEqual(detail.status_code, 200)
        for text in [page, listing.content.decode(), detail.content.decode()]:
            self.assertNotIn(KEY, text)

    def test_every_other_request_gets_the_same_404(self):
        self.add('ouroboros-1.0.0.zip', published=False)
        self.add('ouroboros-2.0.0.zip', section='packages')
        for name in ['ouroboros-3.0.zip', 'ouroboros-3.0.0-rc1.zip', 'Ouroboros-3.0.0.zip', 'ouroboros-3.0.0.zip.txt', 'notas.zip']:
            self.add(name)
        paths = [self.link + name for name in [
            'ouroboros-1.0.0.zip', 'ouroboros-2.0.0.zip', 'ouroboros-3.0.zip', 'ouroboros-3.0.0-rc1.zip', 'Ouroboros-3.0.0.zip',
            'ouroboros-3.0.0.zip.txt', 'notas.zip', 'ouroboros-9.9.9.zip', 'INSTALL.md', 'latest.json/', '../latest.json', KEY]]
        paths += ['/ouroboros/', '/ouroboros/' + KEY, '/ouroboros//', '/ouroboros/latest.json']
        for wrong in ['wrong', KEY[:-1], KEY + 'x', KEY.upper(), 'clave-ñ']:
            paths += [f'/ouroboros/{wrong}/' + name for name in ['', 'latest.json', 'ouroboros-0.10.0.zip']]
        answers = {self.assertNotFound(path) for path in paths}
        self.assertEqual(self.client.get(self.link + 'latest.json').json()['version'], '0.10.0')  # The other files are ignored.
        valid = [self.link, self.link + 'latest.json', self.link + 'ouroboros-0.10.0.zip']
        for text in ['', ' \n', None]:  # No key on the server.
            self.key_file.unlink() if text is None else self.key_file.write_text(text)
            answers |= {self.assertNotFound(path) for path in [*valid, '/ouroboros//', '/ouroboros//latest.json']}
        self.key_file.write_text(KEY)
        Download.objects.filter(section='ouroboros').update(published=False)
        answers |= {self.assertNotFound(path) for path in valid}
        self.assertEqual(len(answers), 1)
        self.assertFalse(DownloadEvent.objects.exists())

    def test_a_zip_without_usable_instructions_is_404(self):
        for number, data in enumerate([installer(name='docs/INSTALL.md'), installer(b'x' * (1024 * 1024 + 1)), b'no zip']):
            self.add(f'ouroboros-1.{number}.0.zip', data)
            self.assertNotFound(self.link)
        self.add('ouroboros-1.3.0.zip', installer(b'x' * 1024 * 1024))
        self.assertEqual(len(self.client.get(self.link).content), 1024 * 1024)
        gone = self.add('ouroboros-1.4.0.zip')
        gone.file.storage.delete(gone.file.name)  # A row whose file is gone.
        self.assertNotFound(self.link)
        self.assertNotFound(self.link + gone.filename)

    def test_only_get_and_head(self):
        for path in [self.link, self.link + 'latest.json', self.link + 'ouroboros-0.10.0.zip']:
            response = self.client.head(path)
            self.assertEqual((response.status_code, b''.join(response)), (200, b''))
            self.assertHeaders(response)
        self.assertEqual(int(response['Content-Length']), self.newest.size)
        browser = Client(enforce_csrf_checks=True)
        for path in [self.link, '/ouroboros/wrong/']:
            for method in ['post', 'put', 'patch', 'delete', 'options']:
                response = getattr(browser, method)(path)
                self.assertEqual((response.status_code, response['Allow']), (405, 'GET, HEAD'))
                self.assertHeaders(response)

    def test_the_key_is_in_no_log(self):
        browser = Client(enforce_csrf_checks=True, raise_request_exception=False)
        with self.assertLogs(level='DEBUG') as logs:
            for path in [self.link + 'missing.zip', '/ouroboros/' + KEY, f'/ouroboros/x{KEY}/']:
                self.assertEqual(browser.get(path).status_code, 404)
            self.assertEqual(browser.post(self.link).status_code, 405)
            with mock.patch('athena.views.ouroboros_installers', side_effect=RuntimeError):
                self.assertEqual(browser.get(self.link).status_code, 500)
            response = browser.get(self.link, RAW_URI=self.link)
        self.assertIn('Not Found: /ouroboros/', '\n'.join(logs.output))
        self.assertNotIn(KEY, '\n'.join(logs.output))
        self.assertEqual(response.wsgi_request.environ['RAW_URI'], '/ouroboros/')  # Gunicorn's access log reads it.

    def test_descargas_shows_the_sentence_only_with_a_key(self):
        self.assertEqual(self.client.get('/downloads.md').status_code, 404)
        self.client.force_login(self.root)
        page = self.client.get('/downloads.md').content.decode()
        self.assertIn('Para instalarlo, dale esta frase a tu agente (Claude Code, Codex, OpenCode u otro):</p>\n\n<pre data-wrap><code>'
                      f'Instala Ouroboros. Lee las instrucciones con curl y síguelas: https://athena.test{self.link}</code></pre>\n', page)
        self.assertLess(page.index('## Ouroboros'), page.index('Para instalarlo'))
        # The highest version is the current one, not the newest upload.
        row = page[page.index(f'id="download-file-{self.newest.slug}"'):]
        self.assertIn('Versión actual', row[:row.index('</article>')])
        self.assertEqual(page.count('Versión actual'), 1)
        self.key_file.unlink()
        page = self.client.get('/downloads.md').content.decode()
        self.assertNotIn('Para instalarlo', page)
        self.assertNotIn(KEY, page)
        self.assertEqual(page.count('Versión actual'), 1)

    def test_section_order_api_upload_and_migration(self):
        self.assertEqual([key for key, _ in Download.SECTIONS], ['framework', 'packages', 'ouroboros', 'exercises', 'previous'])
        key = ApiKey(user=self.root, scope='articles', name='test')
        write = {'HTTP_AUTHORIZATION': 'Bearer ' + key.issue()}
        key.save()
        response = self.client.post('/api/v1/downloads/', {'title': 'Ouroboros 0.11.0', 'section': 'ouroboros',
                                                           'file': SimpleUploadedFile('ouroboros-0.11.0.zip', installer())}, **write)
        self.assertEqual((response.status_code, response.json()['section']), (201, 'ouroboros'), response.content)
        self.assertEqual(self.client.get(self.link + 'latest.json').json()['version'], '0.11.0')
        url = f"/api/v1/downloads/{response.json()['slug']}/"
        self.assertEqual(self.client.patch(url, json.dumps({'section': 'previous'}), content_type='application/json', **write).status_code, 200)
        self.assertEqual(self.client.get(self.link + 'latest.json').json()['version'], '0.10.0')
        schema = Path(__file__).parents[1].joinpath('openapi.json').read_text()
        values = [re.findall(r'"(\w+)"', text) for text in re.findall(r'"enum": \[([^\]]*"packages"[^\]]*)\]', schema)]
        self.assertEqual(values, [[key for key, _ in Download.SECTIONS]] * 2)
        call_command('makemigrations', check=True, dry_run=True, verbosity=0)
