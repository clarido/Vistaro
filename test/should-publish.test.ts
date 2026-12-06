/**
 * The npm release decision (scripts/should-publish.mjs) and its wiring in the release job.
 * JF's rule, 2026-12-06: npm follows main. A green push to main whose package.json carries a
 * version newer than npm's publishes it; a push that keeps the version publishes nothing; the v* tag
 * path (`npm run release`) keeps working and is never published twice.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
// @ts-ignore -- a plain .mjs script with no type declarations: CI runs it before installing anything
import { decide } from '../scripts/should-publish.mjs';

const MAIN = 'refs/heads/main';

test('a push to main publishes a version newer than npm, and nothing else', () => {
    assert.deepEqual(decide({ ref: MAIN, version: '3.2.0', published: '3.1.2', tagExists: false }).publish, true, 'a bumped minor publishes');
    assert.equal(decide({ ref: MAIN, version: '3.1.3', published: '3.1.2', tagExists: false }).publish, true, 'a bumped patch publishes');
    assert.equal(decide({ ref: MAIN, version: '4.0.0', published: '3.9.9', tagExists: false }).publish, true, 'a major publishes');
    assert.equal(decide({ ref: MAIN, version: '3.10.0', published: '3.9.0', tagExists: false }).publish, true, 'versions compare as numbers, not strings');
    assert.equal(decide({ ref: MAIN, version: '1.0.0', published: null, tagExists: false }).publish, true, 'a package never published publishes');

    const same = decide({ ref: MAIN, version: '3.1.2', published: '3.1.2', tagExists: false });
    assert.equal(same.publish, false, 'a website or docs push keeps the version and publishes nothing');
    assert.ok(!same.error, 'and that is not an error');
    assert.equal(decide({ ref: MAIN, version: '3.1.1', published: '3.1.2', tagExists: false }).publish, false, 'an older version never publishes');
    assert.equal(decide({ ref: MAIN, version: '3.9.0', published: '3.10.0', tagExists: false }).publish, false, '3.9 is older than 3.10');
});

test("main leaves a tagged version to the tag's own run: npm run release never publishes twice", () => {
    const v = decide({ ref: MAIN, version: '3.2.0', published: '3.1.2', tagExists: true });
    assert.equal(v.publish, false);
    assert.match(v.reason, /v3\.2\.0 is already tagged/);
});

test('a v* tag publishes its version and must match package.json; other branches never publish', () => {
    assert.equal(decide({ ref: 'refs/tags/v3.2.0', version: '3.2.0', published: null, tagExists: true }).publish, true);
    const off = decide({ ref: 'refs/tags/v3.2.1', version: '3.2.0', published: null, tagExists: true });
    assert.equal(off.publish, false);
    assert.match(off.error || '', /tag v3\.2\.1 does not match package\.json version 3\.2\.0/, 'a mismatched tag fails the job by name');
    assert.equal(decide({ ref: 'refs/heads/feature', version: '9.0.0', published: '3.1.2', tagExists: false }).publish, false, 'a branch push never publishes');
    assert.match(decide({ ref: MAIN, version: '3.2', published: '3.1.2', tagExists: false }).error || '', /not major\.minor\.patch/);
});

test('the release job runs on main and tags, waits for the suite, and gates every publish step on the decision', () => {
    const yml = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'test.yml'), 'utf8');
    const start = yml.indexOf('\n  release:\n');
    assert.ok(start >= 0, 'the release job exists');
    const next = yml.slice(start + 1).search(/\n {2}[a-z][\w-]*:\n/);
    const job = next < 0 ? yml.slice(start) : yml.slice(start, start + 1 + next);

    assert.match(job, /\n {4}needs: test\n/, 'it waits for the suite: a red build can never publish');
    const cond = /\n {4}if: (.*)\n/.exec(job)?.[1] || '';
    assert.ok(cond.includes("startsWith(github.ref, 'refs/tags/v')"), `tags still release (if: ${cond})`);
    assert.ok(cond.includes("github.ref == 'refs/heads/main'"), `main pushes reach the decision (if: ${cond})`);
    assert.ok(cond.includes("github.event_name == 'push'"), 'only pushes, never pull requests');
    assert.match(job, /\n {6}contents: write/, 'the job may push the tag it leaves behind');
    assert.match(job, /id: decide\n\s+run: node scripts\/should-publish\.mjs\n/, 'the decision runs before anything is installed');

    // Every step after the decision is gated on it, so a same-version main push installs and publishes nothing.
    const steps = job.slice(job.indexOf('id: decide')).split(/\n {6}- /).slice(1);
    assert.ok(steps.length >= 3, 'install, publish and tag follow the decision');
    for (const s of steps) assert.match(s, /\n {8}if: steps\.decide\.outputs\.publish == 'true'/, `gated on the decision: ${s.split('\n')[0]}`);
    const publish = steps.find(s => /run: npm publish/.test(s));
    assert.ok(publish, 'the job publishes');
    const tag = steps.find(s => /git push origin/.test(s));
    assert.ok(tag && tag.includes("github.ref == 'refs/heads/main'"), 'only a main publish creates the tag (a tag run already has one)');
    assert.ok(steps.indexOf(tag!) > steps.indexOf(publish!), 'the tag follows a successful publish, never precedes it');
});
