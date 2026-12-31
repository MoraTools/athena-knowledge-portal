<header class="page-header"><div><h1>Descargas</h1><p class="page-facts">Archivos aprobados. Solo para usuarios de Athena.</p>{% if sections %}<p id="download-count" class="page-facts" role="status" aria-live="polite" aria-atomic="true"></p>{% endif %}</div></header>
{% if sections %}
<details class="guide-topic-picker"><summary class="btn" data-variant="outline" data-icon="list"><span>Secciones</span> <span>({{ sections|length }})</span></summary><nav class="download-jumps" aria-label="Secciones de Descargas">{% for key, label, items in sections %}<a class="btn" data-variant="outline" data-size="sm" href="#/downloads?id=download-{{ key }}" data-download-jump="{{ key }}"><span>{{ label }}</span> <span class="topic-count">{{ items|length }}</span></a>{% endfor %}</nav></details>
{% endif %}{% for key, label, items in sections %}
<section class="download-section card table-panel item-list sliding-rows" data-size="sm" id="download-{{ key }}" data-section="{{ key }}">

## {{ label }}

{% if key == 'framework' %}<p class="download-permalink">Enlace permanente a la última versión: <a class="text-link" href="{{ latest_url }}" download>{{ latest_url }}</a></p>

{% endif %}{% if key == 'ouroboros' and installer_url %}<p class="download-permalink">Para instalarlo, dale esta frase a tu agente (Claude Code, Codex, OpenCode u otro):</p>

<pre data-wrap><code>Instala Ouroboros. Lee las instrucciones con curl y síguelas: {{ installer_url }}</code></pre>

{% endif %}{% if key == 'previous' %}<details class="download-archive"><summary class="btn disclosure-button" data-variant="ghost"><span class="archive-closed">Mostrar {{ items|length }} archivo{{ items|length|pluralize }}</span><span class="archive-open">Ocultar archivos</span><span class="icon" data-icon="chevron-down"></span></summary>
{% endif %}{% if key == 'previous' %}{% regroup items|dictsort:'family_sort' by family as groups %}{% else %}{% regroup items by section as groups %}{% endif %}{# Contract 2: Versiones anteriores groups by package family, newest first in each (the items' order). #}
{% for group in groups %}{% if key == 'previous' %}<h3>{{ group.grouper }}</h3>{% endif %}
{% for item in group.list %}<article class="item catalog-item" id="download-file-{{ item.slug }}" data-search="{{ item.title }} {{ item.filename }} {{ label }} {{ item.note }}">
<section><strong>{{ item.title }}</strong><small><data class="file-size" value="{{ item.size }}">{{ item.size|filesizeformat }}</data> · <time datetime="{{ item.created_at|date:'Y-m-d' }}">{{ item.created_at|date:'Y-m-d' }}</time>{% if item.notes_slug %}<span class="release-notes"> · <a class="text-link" href="#/content/{{ item.notes_slug }}">Notas de la versión</a></span>{% endif %}</small><code>{{ item.filename }}</code>{% if item.note %}<p>{{ item.note }}</p>{% endif %}</section>
<div>{% if item.pk in current_pks %}<span class="badge status" data-variant="outline" data-status="ok">Versión actual</span><a class="btn" href="/downloads/{{ item.slug }}" download>Descargar<span class="sr-only" lang="es"> {{ item.title }}</span></a>{% else %}<a class="btn" data-variant="outline" href="/downloads/{{ item.slug }}" download>Descargar<span class="sr-only" lang="es"> {{ item.title }}</span></a>{% endif %}</div>
</article>
{% endfor %}{% endfor %}{% if key == 'previous' %}
</details>{% endif %}

</section>
{% empty %}
<div class="empty framed"><header><p>Todavía no hay archivos publicados.</p></header></div>
{% endfor %}{% if sections %}
<div class="empty framed library-empty download-empty" hidden><header><p>No hay archivos que coincidan.</p></header></div>{% endif %}
