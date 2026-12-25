import hashlib
import re
import secrets
import unicodedata
import uuid
from datetime import timedelta
from pathlib import PurePath

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.files.storage import FileSystemStorage
from django.db import models, transaction
from django.db.models import Q
from django.dispatch import receiver
from django.utils import timezone
from django.utils.text import slugify


def token_expiry():
    return timezone.now() + timedelta(days=90)


# Tags that place an article (Primeros pasos on the home) and are no subject: no chip, no topic. Same set as src/app.js.
PLACEMENT_TAGS = ('primeros-pasos',)


def topic_id(tag):
    """The Guías section id of a tag, as src/app.js guideTopicId(normalize(tag)) gives it."""
    key = ' '.join(re.sub('[\u0300-\u036f]', '', unicodedata.normalize('NFD', tag)).lower().split())
    return 'guide-topic-' + re.sub(r'[^a-z0-9]+', '-', key).strip('-') if key else 'guide-untagged'


def release_key(title):
    """A Versión article and a Download match when their titles are equal after trim and case fold."""
    return title.strip().casefold()


def download_family(title):
    """The package family of a file: its title before the first version with a dot ('Plantilla base 3.2.0' gives
    'Plantilla base'); a title without one is its own family ('Office 365 conector')."""
    return re.split(r'\s+v?\d+(?:\.\d+)+\b', title.strip(), maxsplit=1)[0]


class Article(models.Model):
    KINDS = [('guide', 'Guía'), ('page', 'Página'), ('tool', 'Herramienta'),
             ('announcement', 'Anuncio'), ('release', 'Versión')]
    title = models.CharField('título', max_length=240)
    slug = models.SlugField('dirección', max_length=180, unique=True,
                            help_text='Se conserva después de crear el artículo para mantener sus enlaces.')
    kind = models.CharField('tipo', max_length=20, choices=KINDS, default='guide')
    summary = models.CharField('resumen', max_length=1000)
    author = models.CharField('autor', max_length=240)
    date = models.DateField('fecha', default=timezone.localdate)
    tags = models.JSONField('etiquetas', default=list, blank=True)
    FORMATS = [('markdown', 'Markdown'), ('html', 'HTML')]
    format = models.CharField('formato', max_length=10, choices=FORMATS, default='markdown',
                              help_text='HTML se muestra aislado en el lector, con su propio CSS y JavaScript.')
    body = models.TextField('contenido', blank=True)
    status = models.CharField('estado de herramienta', max_length=20, blank=True,
                              choices=[('stable', 'Estable'), ('alpha', 'Alfa'), ('coming-soon', 'Próximamente')])
    url = models.URLField('sitio oficial', blank=True)
    download_file = models.CharField('descarga aprobada', max_length=240, blank=True)
    published = models.BooleanField('publicado', default=False)
    is_public = models.BooleanField('acceso público', default=False,
                                    help_text='Si está publicado, cualquier persona puede leer el artículo, sus imágenes y sus PDF sin una cuenta. Los borradores siguen restringidos.')
    is_restricted = models.BooleanField('acceso restringido', default=False,
                                        help_text='Solo los usuarios seleccionados y los superusuarios pueden ver el artículo, sus imágenes y sus PDF.')
    allowed_users = models.ManyToManyField(settings.AUTH_USER_MODEL, blank=True, related_name='restricted_articles',
                                           verbose_name='usuarios')
    pdf = models.BinaryField(blank=True, default=bytes)
    pdf_name = models.CharField(max_length=240, blank=True, editable=False)
    pdf_only = models.BooleanField('solo PDF', default=False,
                                   help_text='El PDF adjunto es el contenido del artículo. El lector no ofrece «Exportar PDF».')
    share_image = models.ForeignKey(
        'ManagedImage', null=True, blank=True, on_delete=models.SET_NULL, related_name='+',
        verbose_name='imagen para compartir', help_text=(
            'Opcional. Con esta imagen, el enlace para compartir muestra una vista previa en WhatsApp, Teams o Slack. '
            'Cualquier persona que tenga el enlace ve el título, el resumen y la imagen, también si el artículo '
            'es solo para usuarios con cuenta. Los borradores y los artículos restringidos no muestran la vista previa. '
            'PNG o JPEG, al menos 600 × 315 píxeles (mejor 1200 × 630), hasta 5 MB.'))
    updated_at = models.DateTimeField(auto_now=True)
    # Counted with update(), so a read does not change updated_at (the PDF cache key).
    views = models.PositiveIntegerField('lecturas', default=0, editable=False)

    class Meta:
        ordering = ['-date', 'title']
        verbose_name = 'artículo'
        verbose_name_plural = 'artículos'

    def __str__(self):
        return self.title

    def clean(self):
        errors = {}
        if not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*', self.slug or ''):
            errors['slug'] = 'Use letras minúsculas, números y guiones.'
        if not isinstance(self.tags, list) or len(self.tags) > 30 or any(
            not isinstance(tag, str) or not tag.strip() or len(tag) > 80 for tag in self.tags
        ):
            errors['tags'] = 'Use hasta 30 etiquetas de texto, con un máximo de 80 caracteres cada una.'
        if len(self.body.encode('utf-8')) > 1024 * 1024:
            errors['body'] = 'El contenido no puede superar 1 MiB.'
        if not self.body.strip() and not self.pdf:
            errors['body'] = 'Escriba contenido o adjunte un PDF.'
        if self.kind == 'tool' and not self.status:
            errors['status'] = 'Seleccione el estado de la herramienta.'
        if self.kind != 'tool' and self.status:
            errors['status'] = 'Solo las herramientas tienen este estado.'
        if self.url and not self.url.startswith('https://'):
            errors['url'] = 'Use una dirección HTTPS.'
        if self.is_restricted and self.is_public:
            errors['is_public'] = 'Un artículo restringido no puede ser público.'
        if errors:
            raise ValidationError(errors)

    @property
    def topic_tags(self):
        return [tag for tag in self.tags if tag.lower() not in PLACEMENT_TAGS]

    @property
    def topic_links(self):
        """(tag, Guías topic id) of each topic tag, for the chips that open the topic filter."""
        return [(tag, topic_id(tag)) for tag in self.topic_tags]

    @property
    def download_row_id(self):
        """The Descargas row id of download_file: the newest published file of that name."""
        name = PurePath(self.download_file)
        # Storage adds "_" and 7 characters to a name that is already taken (Storage.get_available_name).
        stored = rf'/{re.escape(name.stem)}(_[A-Za-z0-9]{{7}})?{re.escape(name.suffix)}$'
        slug = Download.objects.filter(published=True, file__regex=stored).order_by(
            '-created_at').values_list('slug', flat=True).first()
        return 'download-file-' + (slug or download_slug(self.download_file))

    @property
    def access(self):
        return 'restricted' if self.is_restricted else 'public' if self.is_public else 'account'

    def get_absolute_url(self):
        return '/#/content/' + self.slug

    def save(self, *args, **kwargs):
        from .images import check_references, sync_image_usage
        # SQLite IMMEDIATE serializes this check with image cleanup, including admin/API outer transactions.
        with transaction.atomic():
            body, format = self.body, self.format
            if self.pk and kwargs.get('update_fields') is not None and 'body' not in kwargs['update_fields']:
                body, format = Article.objects.values_list('body', 'format').get(pk=self.pk)
            check_references(body, actor=getattr(self, '_image_actor', None), html=format == 'html')
            if self.share_image_id and not ManagedImage.objects.filter(pk=self.share_image_id).exists():
                raise ValidationError({'share_image': 'La imagen para compartir ya no está disponible. Súbala de nuevo.'})
            super().save(*args, **kwargs)
            sync_image_usage()


class ManagedImage(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    uploader = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    format = models.CharField(max_length=4, choices=[('png', 'PNG'), ('jpg', 'JPEG'), ('webp', 'WebP'), ('gif', 'GIF'),
                                                     ('mp4', 'MP4')])
    size = models.PositiveIntegerField()
    sha256 = models.CharField(max_length=64)
    width = models.PositiveIntegerField()  # 0 for a video whose tracks give no size.
    height = models.PositiveIntegerField()
    created_at = models.DateTimeField(default=timezone.now)
    unused_since = models.DateTimeField(default=timezone.now, null=True)

    def __str__(self):
        return f'{self.get_format_display()} {self.width} × {self.height}'

    @property
    def filename(self):
        return f'{self.pk.hex}.{self.format}'

    @property
    def content_type(self):
        return {'png': 'image/png', 'jpg': 'image/jpeg', 'webp': 'image/webp', 'gif': 'image/gif',
                'mp4': 'video/mp4'}[self.format]

    def get_absolute_url(self):
        return f'/article-images/{self.pk}/'


def readable_articles(user, articles=None):
    """The selected-users rule: a restricted article exists only for active superusers and its listed users."""
    articles = Article.objects.all() if articles is None else articles
    if not user.is_authenticated or not user.is_active:
        return articles.filter(is_restricted=False)
    if user.is_superuser:
        return articles
    listed = Article.allowed_users.through.objects.filter(user_id=user.pk).values('article_id')
    return articles.filter(Q(is_restricted=False) | Q(pk__in=listed))


def visible_articles(user, *, include_drafts=False):
    """One reader policy; API callers must also restrict draft access by key scope."""
    articles = readable_articles(user)
    if not user.is_authenticated or not user.is_active:
        return articles.filter(published=True, is_public=True)
    if include_drafts and user.has_perm('athena.change_article'):
        return articles
    return articles.filter(published=True)


class ApiKey(models.Model):
    name = models.CharField('nombre', max_length=100)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, verbose_name='usuario')
    scope = models.CharField('permiso', max_length=10, default='read',
                            choices=[('read', 'Lectura'), ('articles', 'Administrar artículos'), ('admin', 'Administrar usuarios y artículos')])
    digest = models.CharField(max_length=64, unique=True, editable=False)
    password_digest = models.CharField(max_length=64, editable=False)
    expires_at = models.DateTimeField('vence', default=token_expiry)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = 'clave de API'
        verbose_name_plural = 'claves de API'

    def __str__(self):
        return self.name

    def issue(self):
        raw = 'athena_' + secrets.token_urlsafe(32)
        self.digest = hashlib.sha256(raw.encode()).hexdigest()
        self.password_digest = hashlib.sha256(self.user.password.encode()).hexdigest()
        return raw


class LoginAttempt(models.Model):
    key = models.CharField(max_length=64, primary_key=True)
    count = models.PositiveIntegerField(default=0)
    started_at = models.DateTimeField(default=timezone.now)
    locked_until = models.DateTimeField(null=True, blank=True)
    lockouts = models.PositiveIntegerField(default=0)


class KleisLink(models.Model):
    """The Kleis person (ID token sub) of an Athena user: sign-in with Kleis matches users only by this, never by email."""
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name='kleis_link')
    subject = models.CharField(max_length=255, unique=True)
    role = models.CharField(max_length=20, blank=True)  # The last role Kleis gave: admin, editor or reader.
    checked_at = models.DateTimeField(null=True, blank=True)
    # Set only when kleis_check disabled an active user, so a user that a local admin disabled is never re-enabled.
    disabled_by_kleis = models.BooleanField(default=False)


class KleisSyncState(models.Model):
    """One row (pk 1): the last good Kleis grants answer, its ETag and when kleis_sync_grants last succeeded."""
    etag = models.CharField(max_length=200, blank=True)
    # Kept so a 304 still lets the sync undo admin edits and pick up new links and restricted articles.
    grants = models.JSONField(null=True, blank=True)
    synced_at = models.DateTimeField(null=True, blank=True)


class ArticleRead(models.Model):
    """One counted read per reader and article per hour; rows older than an hour are deleted, so no history is kept."""
    key = models.CharField(max_length=64, primary_key=True)
    started_at = models.DateTimeField(default=timezone.now, db_index=True)


class KeepNameStorage(FileSystemStorage):
    """Keep the uploaded file name (spaces, '+') so a download arrives with its original name."""

    def get_valid_name(self, name):
        name = ''.join(char for char in PurePath(name).name if char.isprintable())
        return name if name.strip(' .') else super().get_valid_name(name or 'archivo')


def download_slug(name):
    return slugify(name.replace('.', '-'))[:170].strip('-_') or 'archivo'


class Download(models.Model):
    SECTIONS = [('framework', 'Framework'), ('packages', 'Paquetes'), ('exercises', 'Ejercicios'),
                ('previous', 'Versiones anteriores')]
    title = models.CharField('título', max_length=240)
    slug = models.SlugField('dirección', max_length=180, unique=True, editable=False)
    section = models.CharField('sección', max_length=20, choices=SECTIONS, default='framework')
    file = models.FileField('archivo', upload_to='downloads/', max_length=300, storage=KeepNameStorage())
    size = models.PositiveBigIntegerField('tamaño', default=0, editable=False)
    sha256 = models.CharField('SHA-256', max_length=64, editable=False)
    note = models.CharField('nota', max_length=300, blank=True)
    published = models.BooleanField('publicado', default=True)
    created_at = models.DateTimeField('creado', auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['section', '-created_at']
        verbose_name = 'descarga'
        verbose_name_plural = 'archivos de descarga'

    def __str__(self):
        return self.title

    @property
    def filename(self):
        return PurePath(self.file.name).name

    def save(self, *args, **kwargs):
        new_file = not self.file._committed and (
            kwargs.get('update_fields') is None or 'file' in kwargs['update_fields'])
        if new_file:  # Measure before taking the write lock; storage copies only inside the transaction.
            upload, upload_name = self.file, self.file.name
            digest = hashlib.sha256()
            for chunk in self.file.chunks():
                digest.update(chunk)
            self.size, self.sha256 = self.file.size, digest.hexdigest()
        # shortcut: a later outer rollback can leave an unreferenced file; add rollback cleanup if required.
        try:
            # IMMEDIATE serializes slug selection and media writes with uploads and backups.
            with transaction.atomic(using=kwargs.get('using')):
                old = Download.objects.filter(pk=self.pk).values_list('file', flat=True).first() if new_file and self.pk else None
                if not self.slug:
                    base = self.slug = download_slug(self.filename)
                    number = 1
                    while Download.objects.filter(slug=self.slug).exists():
                        number += 1
                        self.slug = f'{base}-{number}'
                super().save(*args, **kwargs)
                if old and old != self.file.name:
                    storage = self.file.storage
                    transaction.on_commit(lambda: storage.delete(old), using=kwargs.get('using'), robust=True)
        except Exception:
            if new_file and upload._committed:
                upload.storage.delete(upload.name)
                upload.name, upload._committed = upload_name, False
                self.file = upload
            raise


class DownloadEvent(models.Model):
    """One served download file. Snapshots keep the user and the file as served, after a rename, swap or deletion."""
    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, verbose_name='cuenta')
    username = models.CharField('usuario', max_length=150)
    download = models.ForeignKey(Download, null=True, on_delete=models.SET_NULL, verbose_name='descarga')
    title = models.CharField('título', max_length=240)
    filename = models.CharField('archivo', max_length=300)
    size = models.PositiveBigIntegerField('tamaño')
    sha256 = models.CharField('SHA-256', max_length=64)
    path = models.CharField('ruta', max_length=200)
    downloaded_at = models.DateTimeField('fecha', default=timezone.now, db_index=True)

    class Meta:
        ordering = ['-downloaded_at', '-pk']
        default_permissions = ('view',)  # A log: nobody adds, changes or deletes events.
        verbose_name = 'descarga registrada'
        verbose_name_plural = 'descargas registradas'

    def __str__(self):
        return f'{self.username} · {self.filename}'


@receiver(models.signals.post_delete, sender=Download)
def delete_download_file(sender, instance, **kwargs):
    name, storage = instance.file.name, instance.file.storage
    transaction.on_commit(lambda: storage.delete(name))


@receiver(models.signals.post_delete, sender=Article)
def update_image_usage_after_delete(sender, **kwargs):
    from .images import sync_image_usage
    sync_image_usage()
