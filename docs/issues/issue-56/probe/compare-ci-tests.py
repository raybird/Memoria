#!/usr/bin/env python3
"""issue-56 AC-1, AC-2, AC-4 (paths), AC-5 (one Mac): the CI split must not lose a test.

Usage (repo root, needs PyYAML): compare-ci-tests.py [base-ref]
Compares which scripts/test-*.sh run on Linux and on macOS at base-ref with the working tree.

It looks for the text `bash scripts/test-*.sh` and nothing else, so it still says OK when a test is
commented out, followed by `|| true` or skipped by an `if`, and when a step that is not such a script
(unit tests, type check), the schedule or `needs` changes. Read the diff for those.
"""
import collections, fnmatch, pathlib, re, subprocess, sys, yaml

BASE = sys.argv[1] if len(sys.argv) > 1 else 'c5c1da3'
SCRIPT = re.compile(r'\bbash scripts/(test-[\w-]+\.sh)')


def git(*args):
    return subprocess.run(['git', *args], check=True, capture_output=True, text=True).stdout


def load(name, ref=None):
    path = f'.github/workflows/{name}'
    return yaml.safe_load(git('show', f'{ref}:{path}') if ref else pathlib.Path(path).read_text())


def groups(run):
    """Split a `case "${{ matrix.group }}"` step into {group: body}; None when it is not one."""
    if 'matrix.group' not in run:
        return None
    return {m[1]: m[2] for m in re.finditer(r'^\s*([\w-]+)\)\n(.*?)^\s*;;', run, re.S | re.M)}


def scripts(workflow):
    """{'linux'|'macos': Counter of scripts}, with matrix jobs expanded, plus every runner used."""
    found, runners = collections.defaultdict(collections.Counter), []
    for job_id, job in workflow['jobs'].items():
        matrix = job.get('strategy', {}).get('matrix', {})
        for runner in matrix.get('os', [job['runs-on']]):
            runners.append((job_id, runner))
            side = 'macos' if 'macos' in runner else 'linux'
            for step in job['steps']:
                run = step.get('run', '')
                by_group = groups(run)
                if by_group is None:
                    found[side].update(SCRIPT.findall(run))
                    continue
                if sorted(by_group) != sorted(matrix['group']):
                    sys.exit(f'FAIL {job_id}: groups {sorted(by_group)} but matrix {sorted(matrix["group"])}')
                for body in by_group.values():
                    found[side].update(SCRIPT.findall(body))
    return found, runners


before, _ = scripts(load('ci.yml', BASE))
after, ci_runners = scripts(load('ci.yml'))
errors = []

mac_in_ci = [job for job, runner in ci_runners if 'ubuntu' not in runner]
if mac_in_ci:
    errors.append(f'AC-1: ci.yml jobs not on Linux: {mac_in_ci}')
if before['linux'] != after['linux']:
    errors.append(f'AC-2: Linux tests lost {dict(before["linux"] - after["linux"])}, added {dict(after["linux"] - before["linux"])}')

if not pathlib.Path('.github/workflows/macos.yml').exists():
    errors.append('AC-2: macos.yml does not exist')
else:
    macos = load('macos.yml')
    mac_tests, mac_runners = scripts(macos)
    if before['macos'] != mac_tests['macos']:
        errors.append(f'AC-2: macOS tests were {dict(before["macos"])}, now {dict(mac_tests["macos"])}')
    if sum('macos' in runner for _, runner in mac_runners) != 1:
        errors.append(f'AC-5: expected one macOS job, got {mac_runners}')
    on = macos[True]  # YAML 1.1 reads the key `on` as a boolean
    if on['push']['paths'] != on['pull_request']['paths']:
        errors.append('AC-4: push and pull_request watch different paths')
    tracked = git('ls-files').split('\n') + ['.github/workflows/macos.yml']
    for pattern in on['push']['paths']:
        if not fnmatch.filter(tracked, pattern.replace('**/', '*')):
            errors.append(f'AC-4: {pattern} matches no file')

print(f'Linux: {sum(after["linux"].values())} runs of {len(after["linux"])} scripts (before: {sum(before["linux"].values())})')
print('\n'.join(errors) or 'OK')
sys.exit(bool(errors))
