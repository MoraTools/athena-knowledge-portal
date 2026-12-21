import requests
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from athena.kleis import STALE_AFTER, apply_role, end_user_sessions, top_role
from athena.models import ApiKey, KleisLink


class Command(BaseCommand):
    help = ('Asks Kleis whether each linked person is still active (deploy/athena-kleis-check.timer, every 15 min). '
            'Exits with an error when Kleis could not answer for every person.')

    def handle(self, *args, **options):
        if not settings.ATHENA_KLEIS_URL:
            raise CommandError('Kleis is off: set ATHENA_KLEIS_URL.')
        counts = dict.fromkeys(['active', 'enabled', 'disabled', 'errors', 'stale'], 0)
        answers, token = {}, None
        try:
            reply = requests.post(f'{settings.ATHENA_KLEIS_URL}/token', data={'grant_type': 'client_credentials'},
                                  auth=(settings.OIDC_RP_CLIENT_ID, settings.OIDC_RP_CLIENT_SECRET), timeout=10)
            reply.raise_for_status()
            token = reply.json()['access_token']
        except (requests.RequestException, ValueError, KeyError) as error:
            self.stderr.write(f'Kleis token request failed: {type(error).__name__}')
        links = list(KleisLink.objects.select_related('user'))
        if token:
            with requests.Session() as session:
                session.headers['Authorization'] = f'Bearer {token}'
                for link in links:
                    try:
                        reply = session.get(f'{settings.ATHENA_KLEIS_URL}/api/v1/check', params={'sub': link.subject}, timeout=10)
                        reply.raise_for_status()
                        answer = reply.json()
                        if not isinstance(answer.get('active'), bool) or not isinstance(answer.get('roles'), list):
                            raise ValueError('not a check answer')
                        answers[link.pk] = top_role(answer['roles']) if answer['active'] else None
                    except (requests.RequestException, ValueError, AttributeError) as error:
                        self.stderr.write(f'Kleis check failed for link {link.pk}: {type(error).__name__}')
        now = timezone.now()
        for link in links:
            user = link.user
            if link.pk not in answers:  # No answer: keep the last one, but not a session older than a day of silence.
                counts['errors'] += 1
                if link.checked_at is None or link.checked_at < now - STALE_AFTER:
                    end_user_sessions(user)
                    counts['stale'] += 1
                continue
            role = answers[link.pk]
            with transaction.atomic():
                if role is None:  # Disabled in Kleis, or no role in Athena.
                    if user.is_active:
                        user.is_active = False
                        user.save(update_fields=['is_active'])
                        link.disabled_by_kleis = True
                    link.checked_at = now
                    link.save(update_fields=['disabled_by_kleis', 'checked_at'])
                    ApiKey.objects.filter(user=user).delete()
                    end_user_sessions(user)
                    counts['disabled'] += 1
                    continue
                if link.disabled_by_kleis:  # Never a user that a local admin disabled.
                    user.is_active = True
                    user.save(update_fields=['is_active'])
                    link.disabled_by_kleis = False
                    link.save(update_fields=['disabled_by_kleis'])
                    counts['enabled'] += 1
                apply_role(user, role)
                counts['active'] += 1
        self.stdout.write('Kleis check: {} links, {active} active, {enabled} enabled again, {disabled} disabled, '
                          '{errors} without an answer, {stale} with sessions ended after 24 h.'.format(len(links), **counts))
        if counts['errors'] or not token:
            raise CommandError('Kleis did not answer for every person.')
