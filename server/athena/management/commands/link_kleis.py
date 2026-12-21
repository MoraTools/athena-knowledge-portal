import csv
from collections import Counter

from django.contrib.auth.models import User
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from athena.models import KleisLink


class Command(BaseCommand):
    help = ('Links Athena users to Kleis people from a CSV file of username,subject rows (subject: the Kleis user id, '
            'the ID token sub). Changes nothing when a row is wrong; never changes a password.')

    def add_arguments(self, parser):
        parser.add_argument('csv_file')
        parser.add_argument('--dry-run', action='store_true', help='Report the changes without saving them.')

    def handle(self, *args, csv_file, dry_run, **options):
        with open(csv_file, newline='', encoding='utf-8-sig') as file:
            rows = [[cell.strip() for cell in row] for row in csv.reader(file) if any(cell.strip() for cell in row)]
        if rows and [cell.casefold() for cell in rows[0]] == ['username', 'subject']:
            rows = rows[1:]
        problems = [f'Line with {len(row)} values instead of 2: {",".join(row)}' for row in rows if len(row) != 2 or not all(row)]
        rows = [row for row in rows if len(row) == 2 and all(row)]
        for kind, index in (('username', 0), ('subject', 1)):
            problems += [f'Duplicate {kind} in the file: {value}' for value, count in Counter(row[index] for row in rows).items() if count > 1]
        users = User.objects.in_bulk([username for username, _ in rows], field_name='username')
        problems += [f'Unknown username: {username}' for username, _ in rows if username not in users]
        taken = dict(KleisLink.objects.filter(subject__in=[subject for _, subject in rows]).values_list('subject', 'user__username'))
        problems += [f'Subject {subject} is already linked to {taken[subject]}' for username, subject in rows
                     if taken.get(subject, username) != username]
        if problems:
            for problem in problems:
                self.stderr.write(problem)
            raise CommandError(f'{len(problems)} problems; nothing was changed.')
        counts = Counter()
        with transaction.atomic():
            for username, subject in rows:
                link = KleisLink.objects.filter(user=users[username]).first()
                if link is None:
                    action = 'create'
                    if not dry_run:
                        KleisLink.objects.create(user=users[username], subject=subject)
                elif link.subject != subject:
                    action = 'update'
                    if not dry_run:
                        link.subject = subject
                        link.save(update_fields=['subject'])
                else:
                    action = 'unchanged'
                counts[action] += 1
                self.stdout.write(f'{"Would " + action if dry_run and action != "unchanged" else action.capitalize()}: {username} -> {subject}')
        label = 'Dry run, nothing saved' if dry_run else 'Saved'
        self.stdout.write(f"{label}: {counts['create']} created, {counts['update']} updated, {counts['unchanged']} unchanged.")
