from collections import defaultdict

import requests
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from athena.kleis import service_token
from athena.models import Article, KleisLink, KleisSyncState

# Anything Kleis can do wrong: no answer, an error status, or an answer that is not the grants contract.
SYNC_ERRORS = (requests.RequestException, ValueError, KeyError, TypeError, AttributeError)


def text(item, key):
    value = item[key]
    if not isinstance(value, str):
        raise ValueError(f'{key} is not a string')
    return value


def granted_subjects(grants):
    """Kleis user ids per article id: user grants, and the members of organizations with an org grant."""
    members = defaultdict(set)
    for member in grants['members']:
        members[text(member, 'organization_id')].add(text(member, 'user_id'))
    subjects = defaultdict(set)
    for grant in grants['grants']:
        if text(grant, 'object_type') != 'article':
            continue
        subject_type, subject_id = text(grant, 'subject_type'), text(grant, 'subject_id')
        if subject_type not in ('user', 'org'):
            raise ValueError('unknown subject type')
        # narrowing is ignored: articles have no children, so every grant is the whole article.
        subjects[text(grant, 'object_id')] |= {subject_id} if subject_type == 'user' else members[subject_id]
    return subjects


def answer(reply):
    if reply.status_code != 200:
        raise requests.HTTPError(f'HTTP {reply.status_code}')
    return reply.json()


class Command(BaseCommand):
    help = ('Publishes the restricted articles to Kleis and replaces their users with the Kleis grants '
            '(deploy/athena-kleis-grants.timer, every 5 min). On any error nothing changes and it exits with an error.')

    def handle(self, *args, **options):
        if not settings.ATHENA_KLEIS_GRANT_SYNC:
            self.stdout.write('Kleis grant sync is off: it needs ATHENA_KLEIS_URL and ATHENA_KLEIS_GRANT_SYNC=true.')
            return
        try:
            report = self.sync()
        except SYNC_ERRORS as error:
            # The error type only: messages can hold Kleis answers.
            self.stderr.write(f'Kleis grant sync failed, nothing changed: {type(error).__name__}')
            raise CommandError('Kleis grant sync failed.')
        self.stdout.write('Kleis grant sync: {published} restricted articles published, grants {source}, '
                          '{added} users added, {removed} removed, {unlinked} Kleis ids without an Athena link.'.format(**report))

    def sync(self):
        titles = dict(Article.objects.filter(is_restricted=True).values_list('pk', 'title'))
        state = KleisSyncState.objects.filter(pk=1).first()
        with requests.Session() as session:
            session.headers['Authorization'] = f'Bearer {service_token()}'
            # A publish replaces all objects of the app in Kleis: always the full set.
            answer(session.put(f'{settings.ATHENA_KLEIS_URL}/api/v1/objects', timeout=30, allow_redirects=False, json={
                'objects': [{'type': 'article', 'id': str(pk), 'name': title} for pk, title in sorted(titles.items())]}))
            cached = state is not None and state.etag and state.grants is not None
            reply = session.get(f'{settings.ATHENA_KLEIS_URL}/api/v1/grants', timeout=30, allow_redirects=False,
                                headers={'If-None-Match': state.etag} if cached else {})
        if reply.status_code == 304 and cached:
            grants, etag, source = state.grants, state.etag, 'unchanged (304)'
        else:
            grants, etag, source = answer(reply), reply.headers.get('ETag', ''), 'changed'
        subjects = granted_subjects(grants)
        links = dict(KleisLink.objects.values_list('subject', 'user_id'))
        through = Article.allowed_users.through
        with transaction.atomic():
            # Articles that stopped being restricted since the publish keep the form's empty list.
            ids = set(Article.objects.filter(pk__in=titles, is_restricted=True).values_list('pk', flat=True))
            wanted = {(pk, links[subject]) for pk in ids for subject in subjects.get(str(pk), ()) if subject in links}
            current = set(through.objects.filter(article_id__in=ids).values_list('article_id', 'user_id'))
            removed = current - wanted
            for pk in {pk for pk, _ in removed}:
                through.objects.filter(article_id=pk, user_id__in=[user for article, user in removed if article == pk]).delete()
            # Rows only, never Article.save(): updated_at is the PDF cache key and the reader's sort order.
            through.objects.bulk_create([through(article_id=pk, user_id=user) for pk, user in wanted - current])
            KleisSyncState.objects.update_or_create(pk=1, defaults={'etag': etag, 'grants': grants, 'synced_at': timezone.now()})
        unlinked = {subject for pk in ids for subject in subjects.get(str(pk), ()) if subject not in links}
        return {'published': len(titles), 'source': source, 'added': len(wanted - current), 'removed': len(removed),
                'unlinked': len(unlinked)}
