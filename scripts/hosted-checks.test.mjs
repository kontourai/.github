import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Evaluator, Lexer, Parser, data } from '@actions/expressions';
import { parse } from 'yaml';

for (const [file, id] of [['docs-gate', 'docs-gate'], ['version-set-drift', 'drift']]) {
  test(file + ' opts into slim with a standard hosted override', () => {
    const path = new URL('../.github/workflows/' + file + '.yml', import.meta.url);
    const workflow = parse(readFileSync(path, 'utf8'));
    const input = workflow.on.workflow_call.inputs.slim;
    assert.equal(input.type, 'boolean');
    assert.equal(input.default, false);
    assert.deepEqual(workflow.permissions, { contents: 'read' });
    const job = workflow.jobs[id];
    assert.equal(job['timeout-minutes'], 10);
    const expression = job['runs-on'].match(/^\$\{\{(.*)\}\}$/)[1];
    const tree = new Parser(new Lexer(expression).lex().tokens, ['inputs', 'vars'], []).parse();
    function select(slim = input.default, override) {
      const context = { inputs: { slim }, vars: { KONTOUR_CI_STANDARD: override } };
      return new Evaluator(tree, JSON.parse(JSON.stringify(context), data.reviver)).evaluate().coerceString();
    }
    assert.equal(select(), 'ubuntu-latest');
    assert.equal(select(true), 'ubuntu-slim');
    assert.equal(select(true, 'TRUE'), 'ubuntu-latest');
    assert.equal(select(false, 'ubuntu-slim'), 'ubuntu-latest');
    assert.equal(select(true, 'self-hosted'), 'ubuntu-slim');
    for (const step of job.steps) {
      if (step.uses?.startsWith('actions/checkout@')) assert.equal(step.with['persist-credentials'], false);
      if (step.run) assert.doesNotMatch(step.run, /\b(?:sudo|docker|apt-get)\b/);
    }
  });
}
