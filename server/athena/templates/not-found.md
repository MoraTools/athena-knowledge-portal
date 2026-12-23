<section class="unavailable-page"><div class="empty framed">
<header><figure data-icon="circle-question-mark"></figure>
<h1>Artículo no disponible</h1>
<p>No se puede mostrar esta página.</p>
<p>Puede que la dirección sea incorrecta o que el artículo tenga acceso limitado.</p>
{% if user.is_authenticated %}<p>Si necesita acceso, pídalo a un administrador de Athena.</p>{% else %}<p>Si tiene una cuenta, ingrese: puede que con ella tenga acceso.</p>{% endif %}</header>
<footer class="state-actions">{% if not user.is_authenticated %}<a class="btn" href="/accounts/login/">Ingresar</a>{% endif %}<a class="btn" data-variant="outline" href="#/search">Buscar en Athena</a><a class="btn" data-variant="outline" href="#/">Ir al inicio</a></footer>
</div></section>
