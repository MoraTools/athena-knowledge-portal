"""Addresses, icons and breadcrumb items of the UI kit. Also usable in widget templates, which get no context processor."""
from django import template
from django.utils.html import format_html

from ..ui_files import address

register = template.Library()


@register.simple_tag
def ui(path):
    """{% ui 'athena.css' %} gives /ui/<hash>/athena.css."""
    return address(path)


@register.simple_tag
def icon(name, css_class='icon'):
    """{% icon 'search' %}: an icon of src/ui-kit/icons.svg. athenaIcon() in boot.js gives the same HTML in a script."""
    return format_html('<svg class="{}" aria-hidden="true"><use href="{}#i-{}"/></svg>', css_class, address('ui-kit/icons.svg'), name)


@register.simple_tag
def crumb(label, url='', current=True):
    """One more level of the breadcrumb, with its separator. Without an address it is the current page."""
    if url:
        item = format_html('<a href="{}">{}</a>', url, label)
    else:
        item = format_html('<span aria-current="page">{}</span>' if current else '<span>{}</span>', label)
    return format_html('<li aria-hidden="true">{}</li><li>{}</li>', icon('chevron-right'), item)
