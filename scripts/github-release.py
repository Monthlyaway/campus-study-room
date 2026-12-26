#!/usr/bin/env python3
"""Publish tested images to private GHCR and deploy the same immutable release."""
import argparse
import contextlib
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parent.parent
REPOSITORY = 'Monthlyaway/campus-study-room'
REGISTRY = 'ghcr.io/monthlyaway/campus-study-room-'
OWNER = REPOSITORY.split('/', 1)[0]
SOURCE_URL = 'https://github.com/' + REPOSITORY
OCI_SOURCE = 'org.opencontainers.image.source'
OCI_REVISION = 'org.opencontainers.image.revision'
OCI_VERSION = 'org.opencontainers.image.version'
RELEASES = Path('/home/ubuntu/Deployments/campus-study-room/releases')
PRODUCTION_STATE = Path('/home/ubuntu/.local/state/campus-study-room/prod')
CHECKS = {'three-images-built', 'fresh-test-deployment', 'private-endpoint-smoke',
          'real-browser-workflows', 'running-version-identity'}


def run(args, **kwargs):
    return subprocess.run(list(map(str, args)), check=True, text=True, **kwargs)


def sha(path):
    digest = hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def write_json(path, value):
    Path(path).write_text(json.dumps(value, indent=2) + '\n')


def ops_module(root=ROOT):
    spec = importlib.util.spec_from_file_location('github_release_ops', root / 'scripts/studyroom.py')
    module = importlib.util.module_from_spec(spec)
    # Execute the verified source, never a potentially stale or replaced .pyc.
    source = root / 'scripts/studyroom.py'
    exec(compile(source.read_bytes(), str(source), 'exec'), module.__dict__)
    return module


def api(path, *, missing=False):
    result = subprocess.run(['gh', 'api', path], capture_output=True, text=True)
    if result.returncode:
        if missing and '(HTTP 404)' in result.stderr:
            return None
        raise RuntimeError('GitHub API request failed: ' + path + '\n' + result.stderr)
    return json.loads(result.stdout)


def public_repository():
    repo = api('repos/' + REPOSITORY)
    if (not isinstance(repo, dict) or repo.get('full_name') != REPOSITORY
            or repo.get('private') is not False or repo.get('visibility') != 'public'):
        raise RuntimeError('Release target must remain the expected public repository')


def package_private(name, *, missing=False):
    package = api('users/Monthlyaway/packages/container/campus-study-room-' + name, missing=missing)
    if package is None:
        return None
    if (not isinstance(package, dict) or package.get('visibility') != 'private'
            or package.get('name') != 'campus-study-room-' + name
            or package.get('package_type') != 'container'
            or not isinstance(package.get('owner'), dict)
            or package['owner'].get('login') != OWNER):
        raise RuntimeError('Package must have the expected private container identity: ' + name)
    # GHCR can omit repository from its REST response. Bind source identity to
    # the tested immutable images separately; reject a conflicting link if sent.
    if 'repository' in package and (not isinstance(package['repository'], dict)
            or package['repository'].get('full_name') != REPOSITORY):
        raise RuntimeError('Package repository association does not match: ' + name)
    return package


def verify_image_labels(manifest):
    expected = {OCI_SOURCE: SOURCE_URL, OCI_REVISION: manifest['commit'],
                OCI_VERSION: manifest['releaseId']}
    for name, info in manifest['images'].items():
        # Inspect the tested ID, never a mutable local or registry tag.
        labels = json.loads(subprocess.check_output(['docker', 'image', 'inspect', '--format',
                            '{{json .Config.Labels}}', info['id']], text=True))
        if not isinstance(labels, dict) or any(labels.get(key) != value for key, value in expected.items()):
            raise RuntimeError('Tested image source, revision or version labels do not match: ' + name)


@contextlib.contextmanager
def registry_login():
    token = os.environ.get('GH_TOKEN') or os.environ.get('GITHUB_TOKEN')
    if not token:
        raise RuntimeError('Supply the workflow token as GH_TOKEN (never as a command argument)')
    # Credentials are temporary, isolated from the remote user's Docker config.
    with tempfile.TemporaryDirectory(prefix='studyroom-ghcr-') as directory:
        env = {**os.environ, 'DOCKER_CONFIG': directory}
        run(['docker', 'login', 'ghcr.io', '--username', 'Monthlyaway', '--password-stdin'],
            input=token, env=env, stdout=subprocess.DEVNULL)
        yield env


def validate_test_evidence(manifest, evidence, manifest_sha, run_id, run_attempt):
    if (evidence.get('result') != 'passed' or evidence.get('repository') != REPOSITORY
            or evidence.get('commit') != manifest['commit']
            or evidence.get('releaseId') != manifest['releaseId']
            or evidence.get('manifestSha256') != manifest_sha
            or set(evidence.get('checks', [])) != CHECKS
            or evidence.get('runId') != run_id or evidence.get('runAttempt') != run_attempt):
        raise RuntimeError('Release requires complete matching container/browser evidence from this run')


def main_identity(env):
    commit = env.get('GITHUB_SHA', '')
    if (env.get('CI') != 'true' or env.get('GITHUB_ACTIONS') != 'true'
            or env.get('GITHUB_REPOSITORY') != REPOSITORY
            or env.get('GITHUB_ACTOR') != OWNER or env.get('GITHUB_TRIGGERING_ACTOR') != OWNER
            or env.get('GITHUB_EVENT_NAME') != 'push' or env.get('GITHUB_REF') != 'refs/heads/main'
            or not re.fullmatch(r'[0-9a-f]{40}', commit)):
        raise RuntimeError('Promotion requires a trusted push to main')
    return commit


def check_main(commit):
    actual = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    if (actual != commit or subprocess.check_output(['git', 'status', '--porcelain'], cwd=ROOT, text=True).strip()
            or api(f'repos/{REPOSITORY}/commits/main')['sha'] != commit):
        raise RuntimeError('Promotion requires a clean checkout of the current main tip')


def resolve_pr(commit, before, tree):
    repo = f'repos/{REPOSITORY}'
    prs = [p for p in api(f'{repo}/commits/{commit}/pulls')
           if p['merge_commit_sha'] == commit and p['merged_at'] and p['base']['ref'] == 'main']
    if len(prs) != 1:
        raise RuntimeError('Expected one merged PR for this main push')
    pr = prs[0]
    head = pr['head']['sha']
    if (not re.fullmatch(r'[0-9a-f]{40}', head)
            or not re.fullmatch(r'[1-9][0-9]*', str(pr['number']))
            or not pr['head']['ref'].startswith('ycy/')
            or pr['head']['repo']['full_name'] != REPOSITORY
            or pr['base']['repo']['full_name'] != REPOSITORY or pr['base']['sha'] != before
            or api(f'{repo}/git/commits/{head}')['tree']['sha'] != tree):
        raise RuntimeError('Merged PR repository, base or source tree differs from the tested candidate')

    # A deleted branch can leave workflow_run.pull_requests empty. Look up the
    # latest PR run by head SHA and bind it to the original ref and PR number.
    runs = api(f'{repo}/actions/workflows/ci.yml/runs?event=pull_request&head_sha={head}&per_page=1')['workflow_runs']
    if not runs:
        raise RuntimeError('No PR verification found for this source')
    run_info = runs[0]
    if (run_info['event'] != 'pull_request' or run_info['path'] != '.github/workflows/ci.yml'
            or run_info['head_sha'] != head or run_info['head_branch'] != pr['head']['ref']
            or run_info['repository']['full_name'] != REPOSITORY or run_info['head_repository']['full_name'] != REPOSITORY
            or run_info['actor']['login'] != OWNER or run_info['triggering_actor']['login'] != OWNER
            or run_info['status'] != 'completed' or run_info['conclusion'] != 'success'):
        raise RuntimeError('Latest PR verification is not a trusted success')
    run_id, attempt = str(run_info['id']), str(run_info['run_attempt'])
    path = f'{repo}/actions/runs/{run_id}'
    jobs = api(f'{path}/attempts/{attempt}/jobs')['jobs']
    for name in ('verify', 'ci-gate'):
        selected = [job for job in jobs if job['name'] == name]
        if (len(selected) != 1 or selected[0]['conclusion'] != 'success'
                or selected[0]['head_sha'] != head or str(selected[0]['run_attempt']) != attempt
                or not selected[0]['steps'] or any(step['conclusion'] != 'success' for step in selected[0]['steps'])):
            raise RuntimeError(f'PR requires successful {name} on the exact head and attempt')
    artifacts = [a for a in api(f'{path}/artifacts')['artifacts']
                 if a['name'] == f'verified-release-{run_id}-{attempt}' and not a['expired']]
    if (len(artifacts) != 1 or str(artifacts[0]['workflow_run']['id']) != run_id
            or artifacts[0]['workflow_run']['head_sha'] != head):
        raise RuntimeError('Missing or inconsistent PR artifact')
    return {'runId': run_id, 'runAttempt': attempt, 'commit': head, 'mainCommit': commit,
            'tree': tree, 'prNumber': pr['number'], 'artifactId': artifacts[0]['id'],
            'artifactDigest': artifacts[0]['digest']}


def download_evidence(candidate, directory):
    # Only read the two expected JSON records. Never extract or execute the archive.
    with tempfile.TemporaryFile() as stream:
        subprocess.run(['gh', 'api', f"repos/{REPOSITORY}/actions/artifacts/{candidate['artifactId']}/zip"],
                       check=True, stdout=stream)
        stream.seek(0)
        digest = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
        if candidate['artifactDigest'] != 'sha256:' + digest.hexdigest():
            raise RuntimeError('PR artifact digest mismatch')
        with zipfile.ZipFile(stream) as archive:
            for name in ('manifest.json', 'result.json'):
                path = 'container-release/' + name
                if archive.namelist().count(path) != 1 or archive.getinfo(path).file_size > 1024 * 1024:
                    raise RuntimeError('Malformed PR evidence archive')
                (directory / name).write_bytes(archive.read(path))


def validate_evidence(manifest, evidence, manifest_sha, candidate):
    validate_test_evidence(manifest, evidence, manifest_sha, candidate['runId'], candidate['runAttempt'])
    if (manifest['commit'] != candidate['commit']
            or manifest['releaseId'] != f"v0.3.{candidate['prNumber']}"):
        raise RuntimeError('Tested commit or release does not belong to the merged PR')


def validate_promotion(published, tested, evidence, tested_sha, metadata):
    validate_test_evidence(tested, evidence, tested_sha, metadata.get('runId'), metadata.get('runAttempt'))
    if published.get('testedManifestSha256') != tested_sha:
        raise RuntimeError('Published manifest does not bind the tested manifest')
    for key in ('releaseId', 'commit', 'composeSha256', 'dependencyBaselineSha256',
                'migrations', 'referenceSeed', 'rollbackCompatibility'):
        if published.get(key) != tested.get(key):
            raise RuntimeError('Publication changed tested release identity: ' + key)
    if any(published['images'][name]['id'] != tested['images'][name]['id'] for name in ('core', 'repair', 'web')):
        raise RuntimeError('Published images differ from the tested images')
    run_url = f'https://github.com/{REPOSITORY}/actions/runs/{metadata.get("runId")}'
    if published.get('githubRun') != run_url or metadata.get('workflow') != run_url:
        raise RuntimeError('Release workflow identity mismatch')


def publish(args):
    main = main_identity(os.environ)
    check_main(main)
    event = json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text())
    tree = subprocess.check_output(['git', 'rev-parse', 'HEAD^{tree}'], cwd=ROOT, text=True).strip()
    candidate = resolve_pr(main, event['before'], tree)
    print(f"Promoting PR #{candidate['prNumber']} from run {candidate['runId']} "
          f"attempt {candidate['runAttempt']} with tree {tree}")
    with tempfile.TemporaryDirectory() as temp:
        directory = Path(temp)
        download_evidence(candidate, directory)
        publish_candidate(directory / 'manifest.json', directory / 'result.json', args.output, candidate)


def publish_candidate(manifest_path, evidence_path, output, candidate):
    ops = ops_module()
    manifest = ops.verify_manifest(manifest_path)
    evidence = json.loads(evidence_path.read_text())
    validate_evidence(manifest, evidence, sha(manifest_path), candidate)
    verify_image_labels(manifest)
    tag = manifest['releaseId']
    public_repository()
    if (api('repos/' + REPOSITORY + '/releases/tags/' + tag, missing=True) is not None
            or api('repos/' + REPOSITORY + '/git/ref/tags/' + tag, missing=True) is not None):
        raise RuntimeError('Release already exists; never replace a published release automatically')
    for name in manifest['images']:
        package = package_private(name, missing=True)
        if package:
            versions = json.loads(subprocess.check_output(['gh', 'api', '--paginate', '--slurp',
                f'users/Monthlyaway/packages/container/campus-study-room-{name}/versions?per_page=100'], text=True))
            if any(tag in version.get('metadata', {}).get('container', {}).get('tags', [])
                   for page in versions for version in page):
                raise RuntimeError('Immutable package tag already exists: ' + name + ':' + tag)
    output = output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    published = {**manifest, 'images': {}, 'transport': 'ghcr-digest',
                 'githubRun': f'https://github.com/{REPOSITORY}/actions/runs/{candidate["runId"]}',
                 'mainCommit': candidate['mainCommit'], 'tree': candidate['tree'],
                 'testedManifestSha256': sha(manifest_path)}
    with registry_login() as docker_env:
        for name, info in manifest['images'].items():
            ref = REGISTRY + name + ':' + tag
            run(['docker', 'tag', info['id'], ref], env=docker_env)
            run(['docker', 'push', ref], env=docker_env)
            digests = json.loads(subprocess.check_output(['docker', 'image', 'inspect', '--format',
                                 '{{json .RepoDigests}}', ref], env=docker_env, text=True))
            candidates = [value for value in digests if re.fullmatch(re.escape(REGISTRY + name) + r'@sha256:[0-9a-f]{64}', value)]
            if len(candidates) != 1:
                raise RuntimeError('Registry did not provide one immutable digest: ' + name)
            run(['docker', 'pull', candidates[0]], env=docker_env)
            if ops.image_id(candidates[0]) != info['id']:
                raise RuntimeError('Published image differs from the tested image: ' + name)
            package_private(name)
            published['images'][name] = {'ref': candidates[0], 'id': info['id']}
        baseline = json.loads((ROOT / 'docs/dependency-baseline.json').read_text())
        published['runtimeImages'] = {name: {'ref': baseline['images'][name], 'id': ops.image_id(baseline['images'][name])}
                                      for name in ('postgres', 'mailpit')}
    write_json(output / 'manifest.json', published)
    ops.verify_manifest(output / 'manifest.json')
    shutil.copy2(evidence_path, output / 'container-test.json')
    shutil.copy2(manifest_path, output / 'tested-manifest.json')
    source = output / 'source.tar.gz'
    run(['git', 'archive', '--format=tar.gz', '--output', source, candidate['mainCommit']], cwd=ROOT)
    metadata = {**candidate, 'formatVersion': 2, 'repository': REPOSITORY, 'releaseId': tag,
                'workflow': published['githubRun'], 'publishRunId': os.environ['GITHUB_RUN_ID'],
                'manifestSha256': sha(output / 'manifest.json'), 'sourceSha256': sha(source),
                'verification': 'same tested image IDs pulled again through GHCR digest references'}
    write_json(output / 'build.json', metadata)
    assets = sorted(output.iterdir())
    (output / 'SHA256SUMS').write_text(''.join(f'{sha(path)}  {path.name}\n' for path in assets))
    notes = output / 'release-notes.md'
    notes.write_text(f'Production delivery of main `{candidate["mainCommit"]}`, tested in #{candidate["prNumber"]} at `{manifest["commit"]}`.\n\n'
                     f'The three private GHCR images were built and tested on codex-lb, then published without rebuilding. '
                     f'Use `manifest.json` for immutable image digests and `SHA256SUMS` for release assets.\n\n'
                     f'[CI and browser verification]({published["githubRun"]}).\n')
    check_main(candidate['mainCommit'])
    run(['gh', 'api', '--method', 'POST', f'repos/{REPOSITORY}/git/refs',
         '-f', 'ref=refs/tags/' + tag, '-f', 'sha=' + candidate['mainCommit']], stdout=subprocess.DEVNULL)
    run(['gh', 'release', 'create', tag, '--repo', REPOSITORY, '--verify-tag', '--draft',
         '--title', 'Campus Study Room ' + tag, '--notes-file', notes,
         *assets, output / 'SHA256SUMS'])
    run(['gh', 'release', 'edit', tag, '--repo', REPOSITORY, '--draft=false'])
    print('Published public release: https://github.com/' + REPOSITORY + '/releases/tag/' + tag)


def extract_source(archive, destination):
    destination.mkdir(parents=True, exist_ok=False)
    with tarfile.open(archive, 'r:gz') as source:
        for member in source.getmembers():
            name = Path(member.name)
            if name.is_absolute() or '..' in name.parts or not (member.isdir() or member.isfile()):
                raise RuntimeError('Unsafe release source archive member')
            target = destination / name
            if member.isdir():
                target.mkdir(parents=True, exist_ok=True)
                target.chmod(member.mode & 0o777)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                with source.extractfile(member) as stream, target.open('xb') as output:
                    shutil.copyfileobj(stream, output)
                target.chmod(member.mode & 0o777)


def verify_source(archive, destination):
    """Revalidate every archived path before reusing a mounted source directory.

    Generated caches outside the archive may remain. The deployment module is
    compiled from source bytes explicitly, so those caches cannot replace it.
    """
    if destination.is_symlink() or not destination.is_dir():
        raise RuntimeError('Release source must be a real directory')
    with tarfile.open(archive, 'r:gz') as source:
        for member in source.getmembers():
            name = Path(member.name)
            if name.is_absolute() or '..' in name.parts or not (member.isdir() or member.isfile()):
                raise RuntimeError('Unsafe release source archive member')
            target = destination
            for component in name.parts:
                target = target / component
                if target.is_symlink():
                    raise RuntimeError('Release source contains a symlink: ' + member.name)
            try:
                actual = target.lstat()
            except FileNotFoundError as error:
                raise RuntimeError('Release source is missing an archived path: ' + member.name) from error
            expected_type = stat.S_ISDIR if member.isdir() else stat.S_ISREG
            if not expected_type(actual.st_mode) or stat.S_IMODE(actual.st_mode) != member.mode & 0o777:
                raise RuntimeError('Release source type or mode changed: ' + member.name)
            if member.isfile():
                digest = hashlib.sha256()
                with source.extractfile(member) as stream:
                    for block in iter(lambda: stream.read(1024 * 1024), b''):
                        digest.update(block)
                if actual.st_size != member.size or sha(target) != digest.hexdigest():
                    raise RuntimeError('Release source contents changed: ' + member.name)


def deploy(args):
    main = main_identity(os.environ)
    check_main(main)
    public_repository()
    bundle = args.bundle.resolve()
    manifest = json.loads((bundle / 'manifest.json').read_text())
    ops_module().validate_manifest_fields(manifest)
    tag = manifest['releaseId']
    if not re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?', tag):
        raise RuntimeError('Production deployment requires a versioned release')
    sums = {}
    for line in (bundle / 'SHA256SUMS').read_text().splitlines():
        match = re.fullmatch(r'([0-9a-f]{64})  ([A-Za-z0-9._-]+)', line)
        if not match or match[2] in sums:
            raise RuntimeError('Invalid release checksums')
        sums[match[2]] = match[1]
    if not {'manifest.json', 'source.tar.gz', 'build.json', 'container-test.json', 'tested-manifest.json'} <= sums.keys():
        raise RuntimeError('Release bundle is incomplete')
    for name, expected in sums.items():
        if sha(bundle / name) != expected:
            raise RuntimeError('Release asset checksum mismatch: ' + name)
    metadata = json.loads((bundle / 'build.json').read_text())
    tree = subprocess.check_output(['git', 'rev-parse', 'HEAD^{tree}'], cwd=ROOT, text=True).strip()
    if (metadata.get('mainCommit') != main or manifest.get('mainCommit') != main
            or metadata.get('tree') != tree or manifest.get('tree') != tree
            or metadata.get('publishRunId') != os.environ['GITHUB_RUN_ID']
            or api(f"repos/{REPOSITORY}/git/commits/{manifest['commit']}")['tree']['sha'] != tree):
        raise RuntimeError('Published release does not match this PR and main source tree')
    if (metadata.get('repository') != REPOSITORY or metadata.get('commit') != manifest['commit']
            or metadata.get('releaseId') != tag or metadata.get('manifestSha256') != sums['manifest.json']
            or metadata.get('sourceSha256') != sums['source.tar.gz']):
        raise RuntimeError('Release metadata identity mismatch')
    tested = json.loads((bundle / 'tested-manifest.json').read_text())
    ops_module().validate_manifest_fields(tested)
    validate_promotion(manifest, tested, json.loads((bundle / 'container-test.json').read_text()),
                       sums['tested-manifest.json'], metadata)
    for name, info in manifest['images'].items():
        if not re.fullmatch(re.escape(REGISTRY + name) + r'@sha256:[0-9a-f]{64}', info['ref']):
            raise RuntimeError('Production requires fixed GHCR digest references')
        package_private(name)
    release = api('repos/' + REPOSITORY + '/releases/tags/' + tag)
    if release.get('draft') or release.get('prerelease'):
        raise RuntimeError('Production requires a published stable release')
    if api('repos/' + REPOSITORY + '/commits/' + tag).get('sha') != main:
        raise RuntimeError('Release tag does not identify the merged commit')
    # Bind the local bundle to GitHub's uploaded asset digests; adjacent local
    # checksum files alone do not establish which release produced the bundle.
    assets = {asset['name']: asset.get('digest') for asset in release.get('assets', [])}
    for name, expected in {**sums, 'SHA256SUMS': sha(bundle / 'SHA256SUMS')}.items():
        if assets.get(name) != 'sha256:' + expected:
            raise RuntimeError('Bundle differs from the published GitHub release asset: ' + name)
    destination = RELEASES / tag
    source = destination / 'source'
    destination.mkdir(parents=True, exist_ok=True, mode=0o700)
    if source.exists():
        # Retrying a failed deploy must not overwrite files mounted by live services.
        marker = destination / 'source.sha256'
        if not marker.exists() or marker.read_text().strip() != sums['source.tar.gz']:
            raise RuntimeError('Existing deployment source does not match this release')
    else:
        extract_source(bundle / 'source.tar.gz', source)
        (destination / 'source.sha256').write_text(sums['source.tar.gz'] + '\n')
    verify_source(bundle / 'source.tar.gz', source)
    deployed_manifest = destination / 'manifest.json'
    if deployed_manifest.exists() and sha(deployed_manifest) != sums['manifest.json']:
        raise RuntimeError('Refusing to overwrite an existing release manifest')
    shutil.copy2(bundle / 'manifest.json', deployed_manifest)
    ops = ops_module(source)
    with registry_login() as docker_env:
        for info in {**manifest['runtimeImages'], **manifest['images']}.values():
            run(['docker', 'pull', info['ref']], env=docker_env)
            if ops.image_id(info['ref']) != info['id']:
                raise RuntimeError('Downloaded release image identity mismatch')
        verify_image_labels(manifest)
    if not (PRODUCTION_STATE / 'compose.env').exists():
        raise RuntimeError('Initialize and configure the production state before deployment')
    os.environ['STUDYROOM_STATE_DIR'] = str(PRODUCTION_STATE)
    check_main(main)
    ops.deploy('prod', deployed_manifest,
               runtime_images={name.upper() + '_IMAGE': info['ref'] for name, info in manifest['runtimeImages'].items()})
    ops.verify_running_release('prod', manifest)
    print('Production deployed from stable source: ' + str(source))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    publishing = commands.add_parser('publish')
    publishing.add_argument('--output', type=Path, default=ROOT / 'output/github-release')
    deploying = commands.add_parser('deploy')
    deploying.add_argument('bundle', type=Path)
    args = parser.parse_args()
    (publish if args.command == 'publish' else deploy)(args)


if __name__ == '__main__':
    main()
