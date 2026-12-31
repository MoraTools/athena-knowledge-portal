import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parents[2]
DEBUG = os.environ.get('ATHENA_DEBUG') == '1'
SECRET_KEY = os.environ.get('ATHENA_SECRET_KEY', '')
if not SECRET_KEY:
    raise RuntimeError('Set ATHENA_SECRET_KEY to a random secret before starting Athena.')
ALLOWED_HOSTS = os.environ.get('ATHENA_HOSTS', 'localhost,127.0.0.1').split(',')
# PDF links and cache keys must not depend on client-controlled Host headers.
PUBLIC_ORIGIN = os.environ.get('ATHENA_PUBLIC_ORIGIN', 'https://athena.moratechnology.com').rstrip('/')
CSRF_TRUSTED_ORIGINS = [f'https://{host}' for host in ALLOWED_HOSTS]
INSTALLED_APPS = [
    'athena',  # First: form widgets look for templates only in the apps, and athena/templates/admin/widgets/ replaces Django's.
    'django.contrib.admin', 'django.contrib.auth', 'django.contrib.contenttypes',
    'django.contrib.sessions', 'django.contrib.messages', 'django.contrib.staticfiles',
]
MIDDLEWARE = [
    'django.middleware.security.SecurityMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'athena.admin.AdminLanguageMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
    'athena.middleware.AccessMiddleware',
]
ROOT_URLCONF = 'athena.urls'
TEMPLATES = [{
    'BACKEND': 'django.template.backends.django.DjangoTemplates', 'APP_DIRS': True,
    'DIRS': [BASE_DIR / 'server/athena/templates', BASE_DIR / 'src'],
    'OPTIONS': {'context_processors': [
        'django.template.context_processors.request', 'django.contrib.auth.context_processors.auth',
        'django.contrib.messages.context_processors.messages',
    ]},
}]
DATA_DIR = Path(os.environ.get('ATHENA_DATA_DIR', BASE_DIR / 'data'))
DATA_DIR.mkdir(parents=True, exist_ok=True)
DATABASES = {'default': {'ENGINE': 'django.db.backends.sqlite3', 'NAME': DATA_DIR / 'athena.sqlite3',
                         'OPTIONS': {'timeout': 20, 'transaction_mode': 'IMMEDIATE'}}}
# Downloads live here and are served only through the signed-in /downloads/<slug> view and the installer link, never as MEDIA_URL.
MEDIA_ROOT = DATA_DIR / 'media'
# Phone notifications for template downloads and sign-ins; no readable topic file means they are off.
ATHENA_NTFY_SERVER = os.environ.get('ATHENA_NTFY_SERVER', 'https://ntfy.sh')
ATHENA_NTFY_TOPIC_FILE = os.environ.get('ATHENA_NTFY_TOPIC_FILE', '/etc/athena/ntfy-topic')
# The key of the Ouroboros installer link; no readable key file means that the link is off.
ATHENA_OUROBOROS_KEY_FILE = os.environ.get('ATHENA_OUROBOROS_KEY_FILE', '/etc/athena/ouroboros-key')
AUTH_PASSWORD_VALIDATORS = [
    {'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator'},
    {'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator', 'OPTIONS': {'min_length': 12}},
    {'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator'},
    {'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator'},
]
LANGUAGE_CODE = 'es'
# The languages AdminLanguageMiddleware may activate for Django's own admin strings; others fall back to Spanish.
LANGUAGES = [('es', 'Español'), ('en', 'English')]
FORMAT_MODULE_PATH = ['athena.formats']
TIME_ZONE = 'America/Lima'
USE_TZ = True
STATIC_URL = '/static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'
STORAGES = {
    'default': {'BACKEND': 'django.core.files.storage.FileSystemStorage'},
    'staticfiles': {'BACKEND': 'athena.ui_files.StaticFiles'},
}
DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'
LOGIN_URL = '/accounts/login/'
LOGIN_REDIRECT_URL = '/'
LOGOUT_REDIRECT_URL = '/accounts/login/'
SESSION_COOKIE_AGE = 30 * 24 * 60 * 60
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = 'Lax'
SESSION_COOKIE_SECURE = not DEBUG
CSRF_COOKIE_SECURE = not DEBUG
SECURE_SSL_REDIRECT = not DEBUG
SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
SECURE_HSTS_SECONDS = 31536000 if not DEBUG else 0
SECURE_HSTS_INCLUDE_SUBDOMAINS = not DEBUG
SECURE_HSTS_PRELOAD = not DEBUG
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = 'same-origin'
X_FRAME_OPTIONS = 'DENY'
# Limits non-file request data only. Uploaded files above FILE_UPLOAD_MAX_MEMORY_SIZE stream to
# temporary files, so large downloads are limited by the proxy (deploy/Caddyfile), not here.
DATA_UPLOAD_MAX_MEMORY_SIZE = 27 * 1024 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 1024 * 1024
