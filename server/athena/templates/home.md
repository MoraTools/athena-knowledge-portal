<section class="hero">
  <div class="hero-copy">
    <h1>Athena</h1>
    <p>Guías, herramientas y conocimiento compartido por el equipo.</p>
  </div>
  <img class="athena-statue" src="/assets/athena-dither-2.webp" alt="" width="900" height="900">
</section>

{% if not user.is_authenticated %}<div class="item notice" data-variant="outline"><figure data-icon="info"></figure><section><p>Está viendo la biblioteca pública. Ingrese para consultar el contenido de su equipo.</p></section><div><a class="btn" data-variant="outline" href="/accounts/login/">Ingresar</a></div></div>{% endif %}
{% if first_steps %}
<section class="card table-panel item-list sliding-rows" data-size="sm" aria-labelledby="primeros-pasos">

## Primeros pasos

{% for article in first_steps %}<article class="item guide-topic-row"><section class="guide-detail"><h3><a class="guide-title" href="#/content/{{ article.slug }}">{{ article.title }}</a></h3><p class="guide-summary">{{ article.summary }}</p></section><p class="item-meta"><span class="item-meta__kind">{{ article.get_kind_display }}</span>{% if article.author %}<span class="item-meta__author">{{ article.author }}</span>{% endif %}<span class="item-meta__date">Actualizado <time datetime="{{ article.updated_at|date:'Y-m-d' }}">{{ article.updated_at|date:'Y-m-d' }}</time></span></p></article>{% endfor %}
</section>

{% endif %}{% if recent %}
<section class="card table-panel item-list sliding-rows" data-size="sm" aria-labelledby="recientes">

## Recientes

{% for article in recent %}<article class="item guide-topic-row"><section class="guide-detail"><h3><a class="guide-title" href="#/content/{{ article.slug }}">{{ article.title }}</a></h3></section><p class="item-meta"><span class="item-meta__kind">{{ article.get_kind_display }}</span>{% if article.author %}<span class="item-meta__author">{{ article.author }}</span>{% endif %}<span class="item-meta__date">Actualizado <time datetime="{{ article.updated_at|date:'Y-m-d' }}">{{ article.updated_at|date:'Y-m-d' }}</time></span></p></article>{% endfor %}
<footer class="table-footer"><a class="btn" data-variant="link" href="#/updates">Ver anuncios y versiones</a></footer>
</section>

{% endif %}
<section class="stacked home-explore" aria-labelledby="explorar">

## Explorar

<div class="portal-grid">
  <a class="card portal-card" data-size="sm" href="#/guides" aria-labelledby="explore-guides"><header id="explore-guides"><h3>Guías</h3><p>Busque por texto o etiqueta en la biblioteca permanente.</p><span class="card-action" data-icon="arrow-right"></span></header></a>
  <a class="card portal-card" data-size="sm" href="#/updates" aria-labelledby="explore-updates"><header id="explore-updates"><h3>Actualizaciones</h3><p>Consulte anuncios y versiones.</p><span class="card-action" data-icon="arrow-right"></span></header></a>
  <a class="card portal-card" data-size="sm" href="#/tools" aria-labelledby="explore-tools"><header id="explore-tools"><h3>Herramientas</h3><p>Revise estado, límites y documentación.</p><span class="card-action" data-icon="arrow-right"></span></header></a>
  {% if user.is_authenticated %}<a class="card portal-card" data-size="sm" href="#/downloads" aria-labelledby="explore-downloads"><header id="explore-downloads"><h3>Descargas</h3><p>Descargue los archivos aprobados desde Athena.</p><span class="card-action" data-icon="arrow-right"></span></header></a>{% endif %}
</div>
</section>

{% if not has_articles %}<div class="empty framed library-empty"><header><p>{% if user.is_authenticated %}Todavía no hay artículos publicados.{% else %}Todavía no hay artículos públicos. Puede ingresar si tiene una cuenta.{% endif %}</p></header></div>{% endif %}
{% if show_contribute %}<div class="item notice" data-variant="outline"><section><p>¿Documentó una solución que el equipo puede volver a usar?</p></section><div><a class="btn" data-variant="outline" href="#/content/contributing">Cómo contribuir</a></div></div>{% endif %}
