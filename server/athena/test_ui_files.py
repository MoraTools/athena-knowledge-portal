import os
import re
import subprocess
import tempfile
from pathlib import Path
from unittest.mock import patch

from django.conf import settings
from django.contrib.auth.models import User
from django.contrib.staticfiles import finders
from django.templatetags.static import static
from django.test import Client, SimpleTestCase, TestCase, override_settings

from . import ui_files
from .models import ApiKey, Article, Download
from .templatetags import ui

KIT = settings.BASE_DIR / 'src/ui-kit'


class KitCopyTests(SimpleTestCase):
    def test_the_copy_is_the_tagged_kit(self):
        subprocess.run(['sha256sum', '--check', '--quiet', 'SHA256SUMS'], cwd=KIT, check=True)
        self.assertEqual((KIT / 'VERSION').read_text().strip(), '1.2.0')
        listed = {line.split('  ', 1)[1] for line in (KIT / 'SHA256SUMS').read_text().splitlines()}
        self.assertEqual({file.relative_to(KIT).as_posix() for file in KIT.rglob('*') if file.is_file()}, listed | {'SHA256SUMS'})


@override_settings(SECURE_SSL_REDIRECT=False, SESSION_COOKIE_SECURE=False)
class UiFileTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.root = User.objects.create_superuser('raiz', password='Root-Example-9348!')
        cls.article = Article.objects.create(title='Guía', slug='guia', summary='s', author='a', body='# Guía', published=True, is_public=True)

    def test_right_hash_is_immutable_and_public_without_a_session(self):
        for path, kind in [('athena.css', 'text/css'), ('django.css', 'text/css'), ('ui-kit/ui-kit.css', 'text/css'),
                           ('ui-kit/icons.svg', 'image/svg+xml'), ('ui-kit/fonts/inter-latin.woff2', 'font/woff2'),
                           ('ui-kit/icons/check-dark.svg', 'image/svg+xml'), ('ui-kit/ui-kit-rail.js', 'text/javascript'),
                           ('ui-kit/ui-kit-sidebar.js', 'text/javascript'), ('ui-kit/ui-kit-sliding-row.js', 'text/javascript')]:
            with self.subTest(path=path), self.assertNumQueries(0):
                response = Client().get(ui_files.address(path))
                self.assertEqual((response.status_code, response['Content-Type']), (200, kind))
                self.assertEqual(response['Cache-Control'], 'public, max-age=31536000, immutable')
                self.assertNotIn('Vary', response)
                self.assertFalse(response.cookies)
        self.assertEqual(Client().get(ui_files.address('ui-kit/ui-kit.css')).content, (KIT / 'ui-kit.css').read_bytes())

    def test_other_hashes_and_paths_are_not_found_and_not_stored(self):
        digest = ui_files.load()[0]
        for path in ['/ui/0000000000000000/athena.css', f'/ui/{digest}/ui-kit/ui-kit.js', f'/ui/{digest}/ui-kit/ui-kit-extra.css',
                     f'/ui/{digest}/ui-kit/ui-kit-chart.js', f'/ui/{digest}/ui-kit/ui-kit-date-picker.js',
                     f'/ui/{digest}/ui-kit/ui-kit-thinking-orb.js',
                     f'/ui/{digest}/../assets/boot.js', f'/ui/{digest}/ui-kit/../athena.css', f'/ui/{digest}/ui-kit/']:
            with self.subTest(path=path):
                response = Client().get(path)
                self.assertEqual((response.status_code, response['Cache-Control']), (404, 'no-store'))

    def test_pages_and_api_stay_private(self):
        for path in ['/', '/content/guia.md', '/api/v1/articles/', '/accounts/login/', '/ui', '/uix/a']:
            with self.subTest(path=path):
                response = Client().get(path)
                self.assertLessEqual({'private', 'no-store'}, {part.strip() for part in response['Cache-Control'].split(',')})
                self.assertNotIn('public', response['Cache-Control'])
                self.assertIn('Cookie', response['Vary'])

    def test_the_hash_follows_the_bytes_of_every_file(self):
        digest, files = ui_files.load()
        self.addCleanup(ui_files._load.cache_clear)
        for path in ['athena.css', 'ui-kit/icons.svg']:
            changed = Path(self.enterContext(tempfile.TemporaryDirectory())) / 'changed'
            changed.write_bytes(files[path] + b' ')
            ui_files._load.cache_clear()
            with self.subTest(path=path), patch.object(ui_files, 'sources', return_value={**ui_files.sources(), path: changed}):
                self.assertNotEqual(ui_files.load()[0], digest)

    def test_the_files_are_read_once_and_with_debug_after_each_change(self):
        self.assertIs(ui_files.load(), ui_files.load())
        self.addCleanup(ui_files._load.cache_clear)
        with self.settings(DEBUG=True), patch.object(ui_files, 'SOURCE', Path(self.enterContext(tempfile.TemporaryDirectory()))):
            (ui_files.SOURCE / 'athena.css').write_text('a{}')
            first = ui_files.load()[0]
            (ui_files.SOURCE / 'athena.css').write_text('b{}')
            os.utime(ui_files.SOURCE / 'athena.css', (1, 1))
            self.assertNotEqual(ui_files.load()[0], first)

    def test_django_css_is_one_layer_with_working_addresses(self):
        css = ui_files.load()[1]['django.css'].decode()
        self.assertTrue(css.startswith('@layer django {'))
        self.assertEqual(css.count('{'), css.count('}'))
        self.assertNotIn('@import', css)
        addresses = set(re.findall(r'url\(["\']?([^)"\']+)', css))
        self.assertIn('/static/admin/img/icon-addlink.svg', addresses)
        for address in addresses:
            self.assertTrue(address.startswith('/static/admin/img/') and finders.find(address.removeprefix('/static/')), address)
        order = [css.index(rule) for rule in ['#changelist-filter {', '.selector {', '.form-row {', '.dashboard .module table th {', '.login {', '.select2-container {', '@media (max-width: 1024px)']]
        self.assertEqual(order, sorted(order))
        self.assertEqual(css.count('SELECTOR (FILTER INTERFACE)'), 1)  # widgets.css once.

    def test_admin_pages_link_three_stylesheets_in_cascade_order(self):
        reader = User.objects.create_user('lectora')
        key = ApiKey.objects.create(name='Clave', user=self.root)
        download = Download.objects.create(title='Plantilla', section='framework')
        self.client.force_login(self.root)
        paths = ['/admin/', '/admin/athena/', '/admin/auth/user/', '/admin/auth/user/?new=1', '/admin/auth/user/add/?_popup=1',
                 f'/admin/auth/user/{self.root.pk}/password/', f'/admin/auth/user/{reader.pk}/delete/', '/admin/password_change/done/',
                 '/admin/athena/downloadevent/', f'/admin/athena/download/{download.pk}/change/']
        for model, pk in [('article', self.article.pk), ('download', download.pk), ('apikey', key.pk)]:
            paths += [f'/admin/athena/{model}/', f'/admin/athena/{model}/add/'] + [f'/admin/athena/{model}/{pk}/{page}/' for page in ['change', 'delete', 'history']]
        pages = {path: self.client.get(path) for path in paths}
        pages['bulk delete'] = self.client.post('/admin/athena/article/', {'action': 'delete_selected', '_selected_action': [self.article.pk]})
        pages['login'] = Client().get('/admin/login/')
        for path, response in pages.items():
            with self.subTest(path=path):
                self.assertEqual(response.status_code, 200)
                page = response.content.decode()
                self.assertNotIn('admin/css/', page)
                self.assertNotIn('<style', page)
                self.assertEqual(re.findall(r'<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"', page),
                                 [ui_files.address(name) for name in ['django.css', 'ui-kit/ui-kit.css', 'athena.css']])
                self.assertNotIn('icons.svg', page)  # {% icon %} draws in the page.
                self.assertNotRegex(page, r'/static/athena/[a-z-]+\.js"')  # Always with the hash.

    def test_own_scripts_have_their_hash_in_the_address(self):
        address = static('athena/article-editor.js')
        self.assertRegex(address, r'^/static/athena/article-editor\.js\?[0-9a-f]{12}$')
        self.assertEqual(static('admin/js/core.js'), '/static/admin/js/core.js')
        self.client.force_login(self.root)
        self.assertContains(self.client.get('/admin/athena/article/add/'), f'<script src="{address}"></script>')
        changed = Path(self.enterContext(tempfile.TemporaryDirectory())) / 'changed.js'
        changed.write_text('changed')
        self.addCleanup(ui_files.script_hash.cache_clear)
        ui_files.script_hash.cache_clear()
        with patch.object(ui_files.finders, 'find', return_value=str(changed)):
            self.assertNotEqual(static('athena/article-editor.js'), address)

    def test_scripts_name_only_icons_that_the_page_holds(self):
        places = ['src/*.js', 'src/assets/*.js', 'server/athena/static/athena/*.js', 'server/athena/templates/*.md', 'server/athena/views.py']
        code = '\n'.join(file.read_text() for place in places for file in settings.BASE_DIR.glob(place))
        calls = re.findall(r"[^\n]*(?:athenaIcon\(|data-icon=)[^\n]*|(?:iconNode|tool)\('[a-z-]+'", code)
        named = {name for name in re.findall(r'''['"]([a-z-]+\d?)['"]''', '\n'.join(calls)) if name in ui.drawings(ui_files.load()[0])}
        self.assertEqual(sorted(named), ui.SCRIPT_ICONS)

    def test_admin_lists_and_forms_keep_the_translations_of_django_scripts(self):
        self.client.force_login(self.root)
        for path in ['/admin/athena/article/', '/admin/athena/article/add/', '/admin/athena/apikey/add/']:
            page = self.client.get(path).content.decode()
            self.assertLess(page.index('/admin/jsi18n/'), page.index('admin/js/'), path)
        # A list takes the action script only, not the scripts of the edit form.
        scripts = re.findall(r'<script src="([^"]+)"', self.client.get('/admin/athena/article/').content.decode())
        self.assertEqual([path for path in scripts if '/admin/js/' in path or path.startswith('/vendor/')], ['/static/admin/js/actions.js'])
        self.assertContains(self.client.get('/admin/athena/article/?_popup=1'), 'RelatedObjectLookups.js')

    def test_every_page_has_one_main_and_one_navigation_beside_its_frame(self):
        self.client.force_login(self.root)
        for path in ['/', '/accounts/password_change/', '/admin/', '/admin/athena/article/']:
            with self.subTest(path=path):
                page = self.client.get(path).content.decode()
                self.assertEqual(page.count('id="page-content"'), 1)
                self.assertNotIn('id="main"', page)  # Docsify adds this id to the article.
                self.assertIn('<div id="rail" class="sidebar app-navigation" data-variant="inset"', page)
                self.assertRegex(page, r'<div id="rail"[^>]*>\s*<sidebar-handle aria-label="Ancho de la navegación" data-icons-text="Solo iconos" data-hidden-text="Oculta"></sidebar-handle>\s*<nav ')
                self.assertEqual(page.count('ui-kit-sidebar.js"></script>'), 1)
                self.assertRegex(page, r'</nav>\s*</div>\s*<div class="app-frame">')
                bar = page.split('<header class="top-bar">', 1)[1].split('</header>', 1)[0]
                self.assertLess(bar.index('data-sidebar-toggle="icons"'), bar.index('<nav class="breadcrumb'))
                self.assertTrue(bar.rstrip().endswith('</div>') and bar.count('data-suite-toggle=') == 2)

    def test_docsify_finds_an_empty_sidebar_before_the_navigation(self):
        self.client.force_login(self.root)
        page = self.client.get('/').content.decode()
        self.assertLess(page.index('<div class="sidebar"></div>'), page.index('id="rail"'))
