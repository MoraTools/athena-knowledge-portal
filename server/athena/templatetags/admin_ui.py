"""What the admin templates need to put the UI kit's classes on the table that Django writes."""
import re

from django import template
from django.contrib.admin.views.main import PAGE_VAR
from django.utils.html import conditional_escape
from django.utils.safestring import mark_safe

register = template.Library()

# Class of a Django cell -> class of the kit. A header has the same names with "column-".
CELLS = {'action-checkbox': 'selection-cell', 'action-checkbox-column': 'selection-cell',
         'title': 'wrapping-cell', 'name': 'wrapping-cell', 'controls': 'action-cell', 'human_size': 'number-cell', 'views': 'number-cell'}


def _classes(match):
    names = match[1].split()
    kit = [CELLS[key] for key in (re.sub('^(field|column)-', '', name) for name in names) if key in CELLS]
    return f'class="{" ".join(names + kit)}"'


@register.filter
def kit_cell(html):
    """A cell of Django's result list, or the class attribute or text of a header, with the kit's classes."""
    html = re.sub('class="([^"]*)"', _classes, conditional_escape(html), count=1)
    html = html.replace('class="action-select"', 'class="action-select input"').replace('id="action-toggle"', 'id="action-toggle" class="input"')
    return mark_safe(html.replace('<a href=', '<a class="text-link" href=', 1) if html.startswith('<th') else html)


@register.filter
def page_url(cl, page):
    return cl.get_query_string({PAGE_VAR: page})
