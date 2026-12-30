#!/usr/bin/env python3
"""Run release.yml's own commands in order, in clean clones, without publishing anything.

    python3 docs/issues/issue-55/probe/dry-run-release.py <case> [work-dir]

Cases: ok, rerun (the release already exists), bad-tag, no-changelog, missing-file, broken-install.
`gh`, `npm publish` and `npm install -g npm@12` are replaced by recorders, artifact upload/download by
file copies. Committed content of HEAD is what runs. Needs PyYAML. Run one case at a time: the install
tests use fixed ports. Exits 0 when every step passed; the recorded calls are printed either way.
"""
import glob, os, shutil, subprocess, sys, tempfile, yaml

ROOT = subprocess.run(['git', 'rev-parse', '--show-toplevel'], capture_output=True, text=True, check=True,
                      cwd=os.path.dirname(os.path.abspath(__file__))).stdout.strip()
VERSION = yaml.safe_load(open(f'{ROOT}/package.json'))['version']
PACKAGER = 'scripts/package-release-artifacts.sh'
# case -> file, text, replacement: the problem planted in the clone
BREAK = {
    'no-changelog': ('CHANGELOG.md', f'## [{VERSION}]', '## [removed]'),
    'missing-file': (PACKAGER, '/skills/memoria-vector/*.mjs', '/skills/memoria-vector/embed.mjs'),
    'broken-install': (PACKAGER, 'exec node "$RUNTIME_DIR/lib/cli.mjs"', 'exec node "$RUNTIME_DIR/lib/missing.mjs"'),
}
STUBS = {
    'gh': '''if [ "$1 $2" = "release view" ]; then [ -n "${RELEASE_EXISTS:-}" ]; exit; fi
echo "gh $*" >> "$CALLS"''',
    'npm': '''case "$*" in
  publish*|"install -g npm@12") echo "npm $*" >> "$CALLS" ;;
  *) exec "$REAL_NPM" "$@" ;;
esac''',
}

case = sys.argv[1]
assert case in BREAK or case in ('ok', 'rerun', 'bad-tag'), f'unknown case: {case}'
work = os.path.abspath(sys.argv[2]) if len(sys.argv) > 2 else tempfile.mkdtemp(prefix='memoria-dry-run-')
os.makedirs(f'{work}/bin', exist_ok=True)
for name, body in STUBS.items():
    with open(f'{work}/bin/{name}', 'w') as f:
        f.write(f'#!/usr/bin/env bash\n{body}\n')
    os.chmod(f'{work}/bin/{name}', 0o755)
calls, log = f'{work}/{case}.calls', open(f'{work}/{case}.log', 'w')
open(calls, 'w').close()
env = {k: v for k, v in os.environ.items() if not k.startswith(('MEMORIA_', 'LIBSQL'))}
env.update(GITHUB_REF_NAME='v0.0.0' if case == 'bad-tag' else f'v{VERSION}', GH_TOKEN='unused', CI='true',
           CALLS=calls, REAL_NPM=shutil.which('npm'), PATH=f'{work}/bin:' + os.environ['PATH'])
if case == 'rerun':
    env['RELEASE_EXISTS'] = '1'


def checkout(job):
    target = f'{work}/{case}-{job}'
    subprocess.run(['git', 'clone', '-q', ROOT, target], check=True)
    if case in BREAK:
        name, old, new = BREAK[case]
        text = open(f'{target}/{name}').read()
        assert old in text, f'nothing to break in {name}'
        open(f'{target}/{name}', 'w').write(text.replace(old, new, 1))
    return target


def run(step, cwd):
    if 'run' in step:
        return subprocess.run(['bash', '-eo', 'pipefail', '-c', step['run']], cwd=cwd, env=env,
                              stdout=log, stderr=subprocess.STDOUT).returncode
    args, store = step.get('with', {}), f"{work}/{case}-artifacts/{step.get('with', {}).get('name')}"
    if 'upload-artifact' in step['uses']:
        files = [f for pattern in args['path'].split() for f in glob.glob(f'{cwd}/{pattern}')]
        os.makedirs(store)
        for f in files:
            shutil.copy(f, store)
        print('  uploads', sorted(map(os.path.basename, files)))
        return 0 if files else 1
    if 'download-artifact' in step['uses']:
        if not os.path.isdir(store):
            return 1
        shutil.copytree(store, f"{cwd}/{args['path']}", dirs_exist_ok=True)
    return 0


workflow = yaml.safe_load(open(f'{ROOT}/.github/workflows/release.yml'))
failed = None
for job, spec in workflow['jobs'].items():  # listed in dependency order
    print(f"{job} (runs on {spec['runs-on']})")
    cwd = checkout(job)
    for step in spec['steps']:
        code = run(step, cwd)
        print(f"  {'ok  ' if code == 0 else 'FAIL'} {step['name']}", flush=True)
        if code:
            failed = step['name']
            break
    if failed:
        break
print(f'recorded calls ({work}):\n' + (open(calls).read() or '  none\n'), end='')
sys.exit(f'stopped at: {failed}' if failed else 0)
