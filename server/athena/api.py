import hashlib
import hmac
import json
from functools import wraps

from django.conf import settings
from django.contrib.auth.models import User
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.forms.models import model_to_dict, modelform_factory
from django.http import Http404, HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt

from .forms import ArticleForm, protect_admin
from .models import ApiKey, Article, Download, readable_articles, visible_articles


DOCS = '/api/docs/'
ENDPOINTS = {
    '/api/v1/me/': ['GET'],
    '/api/v1/articles/': ['GET', 'POST'],
    '/api/v1/articles/{slug}/': ['GET', 'PATCH', 'DELETE'],
    '/api/v1/articles/{slug}/markdown/': ['POST'],
    '/api/v1/articles/{slug}/pdf/': ['GET', 'POST'],
    '/api/v1/article-images/': ['POST'],
    '/api/v1/article-images/{id}/': ['GET'],
    '/api/v1/downloads/': ['GET', 'POST'],
    '/api/v1/downloads/{slug}/': ['PATCH', 'DELETE'],
    '/api/v1/users/': ['GET', 'POST'],
    '/api/v1/users/{id}/': ['GET', 'PATCH', 'DELETE'],
    '/api/docs/': ['GET'],
    '/api/openapi.json': ['GET'],
}


@csrf_exempt
def index(request):
    # Public, so an agent can find the routes and the docs before it has a working key.
    return JsonResponse({'name': 'Athena API', 'version': 'v1', 'docs': DOCS, 'openapi': '/api/openapi.json',
                         'auth': 'Authorization: Bearer <key>', 'endpoints': ENDPOINTS})


@csrf_exempt
def not_found(request):
    return JsonResponse({'error': f'Not found. See {DOCS}.'}, status=404)


def unauthorized(challenge='Bearer'):
    return JsonResponse({'error': 'A valid Bearer API key is required.', 'docs': DOCS}, status=401,
                        headers={'WWW-Authenticate': challenge})


def stored_key(token):
    key = ApiKey.objects.select_related('user').filter(
        digest=hashlib.sha256(token.encode()).hexdigest(), expires_at__gt=timezone.now()
    ).first()
    if key and key.user.is_active and hmac.compare_digest(
        key.password_digest, hashlib.sha256(key.user.password.encode()).hexdigest()
    ):
        return key


def api(view):
    @csrf_exempt
    @wraps(view)
    def wrapped(request, *args, **kwargs):
        # API endpoints accept bearer keys only, never the browser's session cookie.
        scheme, _, token = request.headers.get('Authorization', '').partition(' ')
        key = None
        if scheme == 'Bearer' and token.count('.') == 2:  # A JWT (a key has no dots): never looked up as a key.
            if settings.ATHENA_KLEIS_API_TOKENS:
                from .kleis import TokenForbidden, TokenInvalid, api_token_user
                try:
                    user, claims = api_token_user(token)
                except TokenInvalid:
                    return unauthorized('Bearer error="invalid_token"')
                except TokenForbidden:
                    return denied()
                # Never saved: a read key, so every endpoint applies its read-key rules.
                key = ApiKey(user=user, scope='read', name=f"Kleis: {claims['client_id']}",
                             created_at=claims['iat'], expires_at=claims['exp'])
        elif scheme == 'Bearer' and token:
            key = stored_key(token)
        if not key:
            return unauthorized()
        request.user, request.api_key = key.user, key
        try:
            return view(request, *args, **kwargs)
        except Http404:
            return JsonResponse({'error': 'Not found.'}, status=404)
        except ValidationError as error:
            return JsonResponse({'error': error.message_dict if hasattr(error, 'message_dict') else error.messages}, status=400)
        except (ValueError, TypeError, UnicodeDecodeError):
            return JsonResponse({'error': 'Invalid request data.'}, status=400)
        except IntegrityError:
            return JsonResponse({'error': 'The username or article slug already exists.'}, status=409)
    return wrapped


def payload(request):
    if request.content_type != 'application/json':
        raise ValidationError('Use Content-Type: application/json.')
    data = json.loads(request.body)
    if not isinstance(data, dict):
        raise ValidationError('Expected a JSON object.')
    return data


def denied():
    return JsonResponse({'error': 'Permission denied.', 'docs': DOCS}, status=403)


def method_not_allowed(methods):
    return JsonResponse({'error': 'Method not allowed.'}, status=405, headers={'Allow': methods})


def can_edit(request, action, model='article'):
    return request.api_key.scope in ('articles', 'admin') and request.user.has_perm(f'athena.{action}_{model}')


@api
def me(request):
    if request.method != 'GET':
        return method_not_allowed('GET')
    user, key = request.user, request.api_key
    return JsonResponse({
        'user': {'id': user.pk, 'username': user.username, 'email': user.email,
                 'is_superuser': user.is_superuser, 'is_active': user.is_active},
        'key': {'name': key.name, 'scope': key.scope, 'expires_at': key.expires_at.isoformat(),
                'created_at': key.created_at.isoformat()},
        # The same checks the article, download, and user endpoints make.
        'can': {'read_articles': True, 'write_articles': can_edit(request, 'change'),
                'manage_downloads': can_edit(request, 'add', 'download'),
                'manage_users': key.scope == 'admin' and user.is_superuser},
    })


def article_data(request, article, detail=True, *, editor=False):
    result = {field: getattr(article, field) for field in
              ('id', 'slug', 'title', 'kind', 'format', 'summary', 'author', 'tags', 'published', 'is_public', 'access',
               'pdf_only', 'status', 'url', 'download_file')}
    if editor:  # Usernames only for keys that can change articles.
        result['allowed_users'] = sorted(user.username for user in article.allowed_users.all())
    result.update(date=article.date.isoformat(), updated_at=article.updated_at.isoformat(),
                  route=article.get_absolute_url(), pdf=f'/api/v1/articles/{article.slug}/pdf/' if article.pdf_name else None,
                  share_image=str(article.share_image_id) if article.share_image_id else None,
                  share_url=request.build_absolute_uri(reverse('article_share', args=[article.slug]))
                  if article.share_image_id else None)
    if detail:
        result['body'] = article.body
    return result


def article_form(data, instance=None, files=None, *, actor=None):
    fields = ArticleForm.Meta.fields
    unknown = set(data) - set(fields) - {'is_public'}
    if unknown:
        raise ValidationError('Unknown fields: ' + ', '.join(sorted(unknown)))
    for field in ('published', 'is_public', 'pdf_only'):
        if field in data and not isinstance(data[field], bool):
            raise ValidationError(f'{field} must be a boolean.')
    if 'tags' in data and (not isinstance(data['tags'], list) or any(not isinstance(t, str) or ',' in t for t in data['tags'])):
        raise ValidationError('tags must be a list of strings without commas.')
    if 'share_image' in data and not (data['share_image'] is None or isinstance(data['share_image'], str)):
        raise ValidationError({'share_image': ['share_image must be an article image id or null.']})
    if any(not isinstance(value, (str, list, bool)) for key, value in data.items() if key != 'share_image'):
        raise ValidationError('Invalid field value type.')
    if 'allowed_users' in data and (not isinstance(data['allowed_users'], list)
                                    or any(not isinstance(name, str) for name in data['allowed_users'])):
        raise ValidationError({'allowed_users': ['allowed_users must be a list of usernames.']})
    obj = instance or Article()
    data = dict(data)
    access = data.get('access', obj.access)
    if 'is_public' in data:  # The 1.6 field still switches between public and account.
        public = data.pop('is_public')
        if public and access == 'restricted' or 'access' in data and public != (access == 'public'):
            raise ValidationError({'is_public': ['A restricted article cannot be public; is_public must match access.']})
        access = 'public' if public else 'account' if access == 'public' else access
    data['access'] = access
    values = model_to_dict(obj, fields=fields)
    values['allowed_users'] = [user.pk for user in values.get('allowed_users', [])]
    if 'allowed_users' in data:
        names = set(data.pop('allowed_users'))
        if names and access != 'restricted':
            raise ValidationError({'allowed_users': ['allowed_users needs access "restricted".']})
        users = dict(User.objects.filter(username__in=names).values_list('username', 'pk'))
        if names - users.keys():
            raise ValidationError({'allowed_users': ['Unknown usernames: ' + ', '.join(sorted(names - users.keys()))]})
        values['allowed_users'] = list(users.values())
    values.update(data)
    values['tags'] = ', '.join(values.get('tags') or [])
    form = ArticleForm(values, files=files, instance=obj, actor=actor)
    if not form.is_valid():
        raise ValidationError({field: list(errors) for field, errors in form.errors.items()})
    return form


@api
def articles(request, slug=None):
    if request.method not in ('GET', 'POST', 'PATCH', 'DELETE'):
        return method_not_allowed('GET, POST, PATCH, DELETE')
    if request.method == 'GET':
        editor = can_edit(request, 'change')
        query = visible_articles(request.user, include_drafts=editor).defer('pdf').prefetch_related('allowed_users')
        if slug:
            article = get_object_or_404(query, slug=slug)
            return JsonResponse(article_data(request, article, editor=editor), headers={'ETag': f'"{article.updated_at.isoformat()}"'})
        if request.GET.get('q'):
            from django.db.models import Q
            q = request.GET['q']
            query = query.filter(Q(title__icontains=q) | Q(summary__icontains=q) | Q(body__icontains=q))
        if request.GET.get('kind'):
            query = query.filter(kind=request.GET['kind'])
        offset = max(0, int(request.GET.get('offset', 0)))
        limit = max(1, min(100, int(request.GET.get('limit', 50))))
        return JsonResponse({'count': query.count(), 'offset': offset, 'limit': limit,
                             'results': [article_data(request, a, False, editor=editor) for a in query[offset:offset + limit]]})
    action = {'POST': 'add', 'PATCH': 'change', 'DELETE': 'delete'}[request.method]
    if not can_edit(request, action):
        return denied()
    if request.method == 'POST' and slug or request.method != 'POST' and not slug:
        return method_not_allowed('GET, PATCH, DELETE' if slug else 'GET, POST')
    with transaction.atomic():
        # A restricted article the key owner may not read does not exist for this key.
        article = get_object_or_404(readable_articles(request.user), slug=slug) if slug else None
        if article and request.headers.get('If-Match') != f'"{article.updated_at.isoformat()}"':
            return JsonResponse({'error': 'Read the article and send its ETag in If-Match before changing it.'}, status=412)
        if request.method == 'DELETE':
            article.delete()
            return HttpResponse(status=204)
        data = payload(request)
        if article and 'slug' in data and data['slug'] != article.slug:
            raise ValidationError('Article slugs cannot be changed.')
        article = article_form(data, article, actor=request.user).save()
        return JsonResponse(article_data(request, article, editor=True), status=201 if request.method == 'POST' else 200,
                            headers={'ETag': f'"{article.updated_at.isoformat()}"'})


@api
def article_upload(request, slug, kind):
    article = get_object_or_404(readable_articles(request.user), slug=slug)
    if request.method == 'GET' and kind == 'pdf':
        if not visible_articles(request.user, include_drafts=can_edit(request, 'change')).filter(pk=article.pk).exists():
            return denied()
        if not article.pdf:
            raise Http404
        return HttpResponse(bytes(article.pdf), content_type='application/pdf',
                            headers={'Content-Disposition': f'attachment; filename="{article.slug}.pdf"'})
    if request.method != 'POST':
        return method_not_allowed('GET, POST' if kind == 'pdf' else 'POST')
    if not can_edit(request, 'change'):
        return denied()
    if 'file' not in request.FILES:
        raise ValidationError('Send a multipart/form-data file field.')
    with transaction.atomic():
        article.refresh_from_db()
        if request.headers.get('If-Match') != f'"{article.updated_at.isoformat()}"':
            return JsonResponse({'error': 'Send the current article ETag in If-Match.'}, status=412)
        article = article_form({}, article, {f'{kind}_file': request.FILES['file']}, actor=request.user).save()
        return JsonResponse(article_data(request, article, editor=True), headers={'ETag': f'"{article.updated_at.isoformat()}"'})


@api
def article_images(request, image_id=None):
    from .images import ImageUploadBusy, create_image, image_data
    from .views import send_article_image
    if image_id:
        if request.method != 'GET':
            return method_not_allowed('GET')
        return send_article_image(request, image_id, include_drafts=can_edit(request, 'change'),
                                  allow_preview=can_edit(request, 'add') or can_edit(request, 'change'))
    if request.method != 'POST':
        return method_not_allowed('POST')
    if not (can_edit(request, 'add') or can_edit(request, 'change')):
        return denied()
    if set(request.POST) or set(request.FILES) != {'file'}:
        raise ValidationError('Send one multipart/form-data file field, with no other fields.')
    try:
        return JsonResponse(image_data(create_image(request.FILES['file'], request.user)), status=201)
    except ImageUploadBusy as error:
        return JsonResponse({'error': ' '.join(error.messages)}, status=503, headers={'Retry-After': '2'})


def download_data(item):
    return {'slug': item.slug, 'title': item.title, 'section': item.section, 'filename': item.filename,
            'size': item.size, 'sha256': item.sha256, 'note': item.note, 'published': item.published,
            'created_at': item.created_at.isoformat(), 'url': '/downloads/' + item.slug}


DownloadForm = modelform_factory(Download, fields=['title', 'section', 'file', 'note'])
DownloadChangeForm = modelform_factory(Download, fields=['title', 'section', 'note'])


@api
def downloads(request, slug=None):
    if request.method == 'GET' and not slug:
        query = Download.objects.all() if can_edit(request, 'change', 'download') else Download.objects.filter(published=True)
        return JsonResponse({'results': [download_data(item) for item in query]})
    if request.method == 'POST' and not slug:
        if not can_edit(request, 'add', 'download'):
            return denied()
        if set(request.POST) - {'title', 'section', 'note'}:
            raise ValidationError('Unknown fields. Send title, section, optional note, and file.')
        form = DownloadForm(request.POST, request.FILES)
        if not form.is_valid():
            raise ValidationError({field: list(errors) for field, errors in form.errors.items()})
        return JsonResponse(download_data(form.save()), status=201)
    if request.method == 'PATCH' and slug:
        if not can_edit(request, 'change', 'download'):
            return denied()
        item = get_object_or_404(Download, slug=slug)
        data = payload(request)
        if not data or set(data) - {'title', 'section', 'note'}:
            raise ValidationError('Send one or more of title, section, note. To change the file, upload a new download.')
        if any(not isinstance(value, str) for value in data.values()):
            raise ValidationError('title, section, and note must be strings.')
        form = DownloadChangeForm({**model_to_dict(item, fields=['title', 'section', 'note']), **data}, instance=item)
        if not form.is_valid():
            raise ValidationError({field: list(errors) for field, errors in form.errors.items()})
        return JsonResponse(download_data(form.save()))
    if request.method == 'DELETE' and slug:
        if not can_edit(request, 'delete', 'download'):
            return denied()
        get_object_or_404(Download, slug=slug).delete()
        return HttpResponse(status=204)
    return method_not_allowed('PATCH, DELETE' if slug else 'GET, POST')


def user_data(user):
    return {'id': user.pk, 'username': user.username, 'email': user.email, 'active': user.is_active,
            'admin': user.is_superuser, 'first_name': user.first_name, 'last_name': user.last_name}


@api
def users(request, user_id=None):
    if request.api_key.scope != 'admin' or not request.user.is_superuser:
        return denied()
    if request.method == 'GET':
        if user_id:
            return JsonResponse(user_data(get_object_or_404(User, pk=user_id)))
        return JsonResponse({'results': [user_data(u) for u in User.objects.order_by('username')]})
    if request.method not in ('POST', 'PATCH', 'DELETE'):
        return method_not_allowed('GET, POST, PATCH, DELETE')
    if request.method == 'POST' and user_id or request.method != 'POST' and not user_id:
        return method_not_allowed('GET, PATCH, DELETE' if user_id else 'GET, POST')
    with transaction.atomic():
        user = get_object_or_404(User, pk=user_id) if user_id else User()
        if request.method == 'DELETE':
            protect_admin(user, actor=request.user, deleting=True)
            user.delete()
            return HttpResponse(status=204)
        data = payload(request)
        if set(data) - {'username', 'email', 'password', 'active', 'admin', 'first_name', 'last_name'}:
            raise ValidationError('Unknown user fields.')
        if any(not isinstance(v, bool) if k in ('active', 'admin') else not isinstance(v, str) for k, v in data.items()):
            raise ValidationError('User fields must be strings; active and admin must be booleans.')
        if 'email' in data and data['email'] != user.email:
            raise ValidationError('Email entry and changes are temporarily unavailable because Athena email is not configured. Omit email; new accounts use a blank value.')
        active, admin = data.get('active', user.is_active), data.get('admin', user.is_superuser)
        # admin means a full superuser; an unchanged value keeps an administrator's granular edit areas.
        changed = admin != user.is_superuser
        if user.pk:
            protect_admin(user, actor=request.user, active=active, admin=admin or not changed)
        for field in ('username', 'email', 'first_name', 'last_name'):
            if field in data:
                setattr(user, field, data[field])
        user.is_active = active
        if changed:
            user.is_superuser = user.is_staff = admin
        if not user_id and 'password' not in data:
            raise ValidationError('A password is required.')
        if 'password' in data:
            validate_password(data['password'], user)
            user.set_password(data['password'])
        user.full_clean()
        user.save()
        if changed:
            user.user_permissions.clear()  # A superuser holds every permission; a demoted one keeps none.
            if not admin:
                user.groups.clear()
        return JsonResponse(user_data(user), status=201 if request.method == 'POST' else 200)
