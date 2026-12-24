<header class="page-header"><div>
{% if section == 'guides' %}<h1>Guías</h1>
<p id="guide-count" class="page-facts" role="status" aria-live="polite" aria-atomic="true">{{ articles|length }} resultado{{ articles|length|pluralize:'s' }}</p>
{% elif section == 'tools' %}<h1>Herramientas</h1>
{% else %}<h1>Actualizaciones</h1>
<p class="page-facts">Novedades en orden cronológico, de la más reciente a la más antigua.</p>
{% endif %}{% if section != 'guides' and articles %}<p id="library-count" class="page-facts" role="status" aria-live="polite" aria-atomic="true"></p>
{% endif %}</div>{% if section == 'guides' and perms.athena.add_article %}<div class="page-actions"><a class="btn" data-icon="plus" href="/admin/athena/article/add/">Nuevo artículo</a></div>{% endif %}</header>

{% if not user.is_authenticated %}<div class="alert" data-icon="info"><p>Está viendo artículos públicos. <a href="/accounts/login/">Ingresar</a> para consultar el contenido de su equipo.</p></div>{% endif %}
{% if section == 'guides' %}<div class="guide-library"><div id="guide-topics" class="guide-topics"><section class="guide-topic card table-panel item-list" data-size="sm" aria-labelledby="guide-list-heading"><h2 id="guide-list-heading" tabindex="-1">Recientes</h2>{% for article in articles %}<article class="item guide-topic-row" data-search="{{ article.title }} {{ article.author }} {{ article.summary }} {{ article.tags|join:' ' }}"><section class="guide-detail"><h3><a class="guide-title" href="#/content/{{ article.slug }}">{{ article.title }}</a></h3><p class="guide-summary">{{ article.summary }}</p>{% if article.status or article.pdf_name or article.url or article.download_file %}<div class="guide-footer">{% if article.status %}{% include 'article_status.html' %}{% endif %}{% if article.pdf_name %}<a class="text-link" href="/pdf/{{ article.slug }}.pdf" target="_blank" rel="noreferrer">Abrir PDF original</a>{% endif %}{% if article.url %}<a class="text-link" href="{{ article.url }}" target="_blank" rel="noreferrer">Sitio oficial</a>{% endif %}{% if article.download_file and user.is_authenticated %}<a class="text-link" href="#/downloads?id={{ article.download_row_id }}">Ver en Descargas</a>{% endif %}</div>{% endif %}</section><p class="item-meta">{% if article.author %}<span class="item-meta__author guide-author">{{ article.author }}</span>{% endif %}<span class="item-meta__date">Actualizado <time datetime="{{ article.updated_at|date:'Y-m-d' }}">{{ article.updated_at|date:'Y-m-d' }}</time></span>{% if article.chips %}<span class="item-meta__tags">{% for tag, href, where in article.chips %}{% if not forloop.first %}, {% endif %}<span>{{ tag }}</span>{% endfor %}</span>{% endif %}</p></article>{% endfor %}</section></div></div>
<div class="empty framed library-empty" hidden><header><p>No hay guías que coincidan con estos filtros.</p></header></div>
{% elif not articles %}<div class="empty framed"><header><p>{% if section == 'tools' %}Todavía no hay artículos {% if not user.is_authenticated %}públicos {% endif %}publicados en esta sección.{% else %}Todavía no hay actualizaciones publicadas.{% endif %}</p></header></div>
{% elif section == 'updates' %}<ol class="timeline">
{% regroup articles by updated_at|date:'F Y' as months %}{% for month in months %}<li class="timeline-month"><h2 class="section-title">{{ month.grouper|capfirst }}</h2>
<ol class="history-timeline">{% for article in month.list %}<li class="timeline-post">
<time datetime="{{ article.updated_at|date:'Y-m-d' }}"><span class="day">{{ article.updated_at|date:'d' }}</span> <span class="mon">{{ article.updated_at|date:'M' }}</span></time>
<article class="library-card card">
<header><h3><a href="#/content/{{ article.slug }}">{{ article.title }}</a></h3><p class="post-summary">{{ article.summary }}</p></header>
<div class="tag-list">{% if article.status %}{% include 'article_status.html' %}{% endif %}{% for tag, href, where in article.chips %}<a class="badge tag-chip" data-variant="outline" href="{{ href }}"><span>{{ tag }}</span><span class="sr-only">{{ where }}</span></a>{% endfor %}</div>
{% if article.url or article.download_row or article.pdf_name %}<div class="card-links">{% if article.url %}<a class="text-link" href="{{ article.url }}" target="_blank" rel="noreferrer">Sitio oficial</a>{% endif %}{% if article.download_row %}<a class="text-link" href="#/downloads?id={{ article.download_row }}">Ver en Descargas</a>{% endif %}{% if article.pdf_name %}<a class="text-link" href="/pdf/{{ article.slug }}.pdf" target="_blank" rel="noreferrer">Abrir PDF original</a>{% endif %}</div>
{% endif %}<footer><p class="item-meta"><span class="item-meta__kind">{{ article.get_kind_display }}</span>{% if article.author %}<span class="item-meta__author">{{ article.author }}</span>{% endif %}<span class="item-meta__date">Actualizado <time datetime="{{ article.updated_at|date:'Y-m-d' }}">{{ article.updated_at|date:'Y-m-d' }}</time></span></p></footer>
</article></li>{% endfor %}</ol></li>{% endfor %}
</ol>
<div class="empty framed library-empty" hidden><header><p>No hay actualizaciones que coincidan con este filtro.</p></header></div>
{% else %}<div class="library-grid">
{% for article in articles %}<article class="library-card card" data-search="{{ article.title }} {{ article.author }} {{ article.summary }} {{ article.tags|join:' ' }}" data-tags="{{ article.tags|join:'|' }}">
<header><h2><a href="#/content/{{ article.slug }}">{{ article.title }}</a></h2><p class="post-summary">{{ article.summary }}</p></header>
<div class="tag-list">{% if article.status %}{% include 'article_status.html' %}{% endif %}{% for tag, href, where in article.chips %}<a class="badge tag-chip" data-variant="outline" href="{{ href }}"><span>{{ tag }}</span><span class="sr-only">{{ where }}</span></a>{% endfor %}</div>
{% if article.url or article.download_file and user.is_authenticated or article.pdf_name %}<div class="card-links">{% if article.url %}<a class="text-link" href="{{ article.url }}" target="_blank" rel="noreferrer">Sitio oficial</a>{% endif %}{% if article.download_file and user.is_authenticated %}<a class="text-link" href="#/downloads?id={{ article.download_row_id }}">Ver en Descargas</a>{% endif %}{% if article.pdf_name %}<a class="text-link" href="/pdf/{{ article.slug }}.pdf" target="_blank" rel="noreferrer">Abrir PDF original</a>{% endif %}</div>
{% endif %}<footer><p class="item-meta">{% if article.author %}<span class="item-meta__author">{{ article.author }}</span>{% endif %}<span class="item-meta__date">Actualizado <time datetime="{{ article.updated_at|date:'Y-m-d' }}">{{ article.updated_at|date:'Y-m-d' }}</time></span></p></footer>
</article>{% endfor %}
</div>
<div class="empty framed library-empty" hidden><header><p>No hay herramientas que coincidan con este filtro.</p></header></div>
{% endif %}
