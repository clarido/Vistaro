#!/usr/bin/env node
/**
 * Does this CI push publish to npm? Run by the release job of .github/workflows/test.yml, after the
 * test job passed, and before anything is installed (plain Node, no dependencies).
 *
 * - A v* tag publishes its version, and must match package.json (the `npm run release` path).
 * - A push to main publishes when package.json carries a version newer than npm's, so bumping the
 *   version in a commit is the whole release: once the suite is green, npm gets it and the job tags
 *   it. A push that keeps the version (website, docs, tests) publishes nothing.
 * - Main never publishes a version whose v* tag already exists: `npm run release` pushes main and
 *   the tag together, and the tag's own run is the one that publishes it -- two runs must not race
 *   to publish one version.
 *
 * Writes `publish=true|false` and `version=<x.y.z>` to $GITHUB_OUTPUT and says why on stdout.
 */
import { execFileSync } from 'child_process';
import { appendFileSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';

/** npm view and git ls-remote reach the network; a hung one must fail the job, not stall it. */
const NET_TIMEOUT_MS = 60_000;

function parse(v) {
    const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(v || ''));
    return m ? m.slice(1).map(Number) : null;
}

function isNewer(a, b) {
    for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
    return false;
}

/**
 * The decision, pure. `published` is npm's current version (null when the package was never
 * published); `tagExists` says whether v<version> is already on the remote.
 * @returns {{ publish: boolean, error?: string, reason: string }}
 */
export function decide({ ref, version, published, tagExists }) {
    const v = parse(version);
    if (!v) return { publish: false, error: `package.json version ${JSON.stringify(version)} is not major.minor.patch`, reason: '' };
    if (ref.startsWith('refs/tags/')) {
        const tag = ref.slice('refs/tags/'.length);
        if (tag !== `v${version}`) return { publish: false, error: `tag ${tag} does not match package.json version ${version}`, reason: '' };
        return { publish: true, reason: `tag ${tag} publishes ${version}` };
    }
    if (ref !== 'refs/heads/main') return { publish: false, reason: `${ref} is not main or a v* tag` };
    const p = published === null ? null : parse(published);
    if (published !== null && !p) return { publish: false, error: `npm reports an unreadable version ${JSON.stringify(published)}`, reason: '' };
    if (p && !isNewer(v, p)) return { publish: false, reason: `package.json ${version} is not newer than npm's ${published}: nothing to publish` };
    if (tagExists) return { publish: false, reason: `v${version} is already tagged: that tag's own run publishes it` };
    return { publish: true, reason: `package.json ${version} is newer than npm's ${published ?? '(none)'}` };
}

function npmVersion(name) {
    try {
        return execFileSync('npm', ['view', name, 'version'], { encoding: 'utf8', timeout: NET_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] }).trim() || null;
    } catch (e) {
        // Never published is a legitimate state; anything else (network, registry) must stop the job.
        if (/E404|404 Not Found/.test(String(e.stderr || ''))) return null;
        throw e;
    }
}

function remoteTagExists(tag) {
    const out = execFileSync('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`], { encoding: 'utf8', timeout: NET_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'] });
    return out.trim().length > 0;
}

function main() {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    const ref = process.env.GITHUB_REF || '';
    const onMain = ref === 'refs/heads/main';
    const verdict = decide({
        ref,
        version: pkg.version,
        published: onMain ? npmVersion(pkg.name) : null,
        tagExists: onMain ? remoteTagExists(`v${pkg.version}`) : false,
    });
    if (verdict.error) {
        console.error(`::error::${verdict.error}`);
        process.exit(1);
    }
    console.log(`${verdict.publish ? 'publish' : 'skip'}: ${verdict.reason}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `publish=${verdict.publish}\nversion=${pkg.version}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
