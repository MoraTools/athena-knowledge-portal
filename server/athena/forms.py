import re
from collections import Counter

from django import forms
from django.conf import settings
from django.contrib.auth.forms import AuthenticationForm, PasswordChangeForm, UserChangeForm, UserCreationForm, UsernameField
from django.contrib.auth.models import Group, Permission, User
from django.core.exceptions import ValidationError
from django.db.models import Q

from .models import PLACEMENT_TAGS, ApiKey, Article, readable_articles, topic_id


EMAIL_UNAVAILABLE = ('El servicio de correo de Athena aún no está configurado. Por ahora no se pueden ingresar ni guardar correos. '
                     'Para recuperar su contraseña, contacte al administrador.')


class SignInForm(AuthenticationForm):
    def add_error(self, field, error):
        super().add_error(field, error)
        if field is None:
            # The sign-in error names no field, so both fields point to it (#login-error in registration/login.html).
            for name in ('username', 'password'):
                self.fields[name].widget.attrs.update({'aria-invalid': 'true', 'aria-describedby': 'login-error'})


class AccountPasswordForm(PasswordChangeForm):
    """Cambiar contraseña with the sign-in form's plain labels (no colon)."""
    def __init__(self, *args, **kwargs):
        super().__init__(*args, label_suffix='', **kwargs)
        self.fields['old_password'].label = 'Contraseña actual'
        self.fields['new_password1'].label = 'Contraseña nueva'
        self.fields['new_password2'].label = 'Repita la contraseña nueva'
        self.fields['new_password2'].help_text = 'Escriba otra vez la contraseña nueva.'


def disable_email_field(field):
    field.disabled = True
    field.help_text = EMAIL_UNAVAILABLE
    field.widget.attrs.update({'title': EMAIL_UNAVAILABLE, 'class': 'input'})
    field.widget.template_name = 'admin/auth/user/disabled_email.html'


def read_upload(upload, extension, limit):
    if not upload.name.lower().endswith(extension) or upload.size > limit:
        raise ValidationError(f'Use un archivo {extension} de hasta {limit // 1024 // 1024} MiB.')
    data = upload.read(limit + 1)
    if len(data) > limit:
        raise ValidationError('El archivo supera el tamaño permitido.')
    return data


SHARE_IMAGE_MAX_BYTES = 5 * 1000 * 1000
SHARE_IMAGE_MIN = (600, 315)


class ShareImageWidget(forms.HiddenInput):
    """The image id; static/athena/share-image.js adds upload and remove buttons around the preview."""
    template_name = 'admin/athena/article/share_image.html'
    is_hidden = False  # Keep the label and help text in the admin form.


class TagsInput(forms.TextInput):
    """The text field with a native list of the tags in use (admin/athena/article/field.html shows the help)."""
    template_name = 'admin/athena/article/tags_input.html'
    tags = ()

    def get_context(self, name, value, attrs):
        context = super().get_context(name, value, attrs)
        if context['widget']['attrs'].get('id'):
            context['widget']['attrs']['list'] = context['widget']['attrs']['id'] + '-options'
        context['widget']['tags'] = self.tags
        return context


def tag_spellings(articles):
    """Each tag in use by its case-folded form; the most used spelling wins, then the first in order."""
    counts = Counter(tag for tags in articles.values_list('tags', flat=True) for tag in tags)
    spellings = {}
    for tag, _ in sorted(counts.items(), key=lambda item: (-item[1], item[0])):
        spellings.setdefault(tag.casefold(), tag)
    return spellings


ACCESS_CHOICES = [('public', 'Público'), ('account', 'Con cuenta'), ('restricted', 'Usuarios seleccionados')]


class ArticleForm(forms.ModelForm):
    markdown_file = forms.FileField(label='Subir Markdown', required=False,
                                    help_text='Opcional. Reemplaza el contenido. Máximo 1 MiB.')
    pdf_file = forms.FileField(label='Adjuntar PDF', required=False, help_text='Opcional. Máximo 25 MiB.')
    remove_pdf = forms.BooleanField(label='Quitar PDF actual', required=False)
    tags = forms.CharField(label='Etiquetas', required=False, widget=TagsInput, help_text='Separe las etiquetas con comas. Con la etiqueta primeros-pasos, el artículo aparece en Primeros pasos en el inicio.')
    access = forms.ChoiceField(label='Acceso', required=False, choices=ACCESS_CHOICES, help_text=(
        'Público: si está publicado, cualquier persona lo lee sin una cuenta. Con cuenta: cualquier usuario que ingresa. '
        'Usuarios seleccionados: solo los usuarios de la lista y los superusuarios. Las imágenes y los PDF siguen este acceso.'))
    # Declared, so the admin does not wrap it in a related-object widget with add and change links.
    share_image = Article._meta.get_field('share_image').formfield(widget=ShareImageWidget)

    class Meta:
        model = Article
        fields = ['title', 'slug', 'kind', 'summary', 'author', 'date', 'tags', 'format', 'body',
                  'status', 'url', 'download_file', 'published', 'access', 'allowed_users', 'pdf_only', 'share_image']
        widgets = {'body': forms.Textarea(attrs={'rows': 24, 'cols': 90}),
                   'summary': forms.Textarea(attrs={'rows': 3, 'cols': 80}),
                   'date': forms.DateInput(format='%Y-%m-%d', attrs={'type': 'date'}),
                   'format': forms.RadioSelect}
        labels = {'allowed_users': 'Usuarios con acceso'}
        help_texts = {'allowed_users': 'Solo se usa con «Usuarios seleccionados».'}

    def __init__(self, *args, actor=None, **kwargs):
        super().__init__(*args, **kwargs)
        self.actor = actor or getattr(type(self), 'actor', None)
        self.instance._image_actor = self.actor
        if 'format' in self.fields:  # Older clients that omit the format keep the article's current one.
            self.fields['format'].required = False
        if 'access' in self.fields:
            self.initial.setdefault('access', self.instance.access)
        if 'tags' in self.fields:
            # Only tags of articles the editor can read: a restricted article's tags stay private.
            others = readable_articles(self.actor, Article.objects.exclude(pk=self.instance.pk)) if self.actor else Article.objects.none()
            self.tag_spellings = tag_spellings(others)
            self.fields['tags'].widget.tags = sorted(self.tag_spellings.values(), key=str.casefold)
        if self.instance.pk and 'slug' in self.fields:  # A view-only change form has no fields.
            self.fields['slug'].disabled = True
            self.initial['tags'] = ', '.join(self.instance.tags)

    def clean_format(self):
        return self.cleaned_data.get('format') or self.instance.format or 'markdown'

    def clean_share_image(self):
        image = self.cleaned_data.get('share_image')
        if image:
            from .images import image_path, usable_image_ids
            if (image.format not in ('png', 'jpg') or image.size > SHARE_IMAGE_MAX_BYTES
                    or image.width < SHARE_IMAGE_MIN[0] or image.height < SHARE_IMAGE_MIN[1]):
                raise ValidationError('Use una imagen PNG o JPEG de al menos 600 × 315 píxeles y hasta 5 MB.')
            if not image_path(image).is_file():
                raise ValidationError('La imagen para compartir ya no está disponible. Súbala de nuevo.')
            # The rule of body images: own uploads or images of articles the editor can read.
            if self.actor and image.pk != self.instance.share_image_id and usable_image_ids({image.pk}, self.actor) != {image.pk}:
                raise ValidationError('Solo puede usar sus imágenes sin guardar. Vuelva a subir la imagen con su cuenta.')
        return image

    def clean_tags(self):
        # Trimmed, inner spaces collapsed, and a tag already in use keeps its spelling ("excel" saves as "Excel");
        # a repeat in another case is dropped. Another article's tags exclude this one, so its own spelling can change.
        tags = {}
        for raw in self.cleaned_data['tags'].split(','):
            tag = ' '.join(raw.split())
            if tag:
                tags.setdefault(tag.casefold(), self.tag_spellings.get(tag.casefold(), tag))
        return list(tags.values())

    def clean(self):
        data = super().clean()
        markdown = data.get('markdown_file')
        if markdown:
            try:
                body = read_upload(markdown, '.md', 1024 * 1024).decode('utf-8-sig')
                body = re.sub(r'\A<!--\s*athena:.*?-->\s*', '', body, count=1, flags=re.S)
                data['body'] = body
            except (ValidationError, UnicodeDecodeError) as error:
                self.add_error('markdown_file', str(error))
        if data.get('remove_pdf'):
            self.instance.pdf, self.instance.pdf_name = b'', ''
        pdf = data.get('pdf_file')
        if pdf:
            try:
                content = read_upload(pdf, '.pdf', 25 * 1024 * 1024)
                if not content.startswith(b'%PDF-'):
                    raise ValidationError('El archivo no contiene un PDF válido.')
                self.instance.pdf, self.instance.pdf_name = content, pdf.name
            except ValidationError as error:
                self.add_error('pdf_file', error)
        # is_public and is_restricted follow the one access choice, so an article is never public and restricted.
        access = data.get('access') or self.instance.access
        self.instance.is_public, self.instance.is_restricted = access == 'public', access == 'restricted'
        if access != 'restricted' and 'allowed_users' in self.fields:
            data['allowed_users'] = User.objects.none()
        html = (data.get('format') or self.instance.format) == 'html'
        # An HTML article runs its own scripts in the reader's sandbox, so it needs the full article editor right.
        if html and self.actor and not self.actor.has_perm('athena.change_article'):
            self.add_error('format', 'Solo quien puede modificar artículos puede crear o editar artículos HTML.')
        if 'body' in data:
            from .images import check_references
            try:
                check_references(data['body'], actor=self.actor, html=html)
            except ValidationError as error:
                self.add_error('body', error.message_dict['body'] if hasattr(error, 'message_dict') else error.messages)
        return data


OTHER_TOPIC = '__other__'


def first_topic(tags):
    """Index of the first topic tag (the Guías section of a guide), or None."""
    return next((index for index, tag in enumerate(tags) if tag.lower() not in PLACEMENT_TAGS), None)


class AdminArticleForm(ArticleForm):
    loaded_revision = forms.CharField(required=False, max_length=50, widget=forms.HiddenInput)
    # Tema is the first topic tag of a guide, shown apart from the other tags; the stored list keeps its one shape.
    topic = forms.ChoiceField(label='Tema (sección en Guías)', required=False,
                              help_text='La sección de la guía en Guías. Otro tema… crea una sección nueva.')
    topic_other = forms.CharField(label='Tema nuevo', required=False, max_length=100)

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        if self.instance.pk:
            self.initial['loaded_revision'] = self.instance.updated_at.isoformat()
        if settings.ATHENA_KLEIS_GRANT_SYNC and 'allowed_users' in self.fields:
            self.fields['allowed_users'].help_text += (' Kleis sincroniza esta lista cada 5 minutos; '
                                                       'los cambios hechos aquí se reemplazan.')
        if 'body' not in self.fields:
            self.fields.pop('loaded_revision', None)
        if 'tags' not in self.fields:  # A view-only page shows the stored tags as they are.
            self.fields.pop('topic', None)
            self.fields.pop('topic_other', None)
            return
        # The existing topics: the section of each guide the editor can read (a restricted article's tags stay private).
        guides = readable_articles(self.actor, Article.objects.filter(kind='guide').exclude(pk=self.instance.pk)) if self.actor else Article.objects.none()
        topics = {}
        for tags in [*guides.values_list('tags', flat=True), self.instance.tags if self.instance.kind == 'guide' else []]:
            index = first_topic(tags)
            if index is not None:
                topics.setdefault(topic_id(tags[index]), self.tag_spellings.get(tags[index].casefold(), tags[index]))
        self.fields['topic'].choices = [('', 'Sin tema'), *[(tag, tag) for tag in sorted(topics.values(), key=str.casefold)],
                                        (OTHER_TOPIC, 'Otro tema…')]
        index = first_topic(self.instance.tags)
        if self.instance.pk and self.instance.kind == 'guide' and index is not None:
            tags = self.instance.tags
            self.initial['topic'] = topics[topic_id(tags[index])]
            self.initial['tags'] = ', '.join(tags[:index] + tags[index + 1:])

    def clean(self):
        data = super().clean()
        topic = data.get('topic_other') if data.get('topic') == OTHER_TOPIC else data.get('topic')
        topic = ' '.join((topic or '').split())
        if data.get('topic') == OTHER_TOPIC:  # Etiquetas no longer holds the old section, so an empty name would drop it.
            if not topic:
                self.add_error('topic_other', 'Escriba el tema nuevo')
            elif ',' in topic:  # The tag field splits at commas: a later save would make two tags of it.
                self.add_error('topic_other', 'El tema no puede tener comas')
        if topic and 'tags' in data and 'topic_other' not in self.errors:
            # Tema replaces the old first topic tag at its place (after the placement tags that stood before it);
            # a tag equal to Tema by topic key is dropped from the others, so it is never stored twice.
            topic = self.tag_spellings.get(topic.casefold(), topic)
            others = [tag for tag in data['tags'] if topic_id(tag) != topic_id(topic)]
            before, at = first_topic(self.instance.tags) or 0, 0
            while at < min(before, len(others)) and others[at].lower() in PLACEMENT_TAGS:
                at += 1
            data['tags'] = others[:at] + [topic] + others[at:]
        if self.instance.pk and 'loaded_revision' in self.fields:
            # Django's native change POST holds this lock until the article and its related rows are saved.
            current = Article.objects.select_for_update().only('updated_at').get(pk=self.instance.pk)
            if data.get('loaded_revision') != current.updated_at.isoformat():
                raise ValidationError('El artículo cambió desde que abrió esta página. Su texto no se guardó. '
                                      'Copie sus cambios y vuelva a abrir el artículo.')
        return data


def user_managers():
    """Active accounts that can manage users: superusers and staff with auth.change_user."""
    return User.objects.filter(Q(is_superuser=True) | Q(is_staff=True) & (
        Q(user_permissions__codename='change_user', user_permissions__content_type__app_label='auth') |
        Q(groups__permissions__codename='change_user', groups__permissions__content_type__app_label='auth')
    ), is_active=True).distinct()


def protect_admin(user, *, actor, active=True, admin=True, deleting=False):
    """admin: whether the account keeps the right to manage users after the change."""
    if user.pk == actor.pk and (deleting or not active or not admin):
        raise ValidationError('No puede quitar su propio acceso de administrador.')
    if (deleting or not active or not admin) and user_managers().filter(pk=user.pk).exists():
        if not user_managers().exclude(pk=user.pk).exists():
            raise ValidationError('Debe conservar al menos un administrador activo.')


class SafeUserChangeForm(UserChangeForm):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        if 'email' in self.fields:
            disable_email_field(self.fields['email'])

    def save(self, commit=True):
        if 'email' in self.fields:
            self.instance.email = self.initial.get('email', '') if self.instance.pk else ''
        return super().save(commit)

    def clean(self):
        data = super().clean()
        granted = permission_names(data.get('user_permissions', Permission.objects.none()))
        granted |= permission_names(Permission.objects.filter(group__in=data.get('groups', Group.objects.none())))
        validate_user_grants(self.actor, superuser=data.get('is_superuser', False), granted=granted)
        if self.instance.pk:
            original = User.objects.get(pk=self.instance.pk)
            manages = data.get('is_superuser', False) or 'auth.change_user' in granted
            protect_admin(original, actor=self.actor, active=data.get('is_active', False),
                          admin=data.get('is_staff', False) and manages)
        return data


# Edit areas an administrator can hold; the first permission of each decides whether the area shows as checked.
EDIT_AREAS = {
    'articles': ['athena.change_article', 'athena.add_article', 'athena.delete_article'],
    'downloads': ['athena.change_download', 'athena.add_download', 'athena.delete_download'],
    'users': ['auth.change_user', 'auth.add_user', 'auth.delete_user', 'auth.view_user',
              'athena.add_apikey', 'athena.change_apikey', 'athena.delete_apikey', 'athena.view_apikey'],
}
ADMIN_VIEW = ['athena.view_article', 'athena.view_download']


def held_areas(user):
    """Edit areas held directly or through groups (a superuser holds every area)."""
    if user.is_superuser:
        return set(EDIT_AREAS)
    held = user_permission_names(user)
    return {area for area, names in EDIT_AREAS.items() if names[0] in held}


def permissions(names):
    query = Q(pk__in=[])
    for name in names:
        app_label, codename = name.split('.')
        query |= Q(content_type__app_label=app_label, codename=codename)
    return Permission.objects.filter(query)


def permission_names(query):
    return {f'{app}.{codename}' for app, codename in query.values_list('content_type__app_label', 'codename')}


def user_permission_names(user):
    # Include inactive accounts' stored grants so reactivation and password resets cannot bypass the ceiling.
    return permission_names(Permission.objects.filter(Q(user=user) | Q(group__user=user)))


def may_manage_user(actor, user):
    return user is None or actor.is_superuser or (
        not user.is_superuser and user_permission_names(user) <= user_permission_names(actor))


def validate_user_grants(actor, *, superuser=False, granted=()):
    if not actor.is_superuser and (superuser or set(granted) - user_permission_names(actor)):
        raise ValidationError('Solo puede otorgar los permisos de edición que usted tiene.')


class ApiKeyForm(forms.ModelForm):
    class Meta:
        model = ApiKey
        fields = ['name', 'user', 'scope', 'expires_at']

    def clean(self):
        data = super().clean()
        owner = data.get('user', self.instance.user if self.instance.pk else None)
        if owner and not may_manage_user(self.actor, owner):
            raise ValidationError('Solo puede administrar claves de usuarios con permisos que usted tiene.')
        return data


class DirectoryUserForm(forms.ModelForm):
    role = forms.ChoiceField(label='Acceso', choices=[('admin', 'Editor'), ('reader', 'Lector')],
                             widget=forms.RadioSelect)
    edits = forms.MultipleChoiceField(label='Permisos de edición', required=False, widget=forms.CheckboxSelectMultiple,
                                      choices=[('articles', 'Artículos'), ('downloads', 'Descargas'),
                                               ('users', 'Usuarios y claves de API')])

    class Meta:
        model = User
        fields = ['username', 'first_name', 'last_name', 'email', 'is_active']
        field_classes = {'username': UsernameField}

    def __init__(self, *args, actor, **kwargs):
        super().__init__(*args, **kwargs)
        self.actor = actor
        user = self.instance
        self.initial.setdefault('role', 'admin' if user.is_staff else 'reader')
        if user.is_superuser:
            self.initial.setdefault('edits', list(EDIT_AREAS))
        elif user.pk:
            self.initial.setdefault('edits', sorted(held_areas(user)))
        for name in ['first_name', 'last_name', 'email']:
            self.fields[name].widget.attrs['placeholder'] = 'Opcional'
        disable_email_field(self.fields['email'])
        self.fields['username'].help_text = self.fields['is_active'].help_text = ''

    def clean(self):
        data = super().clean()
        if data.get('role') == 'reader':
            data['edits'] = []
        if self.instance.pk:
            protect_admin(User.objects.get(pk=self.instance.pk), actor=self.actor, active=data.get('is_active', False),
                          admin=data.get('role') == 'admin' and 'users' in data.get('edits', []))
        if not self.actor.is_superuser and set(data.get('edits', [])) - held_areas(self.actor):
            raise ValidationError('Solo puede otorgar los permisos de edición que usted tiene.')
        edits = data.get('edits', []) if data.get('role') == 'admin' else []
        validate_user_grants(self.actor, superuser=data.get('role') == 'admin' and set(edits) == set(EDIT_AREAS),
                             granted=ADMIN_VIEW + [name for area in edits for name in EDIT_AREAS[area]]
                             if data.get('role') == 'admin' else [])
        return data

    def save(self, commit=True):
        self.instance.email = self.initial.get('email', '') if self.instance.pk else ''
        admin = self.cleaned_data['role'] == 'admin'
        self.instance.is_staff = admin
        self.instance.is_superuser = admin and set(self.cleaned_data['edits']) == set(EDIT_AREAS)
        return super().save(commit)

    def _save_m2m(self):
        # Runs for commit=True and for a later save_m2m(), so the permissions follow the user row.
        super()._save_m2m()
        user = self.instance
        names = [] if user.is_superuser or not user.is_staff else ADMIN_VIEW + [
            name for area in self.cleaned_data['edits'] for name in EDIT_AREAS[area]]
        allowed = permissions(names)
        user.user_permissions.set(allowed)
        if not user.is_superuser:
            # The directory choices also limit permissions inherited from groups.
            disallowed = Permission.objects.exclude(pk__in=allowed)
            user.groups.remove(*user.groups.filter(permissions__in=disallowed).values_list('pk', flat=True).distinct())


class DirectoryUserCreationForm(DirectoryUserForm, UserCreationForm):
    pass
