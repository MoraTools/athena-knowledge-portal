"""Addresses, icons and breadcrumb items of the UI kit. Also usable in widget templates, which get no context processor."""
import re
from functools import lru_cache

from django import template
from django.utils.html import format_html, format_html_join
from django.utils.safestring import mark_safe

from ..ui_files import address, load

register = template.Library()
# The icons that scripts draw: athenaIcon('name') and data-icon="name".
SCRIPT_ICONS = [
    'arrow-down', 'arrow-right', 'arrow-up', 'arrow-up-down', 'book-open', 'briefcase', 'check', 'chevron-down',
    'chevron-left', 'chevron-right', 'circle', 'circle-question-mark', 'clock', 'code', 'copy', 'download', 'ellipsis',
    'external-link', 'file-text', 'folder', 'house', 'info', 'key-round', 'link', 'list', 'maximize', 'pencil', 'plus',
    'settings', 'trash-2', 'user', 'users', 'x']


@register.simple_tag
def ui(path):
    """{% ui 'athena.css' %} gives /ui/<hash>/athena.css."""
    return address(path)


@lru_cache(maxsize=1)
def drawings(_digest):
    """{name: (attributes, shapes)} of src/ui-kit/icons.svg, the kit's own file."""
    symbols = re.findall(r'<symbol id="i-([^"]+)" ([^>]*)>(.*?)</symbol>', load()[1]['ui-kit/icons.svg'].decode(), re.S)
    return {name: (mark_safe(attributes), mark_safe(shapes)) for name, attributes, shapes in symbols}


@register.simple_tag
def icon(name, css_class='icon'):
    """{% icon 'search' %}: an icon of src/ui-kit/icons.svg, drawn in the page. With <use> the browser reads the whole
    icon file before the first paint and keeps a copy per icon."""
    return format_html('<svg class="{}" aria-hidden="true" {}>{}</svg>', css_class, *drawings(load()[0])[name])


@register.simple_tag
def script_icons():
    """The icons that scripts draw, for athenaIcon() in boot.js."""
    return format_html_join('', '<i id="{}">{}</i>', ((name, icon(name)) for name in SCRIPT_ICONS))


@register.simple_tag
def crumb(label, url='', current=True):
    """One more level of the breadcrumb, with its separator. Without an address it is the current page."""
    if url:
        item = format_html('<a href="{}">{}</a>', url, label)
    else:
        item = format_html('<span aria-current="page">{}</span>' if current else '<span>{}</span>', label)
    return format_html('<li aria-hidden="true">{}</li><li>{}</li>', icon('chevron-right'), item)
