{% if section == 'guides' %}<div class="guide-heading"><h1>Guías</h1>{% if perms.athena.add_article %}<a class="copy-page" href="/admin/athena/article/add/"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg><span>Nuevo artículo</span></a>{% endif %}</div>
{% elif section == 'tools' %}# Herramientas
{% else %}# Actualizaciones
{% endif %}

{% if not user.is_authenticated %}<p class="visitor-note">Está viendo artículos públicos. <a href="/accounts/login/">Ingresar</a> para consultar el contenido de su equipo.</p>{% endif %}
{% if section == 'guides' %}<p id="guide-count" class="result-count" role="status" aria-live="polite" aria-atomic="true">{{ articles|length }} resultado{{ articles|length|pluralize:'s' }}</p>
<div class="guide-library"><div id="guide-source" hidden>
{% for article in articles %}<article class="guide-row" data-search="{{ article.title }} {{ article.author }} {{ article.summary }} {{ article.tags|join:' ' }}"><div class="guide-detail"><a class="guide-title" href="#/content/{{ article.slug }}">{{ article.title }}</a><p class="guide-summary">{{ article.summary }}</p>{% if article.status or article.pdf_name or article.url or article.download_file %}<div class="guide-footer">{% if article.status %}<p class="status status-{{ article.status }}">{{ article.get_status_display }}</p>{% endif %}{% if article.pdf_name or article.url or article.download_file %}<p class="guide-links">{% if article.pdf_name %}<a href="/pdf/{{ article.slug }}.pdf" target="_blank" rel="noreferrer">Abrir PDF original</a>{% endif %}{% if article.url %}<a href="{{ article.url }}" target="_blank" rel="noreferrer">Sitio oficial</a>{% endif %}{% if article.download_file and user.is_authenticated %}<a href="#/downloads?id={{ article.download_row_id }}">Ver en Descargas</a>{% endif %}</p>{% endif %}</div>{% endif %}</div><p class="item-meta"><span class="item-meta__kind">{{ article.get_kind_display }}</span>{% if article.author %}<span class="item-meta__author guide-author">{{ article.author }}</span>{% endif %}<span class="item-meta__date">Actualizado <time datetime="{{ article.updated_at|date:'Y-m-d' }}">{{ article.updated_at|date:'Y-m-d' }}</time></span>{% if article.chips %}<span class="item-meta__tags">{% for tag, href, where in article.chips %}{% if not forloop.first %}, {% endif %}<span>{{ tag }}</span>{% endfor %}</span>{% endif %}</p></article>{% endfor %}
</div><div id="guide-topics" class="guide-topics"></div></div><p class="library-empty" hidden>No hay guías que coincidan con estos filtros.</p>
{% endif %}
{% if section == 'updates' %}<p class="timeline-intro">Novedades en orden cronológico, de la más reciente a la más antigua.</p>
<ol class="timeline">
{% regroup articles by updated_at|date:'F Y' as months %}{% for month in months %}<li class="timeline-month"><h2>{{ month.grouper|capfirst }}</h2>
<ol>{% for article in month.list %}<li class="timeline-post">
<time datetime="{{ article.updated_at|date:'Y-m-d' }}"><span class="day">{{ article.updated_at|date:'d' }}</span><span class="mon">{{ article.updated_at|date:'M' }}</span></time>
<article class="library-card timeline-card">
<h3><a href="#/content/{{ article.slug }}">{{ article.title }}</a></h3><p class="post-summary">{{ article.summary }}</p>
<p class="tag-list">{% if article.status %}<span class="status status-{{ article.status }}">{{ article.get_status_display }}</span>{% endif %}{% for tag, href, where in article.chips %}<a class="tag-chip" href="{{ href }}"><span>{{ tag }}</span><span class="visually-hidden">{{ where }}</span></a>{% endfor %}</p>
{% if article.url or article.download_row or article.pdf_name %}<p class="card-links">{% if article.url %}<a href="{{ article.url }}" target="_blank" rel="noreferrer">Sitio oficial</a>{% endif %}{% if article.download_row %}<a href="#/downloads?id={{ article.download_row }}">Ver en Descargas</a>{% endif %}{% if article.pdf_name %}<a href="/pdf/{{ article.slug }}.pdf" target="_blank" rel="noreferrer">Abrir PDF original</a>{% endif %}</p>
{% endif %}<p class="item-meta"><span class="item-meta__kind">{{ article.get_kind_display }}</span>{% if article.author %}<span class="item-meta__author">{{ article.author }}</span>{% endif %}<span class="item-meta__date">Actualizado <time datetime="{{ article.updated_at|date:'Y-m-d' }}">{{ article.updated_at|date:'Y-m-d' }}</time></span></p>
</article></li>{% endfor %}</ol></li>{% empty %}<li><p>Todavía no hay actualizaciones publicadas.</p></li>{% endfor %}
</ol>
{% elif section == 'tools' %}<div class="library-grid">
{% for article in articles %}<article class="library-card" data-search="{{ article.title }} {{ article.author }} {{ article.summary }} {{ article.tags|join:' ' }}" data-tags="{{ article.tags|join:'|' }}">
<h2><a href="#/content/{{ article.slug }}">{{ article.title }}</a></h2><p>{{ article.summary }}</p>
<p class="tag-list">{% if article.status %}<span class="status status-{{ article.status }}">{{ article.get_status_display }}</span>{% endif %}{% for tag, href, where in article.chips %}<a class="tag-chip" href="{{ href }}"><span>{{ tag }}</span><span class="visually-hidden">{{ where }}</span></a>{% endfor %}</p>
{% if article.url or article.download_file and user.is_authenticated or article.pdf_name %}<p class="card-links">{% if article.url %}<a href="{{ article.url }}" target="_blank" rel="noreferrer">Sitio oficial</a>{% endif %}{% if article.download_file and user.is_authenticated %}<a href="#/downloads?id={{ article.download_row_id }}">Ver en Descargas</a>{% endif %}{% if article.pdf_name %}<a href="/pdf/{{ article.slug }}.pdf" target="_blank" rel="noreferrer">Abrir PDF original</a>{% endif %}</p>
{% endif %}<p class="item-meta">{% if article.author %}<span class="item-meta__author">{{ article.author }}</span>{% endif %}<span class="item-meta__date">Actualizado <time datetime="{{ article.updated_at|date:'Y-m-d' }}">{{ article.updated_at|date:'Y-m-d' }}</time></span></p>
</article>{% empty %}<p>Todavía no hay artículos {% if not user.is_authenticated %}públicos {% endif %}publicados en esta sección.</p>{% endfor %}
</div>{% endif %}
