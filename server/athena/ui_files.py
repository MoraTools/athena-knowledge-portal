"""The stylesheets, icons and fonts of the interface at one address with a content hash: /ui/<hash>/<path>.

Served: the UI kit (src/ui-kit, an unchanged copy), src/athena.css, and django.css, which is Django's own admin CSS in a
cascade layer below the kit. A new byte in any of them gives a new address, so browsers may keep the files for a year.
"""
import hashlib
import mimetypes
import posixpath
import re
from functools import lru_cache
from pathlib import Path

from django.conf import settings
from django.contrib.staticfiles import finders
from django.contrib.staticfiles.storage import StaticFilesStorage
from django.http import HttpResponse
from django.views.decorators.http import require_safe

SOURCE = settings.BASE_DIR / 'src'
# No page loads these files of the kit copy: Athena has its own scripts.
NOT_SERVED = {'ui-kit.js', 'ui-kit-extra.css', 'ui-kit-chart.js', 'ui-kit-date-picker.js'}
# Django's admin CSS in the order in which its templates and widgets link it. forms.css imports widgets.css.
DJANGO_CSS = ['admin/css/' + name + '.css' for name in (
    'base', 'changelists', 'widgets', 'forms', 'dashboard', 'login', 'unusable_password_field',
    'vendor/select2/select2', 'autocomplete', 'responsive')]


def sources():
    kit = [file for file in (SOURCE / 'ui-kit').rglob('*') if file.is_file() and file.name not in NOT_SERVED]
    return {file.relative_to(SOURCE).as_posix(): file for file in [*kit, SOURCE / 'athena.css']}


def django_css():
    parts = []
    for name in DJANGO_CSS:
        with open(finders.find(name), encoding='utf-8') as file:
            css = re.sub(r'@import url\([^)]*\);', '', file.read())
        folder = settings.STATIC_URL + posixpath.dirname(name)
        parts.append(re.sub(r'url\((["\']?)(?!data:|[a-z]+:|/|#)([^)"\']+)\1\)',
                            lambda match: f'url({posixpath.normpath(posixpath.join(folder, match[2]))})', css))
    return '@layer django {\n' + '\n'.join(parts) + '\n}\n'


@lru_cache(maxsize=1)
def _load(_changed):
    files = {path: file.read_bytes() for path, file in sources().items()} | {'django.css': django_css().encode()}
    digest = hashlib.sha256()
    for path, body in sorted(files.items()):
        digest.update(f'{path}\0{len(body)}\0'.encode() + body)
    return digest.hexdigest()[:16], files


def load():
    """(hash, {path: bytes}): read once per process; with DEBUG on, again after each change of a file."""
    return _load(tuple(file.stat().st_mtime_ns for file in sources().values()) if settings.DEBUG else None)


def address(path=''):
    return f'/ui/{load()[0]}/{path}'


@require_safe
def serve(request, digest, path):
    current, files = load()
    if digest != current or path not in files:
        return HttpResponse(status=404, headers={'Cache-Control': 'no-store'})
    return HttpResponse(files[path], content_type=mimetypes.guess_type(path)[0] or 'text/plain',
                        headers={'Cache-Control': 'public, max-age=31536000, immutable'})


@lru_cache(maxsize=None)
def script_hash(name):
    return hashlib.sha256(Path(finders.find(name)).read_bytes()).hexdigest()[:12]


class StaticFiles(StaticFilesStorage):
    """Athena's own scripts, /static/athena/*.js, get their content hash in the address. The web server sends no lifetime for
    them, so a browser keeps one for a tenth of its age: a new page would run the old script for a day or more."""

    def url(self, name):
        return super().url(name) + (f'?{script_hash(name)}' if name.startswith('athena/') else '')
