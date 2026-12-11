import copy
import unicodedata
from datetime import datetime
from functools import partialmethod
from urllib.parse import urlencode

from django import forms
from django.conf import settings
from django.contrib import admin, messages
from django.contrib.admin.options import IS_POPUP_VAR
from django.contrib.admin.utils import unquote
from django.contrib.admin.widgets import RelatedFieldWidgetWrapper
from django.contrib.auth.admin import UserAdmin
from django.contrib.auth.forms import AdminPasswordChangeForm
from django.contrib.auth.models import Group, Permission, User
from django.core.exceptions import PermissionDenied
from django.db import models, transaction
from django.http import Http404
from django.shortcuts import redirect
from django.template.response import TemplateResponse
from django.urls import reverse
from django.template.defaultfilters import filesizeformat
from django.utils import formats, timezone, translation
from django.utils.html import format_html
from django.utils.safestring import mark_safe

from .forms import (AdminArticleForm, ApiKeyForm, DirectoryUserCreationForm, DirectoryUserForm,
                    SafeUserChangeForm, may_manage_user, permissions, tag_spellings, user_permission_names)
from .images import attached_image_ids
from .models import PLACEMENT_TAGS, ApiKey, Article, Download, DownloadEvent, readable_articles, release_key

admin.site.site_header = 'Athena · Administración'
admin.site.site_title = 'Athena'
admin.site.index_title = 'Administración'
admin.site.site_url = '/'
admin.site.unregister(Group)
admin.site.unregister(User)


class AdminLanguageMiddleware:
    """Django's built-in admin strings follow the suite language: the django_language cookie that admin-lang.js
    keeps equal to the toggle, else Accept-Language, as the toggle's default reads navigator.languages. Other paths
    keep LANGUAGE_CODE, so reader responses stay as they are (no Vary: Accept-Language on cached files)."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if not request.path.startswith('/admin/'):
            return self.get_response(request)
        translation.activate(translation.get_language_from_request(request))
        try:
            return self.get_response(request)
        finally:
            translation.deactivate()  # The thread serves reader requests next.


def since(moment, now):
    if not moment:
        return 'nunca'
    minutes = int((now - moment).total_seconds() // 60)
    if minutes < 1:
        return 'ahora'
    if minutes < 60:
        return f'hace {minutes} min'
    if minutes < 24 * 60:
        return f'hace {minutes // 60} h'
    days = minutes // (24 * 60)
    return 'ayer' if days == 1 else f'hace {days} días'


def fold(text):
    return ''.join(char for char in unicodedata.normalize('NFD', text) if not unicodedata.combining(char)).lower()


def plain_labels(form):
    """Labels without Django's trailing colon, as on the sign-in page. The admin builds its forms without a
    label_suffix argument, so it goes in through the constructor."""
    form.__init__ = partialmethod(form.__init__, label_suffix='')
    return form


def when(value):
    """A <time> that suite-i18n.js shows as one medium date (plus the time for a moment) in the interface language.

    The numeric text stays for a page without script."""
    if isinstance(value, datetime):
        value = timezone.localtime(value)
        return format_html('<time datetime="{}">{}</time>', value.isoformat(timespec='minutes'), formats.localize(value))
    return format_html('<time datetime="{}">{}</time>', value.isoformat(), formats.localize(value))


def first_steps_help():
    """Under the tags help: how many published articles carry the Primeros pasos tag, and which ones the home shows."""
    tag = PLACEMENT_TAGS[0]
    tagged = Article.objects.filter(published=True, tags__icontains=tag).values_list('tags', flat=True)
    count = sum(tag in (name.lower() for name in tags) for tags in tagged)  # icontains also matches longer tags.
    return f'Artículos publicados con primeros-pasos: {count}. El inicio muestra los 5 de fecha más antigua.'


ACCESS_LABELS = {'public': 'Público', 'account': 'Con cuenta', 'restricted': 'Restringido'}


def draft_access(access):
    """A draft is for editors only; its access level applies once it is published."""
    return format_html('<span class="pill off">Solo editores</span>'
                       '<span class="state-next"><span>al publicar:</span> <span>{}</span></span>', ACCESS_LABELS[access])


def state_chips(article):
    """Editor header and delete page; the article list's Acceso column shows the same draft_access."""
    access = article.access if article else 'account'
    if article and article.published:
        tone = 'pill warn' if access == 'restricted' else 'pill'
        return format_html('<span class="pill">Publicado</span><span class="{}">{}</span>', tone, ACCESS_LABELS[access])
    return format_html('<span class="pill warn">Borrador</span>{}', draft_access(access))


# What a deletion breaks, by what the article has: (share link, images, PDF) -> sentence.
DELETE_LOSSES = {
    (True, False, False): 'El enlace para compartir del artículo deja de funcionar.',
    (False, True, False): 'Las imágenes del artículo dejan de funcionar.',
    (False, False, True): 'El PDF del artículo deja de funcionar.',
    (True, True, False): 'El enlace para compartir y las imágenes del artículo dejan de funcionar.',
    (True, False, True): 'El enlace para compartir y el PDF del artículo dejan de funcionar.',
    (False, True, True): 'Las imágenes y el PDF del artículo dejan de funcionar.',
    (True, True, True): 'El enlace para compartir, las imágenes y el PDF del artículo dejan de funcionar.',
}


def release_line(request, article):
    """Detalles of a Versión article: the published Download the reader links for its title (views.release_rows)."""
    from . import views  # views imports this module (sidebar_markdown).
    row = views.release_rows().get(release_key(article.title))
    download = row and Download.objects.filter(slug=row.removeprefix('download-file-')).first()
    if not download:
        return 'Ningún archivo de Descargas tiene este título'
    if request.user.has_perm('athena.view_download'):
        return format_html('Archivo en Descargas: <a href="{}">{}</a>', reverse('admin:athena_download_change', args=[download.pk]),
                           download.title)
    return format_html('Archivo en Descargas: {}', download.title)


def delete_losses(article):
    """The delete page's sentence; empty when the article has no share link, images or PDF."""
    images = bool(attached_image_ids(Article.objects.filter(pk=article.pk)))  # Body images and the share image.
    return DELETE_LOSSES.get((article.published, images, bool(article.pdf_name)), '')


class AccessFilter(admin.SimpleListFilter):
    title = 'acceso'
    parameter_name = 'access'
    lookups_by_value = {'public': {'is_public': True}, 'account': {'is_public': False, 'is_restricted': False},
                        'restricted': {'is_restricted': True}}

    def lookups(self, request, model_admin):
        return list(ACCESS_LABELS.items())

    def queryset(self, request, queryset):
        lookup = self.lookups_by_value.get(self.value())
        return queryset.filter(**lookup) if lookup else queryset


class TagFilter(admin.SimpleListFilter):
    """Articles with one tag, whole and in any case (a JSON list: SQLite has no contains lookup for it)."""
    title = 'etiqueta'
    parameter_name = 'tag'

    def lookups(self, request, model_admin):
        return [(tag, tag) for tag in readable_tags(request.user)]

    def queryset(self, request, queryset):
        tag = (self.value() or '').casefold()
        if not tag:
            return queryset
        # shortcut: a scan of the readable articles; fine for this knowledge base, index the tags if it grows large.
        return queryset.filter(pk__in=[pk for pk, tags in queryset.values_list('pk', 'tags')
                                       if tag in (name.casefold() for name in tags)])


def readable_tags(user):
    """The tags of the articles this user can read, one spelling each (as the editor's tag field offers them)."""
    return sorted(tag_spellings(readable_articles(user, Article.objects.all())).values(), key=str.casefold)


def role_label(user):
    # Superusers hold every edit area; staff without it are editors, with the areas the directory grants.
    return 'Administrador' if user.is_superuser else 'Editor' if user.is_staff else 'Lector'


# Row controls: 24px line icons in the rail's stroke style (src/assets/rail.js).
ICONS = {
    'view': '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    'download': '<path d="M12 4v11m-5-4 5 5 5-5"/><path d="M4 20h16"/>',
    'edit': '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13 7 4 4"/>',
    'delete': '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
}


def row_controls(model_admin, request, obj, *extra):
    """Icon links for a changelist row: extra (label, icon, href) first, then Editar and Eliminar when the user
    holds that permission. A None href renders the control disabled. Eliminar opens Django's confirmation page."""
    base = f'admin:{obj._meta.app_label}_{obj._meta.model_name}'
    links = list(extra)
    if model_admin.has_change_permission(request, obj):
        links.append(('Editar', 'edit', reverse(base + '_change', args=[obj.pk])))
    if model_admin.has_delete_permission(request, obj):
        links.append(('Eliminar', 'delete', reverse(base + '_delete', args=[obj.pk])))
    buttons = []
    for label, icon, href in links:
        svg = mark_safe(f'<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">{ICONS[icon]}</svg>')
        if href:
            buttons.append(format_html('<a class="icon-button{}" href="{}" title="{}" aria-label="{}: {}">{}</a>',
                                       ' danger' if icon == 'delete' else '', href, label, label, obj, svg))
        else:
            buttons.append(format_html('<span class="icon-button" aria-disabled="true" title="{}">{}</span>', label, svg))
    return format_html('<div class="row-controls">{}</div>', mark_safe(''.join(buttons)))


class RowControlsAdmin(admin.ModelAdmin):
    """Binds the request to the controls column, since list_display callables receive only the row.
    add_title names the add page and the list's create button, so both say the same."""
    add_title = None

    def changelist_view(self, request, extra_context=None):
        return super().changelist_view(request, {'add_title': self.add_title, **(extra_context or {})})

    def get_form(self, request, obj=None, **kwargs):
        return plain_labels(super().get_form(request, obj, **kwargs))

    def get_list_display(self, request):
        @admin.display(description='')
        def controls(obj):
            return self.controls(request, obj)
        return [controls if name == 'controls' else name for name in super().get_list_display(request)]

    def delete_view(self, request, object_id, extra_context=None):
        obj = self.get_object(request, unquote(object_id))
        title = {'title': f'Eliminar «{obj}»'} if obj else {}
        return super().delete_view(request, object_id, {**title, **(extra_context or {})})


@admin.register(User)
class AthenaUserAdmin(UserAdmin):
    form = SafeUserChangeForm
    change_password_form = plain_labels(type('AdminPasswordChangeForm', (AdminPasswordChangeForm,), {}))

    def may_touch(self, request, obj):  # A superuser account is off limits to a partial administrator.
        return obj is None or request.user.is_superuser or not obj.is_superuser

    def has_change_permission(self, request, obj=None):
        return super().has_change_permission(request, obj) and self.may_touch(request, obj)

    def has_delete_permission(self, request, obj=None):
        return super().has_delete_permission(request, obj) and self.may_touch(request, obj) and (
            obj is None or obj.pk != request.user.pk)

    def get_actions(self, request):
        return {}  # User removal is individual so the acting admin cannot be removed in a batch.

    def get_form(self, request, obj=None, **kwargs):
        form = plain_labels(super().get_form(request, obj, **kwargs))
        form.actor = request.user
        return form

    def formfield_for_manytomany(self, db_field, request, **kwargs):
        if not request.user.is_superuser:
            allowed = permissions(user_permission_names(request.user))
            if db_field.name == 'user_permissions':
                kwargs['queryset'] = allowed
            elif db_field.name == 'groups':
                kwargs['queryset'] = Group.objects.exclude(permissions__in=Permission.objects.exclude(pk__in=allowed))
        return super().formfield_for_manytomany(db_field, request, **kwargs)

    def user_change_password(self, request, id, form_url=''):
        user = self.get_object(request, unquote(id))
        if not may_manage_user(request.user, user):
            raise PermissionDenied
        return super().user_change_password(request, id, form_url)

    # The directory replaces the change and add pages; Django's native pages remain for related-field popups.
    def is_popup(self, request):
        return IS_POPUP_VAR in request.GET or IS_POPUP_VAR in request.POST

    def change_view(self, request, object_id, form_url='', extra_context=None):
        if self.is_popup(request):
            return super().change_view(request, object_id, form_url, extra_context)
        return redirect(reverse('admin:auth_user_changelist') + f'?user={object_id}')

    def add_view(self, request, form_url='', extra_context=None):
        if self.is_popup(request):
            return super().add_view(request, form_url, extra_context)
        return redirect(reverse('admin:auth_user_changelist') + '?new=1')

    def changelist_view(self, request, extra_context=None):
        if not self.has_view_permission(request):
            raise PermissionDenied
        sort_fields = {
            'username': ('Usuario', lambda user: fold(user.username)),
            'role': ('Acceso', lambda user: (not user.is_staff, not user.is_superuser)),
            'status': ('Estado', lambda user: not user.is_active),
            'session': ('Sesión', lambda user: user.last_login),
        }
        sort = request.GET.get('sort', 'username')
        direction = request.GET.get('direction', 'asc')
        if sort not in sort_fields or direction not in {'asc', 'desc'}:
            sort, direction = 'username', 'asc'
        query = request.GET.get('q', '').strip()
        roster_params = {'q': query} if query else {}
        if (sort, direction) != ('username', 'asc'):
            roster_params.update(sort=sort, direction=direction)
        roster_query = urlencode(roster_params)
        creating = 'new' in request.GET
        selected = None if creating else self.get_object(request, request.GET.get('user', request.user.pk))
        if not creating and selected is None:
            raise Http404
        form_class = DirectoryUserCreationForm if creating else DirectoryUserForm
        if request.method == 'POST':
            if not (self.has_add_permission(request) if creating else self.has_change_permission(request, selected)):
                raise PermissionDenied
            form = form_class(request.POST, instance=selected, actor=request.user)
            with transaction.atomic():
                saved = form.save() if form.is_valid() else None
            if saved:
                message = self.construct_change_message(request, form, None, creating)
                (self.log_addition if creating else self.log_change)(request, saved, message)
                messages.success(request, 'Usuario guardado.')
                return redirect(request.path + '?' + urlencode({'user': saved.pk, **roster_params}))
        else:
            form = form_class(instance=selected, actor=request.user)
        form.fields['email'].widget.attrs['placeholder'] = 'No disponible'
        now = timezone.now()
        needle = fold(query)
        # Stable username ties keep equal roles, statuses and dates in a predictable order.
        roster = sorted(User.objects.all(), key=lambda user: (fold(user.username), user.username, user.pk))
        dated = [user for user in roster if user.last_login] if sort == 'session' else roster
        ordered = sorted(dated, key=sort_fields[sort][1], reverse=direction == 'desc')
        if sort == 'session':
            ordered.extend(user for user in roster if not user.last_login)
        # ponytail: whole user list in one page; paginate or search server-side past a few hundred accounts.
        users = [(user, since(user.last_login, now), role_label(user),
                  needle in fold(f'{user.username} {user.get_full_name()} {user.email}'))
                 for user in ordered]
        selection = {'new': 1} if creating else {'user': selected.pk}
        headers = []
        for field, (label, _) in sort_fields.items():
            next_direction = 'desc' if field == sort and direction == 'asc' else 'asc'
            headers.append({
                'label': label,
                'url': '?' + urlencode({**selection, **roster_params, 'sort': field, 'direction': next_direction}),
                'aria_sort': ('ascending' if direction == 'asc' else 'descending') if field == sort else 'none',
                'next_label': 'descendente' if next_direction == 'desc' else 'ascendente',
            })
        return TemplateResponse(request, 'admin/auth/user/directory.html', {
            **self.admin_site.each_context(request), **(extra_context or {}),
            'title': 'Usuarios', 'opts': self.opts, 'form': form, 'selected': selected, 'users': users,
            'selected_role': role_label(selected) if selected else '',
            'query': query, 'has_matches': any(row[3] for row in users),
            'headers': headers, 'sort': sort, 'direction': direction, 'roster_query': roster_query,
            'api_keys': ApiKey.objects.filter(user=selected).count() if selected else 0,
            'can_edit': self.has_add_permission(request) if creating else self.has_change_permission(request, selected),
            'can_reset_password': selected is not None and self.has_change_permission(request, selected)
                                  and may_manage_user(request.user, selected),
        })


@admin.register(Article)
class ArticleAdmin(RowControlsAdmin):
    add_title = 'Nuevo artículo'
    form = AdminArticleForm
    change_form_template = 'admin/athena/article/change_form.html'
    list_display = ['title', 'kind', 'state', 'access', 'author', 'article_date', 'last_updated', 'controls']
    list_filter = ['published', AccessFilter, 'kind', TagFilter]
    search_fields = ['title', 'summary', 'author', 'body']
    prepopulated_fields = {'slug': ('title',)}
    readonly_fields = ['last_updated', 'current_pdf']
    fieldsets = [
        ('Información', {'fields': ['title', 'format', 'body', 'summary', 'author', 'kind', 'topic', 'topic_other', 'tags', 'slug',
                                     'status', 'url', 'download_file']}),
        ('Publicación', {'fields': ['published', 'access', 'allowed_users', 'share_image', 'date', 'last_updated']}),
        ('Archivos', {'fields': ['markdown_file', 'pdf_file', 'current_pdf', 'remove_pdf', 'pdf_only']}),
    ]
    filter_horizontal = ['allowed_users']
    save_on_top = True

    class Media:
        js = ['/vendor/marked.umd.js', '/vendor/purify.min.js', 'athena/article-images.js', 'athena/article-editor.js',
              'athena/share-image.js']

    def get_form(self, request, obj=None, **kwargs):
        form = super().get_form(request, obj, **kwargs)
        form.actor = request.user
        if 'body' in form.base_fields and (self.has_change_permission(request, obj) if obj else self.has_add_permission(request)):
            field = form.base_fields['body']
            field.widget.attrs['data-image-upload-url'] = reverse('article_image_upload')
            field.widget.attrs['data-image-article-id'] = str(obj.pk) if obj else ''
            if request.user.has_perm('athena.change_article'):
                field.widget.attrs['data-html-preview-url'] = reverse('article_html_preview')
            elif 'format' in form.base_fields:  # HTML articles need the article change right (forms.ArticleForm).
                form.base_fields['format'].choices = [('markdown', 'Markdown')]
            field.widget.attrs['placeholder'] = 'Escriba el artículo aquí. Tipo, resumen y acceso están en Detalles.'
            field.help_text = 'Pegue una imagen o use Insertar imagen. PNG, JPEG, WebP o GIF, hasta 10 MiB y 20 millones de píxeles, o un video MP4 de hasta 200 MiB. Se conserva el texto seleccionado.'
        if 'tags' in form.base_fields:  # A copy: the declared field is shared by every form class.
            tags = form.base_fields['tags'] = copy.copy(form.base_fields['tags'])
            tags.help_text = format_html('{}<br>{}', tags.help_text, first_steps_help())
        if 'title' in form.base_fields:  # Wraps on a phone; save_model and the editor keep it one line.
            title = form.base_fields['title']
            title.widget = forms.Textarea(attrs={'rows': 1, 'maxlength': title.max_length, 'placeholder': 'Título del artículo'})
        return form

    def save_model(self, request, obj, form, change):
        obj.title = ' '.join(obj.title.split())
        super().save_model(request, obj, form, change)

    # The normal state is a quiet chip; the exceptions an editor looks for (Borrador, Restringido) are marked.
    @admin.display(description='Estado', ordering='published')
    def state(self, obj):
        return format_html('<span class="pill">Publicado</span>') if obj.published else format_html('<span class="pill warn">Borrador</span>')

    @admin.display(description='Acceso', ordering='is_public')
    def access(self, obj):
        if not obj.published:
            return draft_access(obj.access)
        if obj.is_restricted:
            return format_html('<span class="pill warn">Restringido ({})</span>', obj.allowed_users.count())
        return format_html('<span class="pill">{}</span>', 'Público' if obj.is_public else 'Con cuenta')

    def formfield_for_manytomany(self, db_field, request, **kwargs):
        field = super().formfield_for_manytomany(db_field, request, **kwargs)
        field.help_text = self.form.base_fields[db_field.name].help_text  # Without Django's Ctrl-click hint; the picker has buttons.
        return field

    def get_queryset(self, request):
        # List, change, history, delete and bulk delete all read through here; editors are no exception.
        return readable_articles(request.user, super().get_queryset(request))

    def log_deletions(self, request, queryset):
        from django.contrib.admin.models import LogEntry
        from django.contrib.contenttypes.models import ContentType
        entries = super().log_deletions(request, queryset)
        hidden = [str(article.pk) for article in queryset if article.is_restricted]
        # Última actividad lists every editor's deletions; a restricted title must not outlive the article there.
        LogEntry.objects.filter(content_type=ContentType.objects.get_for_model(Article),
                                object_id__in=hidden).update(object_repr='Artículo restringido')
        return entries

    def controls(self, request, obj):
        return row_controls(self, request, obj, ('Ver', 'view', obj.get_absolute_url()))

    def changelist_view(self, request, extra_context=None):
        # The list filters as native selects above the table, with list_filter's own parameters.
        filters = [{'label': label, 'name': name, 'value': request.GET.get(name, ''), 'options': options} for label, name, options in [
            ('Estado', 'published__exact', [('1', 'Publicado'), ('0', 'Borrador')]),
            ('Acceso', AccessFilter.parameter_name, list(ACCESS_LABELS.items())),
            ('Tipo', 'kind__exact', Article.KINDS),
            ('Etiqueta', TagFilter.parameter_name, [(tag, tag) for tag in readable_tags(request.user)])]]
        tag_filter = filters[-1]
        tag_filter['all'] = 'Todas'
        # The select shows the spelling in use for a tag sent in another case.
        tag_filter['value'] = next((tag for tag, _ in tag_filter['options'] if tag.casefold() == tag_filter['value'].casefold()),
                                   tag_filter['value'])
        names = [f['name'] for f in filters]
        # "Todos" sends an empty value, which Django's filters reject (?e=1): drop it from the address.
        if any(request.GET.get(name) == '' for name in names):
            query = request.GET.copy()
            for name in names:
                if query.get(name) == '':
                    del query[name]
            return redirect(f'{request.path}?{query.urlencode()}' if query else request.path)
        return super().changelist_view(request, {'title': 'Artículos', 'article_filters': filters,
                                                 'filter_names': names, **(extra_context or {})})

    def add_view(self, request, form_url='', extra_context=None):
        return super().add_view(request, form_url, {'title': self.add_title, 'state_chips': state_chips(None),
                                                    'placement_tags': PLACEMENT_TAGS, **(extra_context or {})})

    def change_view(self, request, object_id, form_url='', extra_context=None):
        article = self.get_object(request, object_id)
        title = f'Editar artículo · {article.title}' if article else 'Editar artículo'
        # Django redirects here with a success message after "Guardar y continuar editando".
        saved = article and any(message.level == messages.SUCCESS for message in messages.get_messages(request))
        return super().change_view(request, object_id, form_url, {
            'title': title, 'subtitle': None, 'state_chips': state_chips(article) if article else '',
            'saved_at': timezone.localtime(article.updated_at) if saved else None, 'placement_tags': PLACEMENT_TAGS,
            'release_line': release_line(request, article) if article else '',
            **(extra_context or {})})

    def delete_view(self, request, object_id, extra_context=None):
        article = self.get_object(request, unquote(object_id))
        return super().delete_view(request, object_id, {'state_chips': state_chips(article) if article else '',
                                                        'losses': delete_losses(article) if article else '',
                                                        **(extra_context or {})})

    def get_fieldsets(self, request, obj=None):
        if obj and not self.has_change_permission(request, obj):  # Uploads and Tema (a form-only field) mean nothing read-only.
            uploads = {'markdown_file', 'pdf_file', 'remove_pdf', 'topic', 'topic_other'}
            return [(name, {**options, 'fields': [f for f in options['fields'] if f not in uploads]})
                    for name, options in self.fieldsets]
        return self.fieldsets

    def get_list_display(self, request):
        names = super().get_list_display(request)
        return names[:-1] + ['views'] + names[-1:] if request.user.is_superuser else names  # Read counts: the owner only.

    def get_prepopulated_fields(self, request, obj=None):
        return {} if obj else self.prepopulated_fields

    def get_changeform_initial_data(self, request):
        return {'author': request.user.get_full_name() or request.user.username}

    @admin.display(description='Fecha', ordering='date')
    def article_date(self, obj):
        return when(obj.date)

    @admin.display(description='Última modificación', ordering='updated_at')
    def last_updated(self, obj):
        return when(obj.updated_at) if obj.updated_at else 'Sin guardar'

    @admin.display(description='PDF actual')
    def current_pdf(self, obj):
        if obj.pdf_name:
            return format_html('<a href="/pdf/{}.pdf" target="_blank" rel="noopener">{}</a>', obj.slug, obj.pdf_name)
        return 'Sin PDF adjunto.'


@admin.register(Download)
class DownloadAdmin(RowControlsAdmin):
    add_title = 'Nueva descarga'
    list_display = ['title', 'section_pill', 'human_size', 'created', 'controls']
    list_filter = ['section', 'published']
    search_fields = ['title', 'slug']
    fields = ['title', 'section', 'file', 'note', 'published', 'human_size', 'sha256', 'created']
    readonly_fields = ['human_size', 'sha256', 'created']

    def controls(self, request, obj):
        # The download view serves published files only.
        return row_controls(self, request, obj, (
            'Descargar' if obj.published else 'Sin publicar: no se puede descargar', 'download',
            f'/downloads/{obj.slug}' if obj.published else None))

    @admin.display(description='Sección', ordering='section')
    def section_pill(self, obj):
        return format_html('<span class="pill">{}</span>', obj.get_section_display())

    @admin.display(description='Tamaño', ordering='size')
    def human_size(self, obj):
        return filesizeformat(obj.size) if obj.pk else 'Se calcula al guardar'

    @admin.display(description='Creado', ordering='created_at')
    def created(self, obj):
        return when(obj.created_at) if obj.created_at else 'Sin guardar'

    def changelist_view(self, request, extra_context=None):
        return super().changelist_view(request, {'title': 'Archivos de descarga', 'search_placeholder': 'Buscar archivos de descarga',
                                                 **(extra_context or {})})

    def add_view(self, request, form_url='', extra_context=None):
        return super().add_view(request, form_url, {'title': self.add_title, **(extra_context or {})})

    def change_view(self, request, object_id, form_url='', extra_context=None):
        return super().change_view(request, object_id, form_url, {'title': 'Editar descarga', 'subtitle': None, **(extra_context or {})})


@admin.register(DownloadEvent)
class DownloadEventAdmin(RowControlsAdmin):
    """Descargas registradas: a read-only log for superusers and view_downloadevent holders."""
    list_display = ['time', 'username', 'title', 'filename', 'human_size', 'path']
    list_display_links = None
    list_filter = ['username', 'download', 'downloaded_at']
    search_fields = ['username', 'title', 'filename']
    ordering = ['-downloaded_at', '-pk']

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False

    @admin.display(description='Fecha', ordering='downloaded_at')
    def time(self, obj):
        return when(obj.downloaded_at)

    @admin.display(description='Tamaño', ordering='size')
    def human_size(self, obj):
        return filesizeformat(obj.size)

    def changelist_view(self, request, extra_context=None):
        return super().changelist_view(request, {'title': 'Descargas registradas', 'search_placeholder': 'Buscar en el registro',
                                                 **(extra_context or {})})


@admin.register(ApiKey)
class ApiKeyAdmin(RowControlsAdmin):
    add_title = 'Nueva clave de API'
    form = ApiKeyForm
    list_display = ['name', 'user', 'scope', 'status', 'expires', 'created', 'controls']
    fields = ['name', 'user', 'scope', 'expires_at']
    # One native date and time control. Django reads the value in the site time zone, as the split widget did.
    formfield_overrides = {models.DateTimeField: {
        'form_class': forms.DateTimeField,
        'widget': forms.DateTimeInput(attrs={'type': 'datetime-local'}, format='%Y-%m-%dT%H:%M')}}

    @admin.display(description='Estado', ordering='expires_at')
    def status(self, obj):
        left = obj.expires_at - timezone.now()
        if left.total_seconds() <= 0:
            return format_html('<span class="pill warn">Vencida</span>')
        if left.days < 14:
            return format_html('<span class="pill warn">Vence pronto</span>')
        return format_html('<span class="pill">Activa</span>')

    @admin.display(description='Vence', ordering='expires_at')
    def expires(self, obj):
        return when(obj.expires_at)

    @admin.display(description='Creada', ordering='created_at')
    def created(self, obj):
        return when(obj.created_at)

    def controls(self, request, obj):
        return row_controls(self, request, obj)

    def get_form(self, request, obj=None, **kwargs):
        form = super().get_form(request, obj, **kwargs)
        form.actor = request.user
        if 'expires_at' in form.base_fields:
            form.base_fields['expires_at'].help_text = f'Zona horaria: {settings.TIME_ZONE}.'
        if 'user' in form.base_fields:
            form.base_fields['user'].help_text = 'La clave actúa con los permisos de este usuario.'
        if 'scope' in form.base_fields:
            form.base_fields['scope'].help_text = format_html(
                '{}<br>{}<br>{}', 'Lectura: leer los artículos publicados, sus PDF y las descargas.',
                'Administrar artículos: crear y editar artículos y descargas, si el usuario tiene ese permiso.',
                'Administrar usuarios y artículos: además, administrar usuarios, si el usuario es Administrador.')
        return form

    def formfield_for_foreignkey(self, db_field, request, **kwargs):
        if db_field.name == 'user' and not request.user.is_superuser:
            disallowed = Permission.objects.exclude(pk__in=permissions(user_permission_names(request.user)))
            kwargs['queryset'] = User.objects.filter(is_superuser=False).exclude(
                user_permissions__in=disallowed).exclude(groups__permissions__in=disallowed)
        return super().formfield_for_foreignkey(db_field, request, **kwargs)

    def formfield_for_dbfield(self, db_field, request, **kwargs):
        field = super().formfield_for_dbfield(db_field, request, **kwargs)
        if isinstance(getattr(field, 'widget', None), RelatedFieldWidgetWrapper):
            field.widget = field.widget.widget  # A plain select: accounts are managed in the user directory.
        return field

    def has_change_permission(self, request, obj=None):
        return super().has_change_permission(request, obj) and (
            obj is None or may_manage_user(request.user, obj.user))

    def has_delete_permission(self, request, obj=None):
        return super().has_delete_permission(request, obj) and (
            obj is None or may_manage_user(request.user, obj.user))

    def delete_queryset(self, request, queryset):
        if any(not self.has_delete_permission(request, key) for key in queryset.select_related('user')):
            raise PermissionDenied
        super().delete_queryset(request, queryset)

    def get_readonly_fields(self, request, obj=None):
        return ['user', 'scope'] if obj else []

    def changelist_view(self, request, extra_context=None):
        subtitle = mark_safe('Documentación: <a href="/api/docs/">/api/docs/</a> · Verifique una clave con <code>GET /api/v1/me/</code>')
        return super().changelist_view(request, {'title': 'Claves de API', 'subtitle': subtitle, **(extra_context or {})})

    def add_view(self, request, form_url='', extra_context=None):
        # One Guardar: every save shows the one-time key page, so the other save buttons add nothing.
        return super().add_view(request, form_url, {'title': self.add_title,
                                                    'show_save_and_add_another': False, 'show_save_and_continue': False,
                                                    'subtitle': 'La clave se muestra una sola vez, después de guardar.',
                                                    **(extra_context or {})})

    def change_view(self, request, object_id, form_url='', extra_context=None):
        return super().change_view(request, object_id, form_url, {'title': 'Editar clave de API', **(extra_context or {})})

    def save_model(self, request, obj, form, change):
        if not may_manage_user(request.user, obj.user):
            raise PermissionDenied
        if not change:
            request._athena_raw_key = obj.issue()
        super().save_model(request, obj, form, change)

    def response_add(self, request, obj, post_url_continue=None):
        # The raw key exists only in this request: show it on its own page instead of a dismissable message.
        raw = getattr(request, '_athena_raw_key', None)
        if not raw:
            return super().response_add(request, obj, post_url_continue)
        return TemplateResponse(request, 'admin/athena/apikey/created.html', {
            **self.admin_site.each_context(request), 'title': 'Clave creada', 'opts': self.opts, 'original': obj,
            'raw': raw, 'host': request.get_host(),
        })


site_index = admin.site.index


def index_with_drafts(request, extra_context=None):
    """The dashboard counts the drafts an editor can review; the link opens the list's own Estado filter."""
    drafts = 0
    if request.user.has_perm('athena.change_article'):
        drafts = readable_articles(request.user, Article.objects.filter(published=False)).count()
    return site_index(request, {'drafts': drafts, **(extra_context or {})})


admin.site.index = index_with_drafts
