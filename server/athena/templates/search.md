<header class="page-header"><div><h1>Buscar en Athena</h1><p id="search-result-count" class="page-facts" aria-live="polite"></p></div></header>

{% if not user.is_authenticated %}<div class="alert" data-icon="info"><p>Busque en los artículos públicos. <a href="/accounts/login/">Ingrese</a> para consultar el contenido de su equipo.</p></div>{% endif %}
<div class="filter-row">
  <div class="filter-field">
    <label for="athena-search-type">Tipo de contenido</label>
    <select class="select" id="athena-search-type">
      <option value="">Todo</option>
      <option value="guide">Guías</option>
      <option value="tool">Herramientas</option>
      <option value="update">Actualizaciones</option>
      {% if user.is_authenticated %}<option value="download">Descargas</option>{% endif %}<option value="pdf">PDF</option>
    </select>
  </div>
</div>
<div id="search-results"></div>
