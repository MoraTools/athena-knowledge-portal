from django.conf import settings
from django.contrib import admin
from django.contrib.auth import views as auth
from django.urls import include, path, re_path
from django.views.generic import RedirectView

from . import api, forms, ui_files, views

if settings.ATHENA_KLEIS_URL:  # Sign-in with Kleis (athena/kleis.py); the password form stays for the break-glass user.
    from mozilla_django_oidc.views import OIDCLogoutView

    from .kleis import no_access
    sign_in = [
        path('admin/login/', views.kleis_admin_login),
        path('admin/logout/', OIDCLogoutView.as_view()),
        path('accounts/login/', views.kleis_sign_in),
        path('accounts/local-login/', views.SignInView.as_view()),
        path('accounts/logout/', OIDCLogoutView.as_view()),
        path('accounts/no-access/', no_access),
        path('oidc/', include('mozilla_django_oidc.urls')),
    ]
else:
    sign_in = [
        path('accounts/login/', views.SignInView.as_view()),
        path('accounts/logout/', auth.LogoutView.as_view()),
    ]

urlpatterns = [
    *sign_in,
    path('healthz', views.health),
    path('ui/<slug:digest>/<path:path>', ui_files.serve),
    path('robots.txt', views.robots),
    path('admin/r/<int:content_type_id>/<path:object_id>/', views.admin_view_on_site),
    path('admin/', admin.site.urls),
    # Mi cuenta is a reader page; PasswordChangeView keeps this session valid (update_session_auth_hash).
    path('accounts/profile/', RedirectView.as_view(url='/#/account')),
    path('accounts/password_change/', auth.PasswordChangeView.as_view(form_class=forms.AccountPasswordForm, success_url='/#/account')),
    path('request-access', RedirectView.as_view(url='/accounts/login/')),
    path('request-access.html', RedirectView.as_view(url='/accounts/login/')),
    path('api/', api.index),
    path('api/v1/', api.index),
    path('api/v1/me/', api.me),
    path('api/v1/articles/', api.articles),
    path('api/v1/articles/<slug:slug>/', api.articles),
    re_path(r'^api/v1/articles/(?P<slug>[a-z0-9-]+)/(?P<kind>pdf|markdown)/$', api.article_upload),
    path('api/v1/article-images/', api.article_images),
    path('api/v1/article-images/<uuid:image_id>/', api.article_images),
    path('api/v1/downloads/', api.downloads),
    path('api/v1/downloads/<slug:slug>/', api.downloads),
    path('api/v1/users/', api.users),
    path('api/v1/users/<int:user_id>/', api.users),
    path('api/openapi.json', views.api_schema),
    path('api/docs/', views.api_docs),
    # Any other API path answers in JSON instead of redirecting an agent to the browser login.
    re_path(r'^api(?:/.*)?$', api.not_found),
    path('search-index.json', views.search_index),
    # Link previews for chat apps, which never see the reader's #/content/ fragment.
    re_path(r'^s/(?P<slug>[a-z0-9-]+)/?$', views.share_page, name='article_share'),
    re_path(r'^s/(?P<slug>[a-z0-9-]+)/image$', views.share_image, name='article_share_image'),
    path('article-images/upload/', views.article_image_upload, name='article_image_upload'),
    path('article-images/<uuid:image_id>/', views.article_image),
    path('article-html/<slug:slug>/', views.article_html_document),
    path('article-html/<slug:slug>/source', views.article_html_source),
    path('article-status/<slug:slug>/', views.article_status),
    path('article-html-preview/', views.article_html_preview, name='article_html_preview'),
    re_path(r'^content/(?P<slug>[a-z0-9-]+)(?:\.md)?$', views.article_markdown),
    re_path(r'^content/(?P<slug>[a-z0-9-]+)\.pdf$', views.article_export),
    path('pdf/<slug:slug>.pdf', views.pdf),
    path('downloads/framework/latest', views.latest_framework),
    path('downloads/<slug:slug>', views.download),
    path('downloads.md', views.downloads_page),
    path('account.md', views.account_markdown),
    # The former OneDrive catalog pages are sections of Descargas now.
    re_path(r'^(?:archive|framework|packages|exercises)\.md$', RedirectView.as_view(url='/downloads.md')),
    re_path(r'^(?P<section>guides|tools|updates)\.md$', views.library),
    path('', views.static_portal),
    path('<path:path>', views.static_portal),
]
