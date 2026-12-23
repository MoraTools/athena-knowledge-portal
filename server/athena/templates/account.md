<header class="page-header"><div><h1>{{ user.get_username }}</h1>
<p class="page-facts item-meta"><span>{{ role }}</span><span>Última sesión {% if user.last_login %}<time datetime="{{ user.last_login|date:'c' }}">{{ user.last_login|date:'d/m/Y H:i' }}</time>{% else %}nunca{% endif %}</span></p></div></header>

<div class="account-grid{% if not keys and not perms.athena.add_apikey %} no-keys{% endif %}">
<section class="card" data-size="sm" aria-labelledby="account-session">
<header><h2 id="account-session">Sesión</h2><p>Cambie su contraseña o cierre la sesión en este navegador. Cambiar la contraseña cierra sus otras sesiones y revoca sus claves de API.</p></header>
<footer><a class="btn" data-variant="outline" href="/accounts/password_change/">Cambiar contraseña</a><form method="post" action="/accounts/logout/">{% csrf_token %}<button class="btn" data-variant="outline" type="submit">Cerrar sesión</button></form></footer>
</section>
<section class="card" data-size="sm" aria-labelledby="account-keys">
<header><h2 id="account-keys">Mis claves de API</h2>{% if not keys and not perms.athena.add_apikey %}<p>Una clave de API permite que un script o un agente use Athena con su cuenta; la entrega un administrador.</p></header>
{% else %}<p>Una clave de API permite que un script o un agente use Athena con su cuenta. No la necesita para leer guías ni descargar archivos.</p></header>
{% if keys %}<div class="table-container"><table class="table"><thead><tr><th>Nombre</th><th>Permiso</th><th>Vence</th></tr></thead><tbody>{% for key in keys %}<tr><td>{{ key.name }}</td><td>{{ key.get_scope_display }}</td><td data-sort-value="{{ key.expires_at|date:'c' }}">{{ key.expires_at|date:'d/m/Y' }}</td></tr>{% endfor %}</tbody></table></div>{% else %}<section><p>Todavía no tiene claves de API.</p></section>{% endif %}
{% if perms.athena.add_apikey %}<footer><a class="btn" data-variant="outline" href="/admin/athena/apikey/add/">Nueva clave de API</a><a class="btn" data-variant="link" href="/#/api">API para agentes</a></footer>{% else %}<section><p>Pida una clave a un administrador.</p></section>{% endif %}{% endif %}
</section>
</div>
