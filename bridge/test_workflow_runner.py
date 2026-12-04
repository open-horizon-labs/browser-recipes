import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from workflow_runner import run_preset


class WorkflowInvocation(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.preset = Path(self.directory.name) / 'example.json'
        self.preset.write_text(json.dumps(dict(workflow='example', profile='work', agentSteps={'draft':'test'})))
        self.enter_patches = [patch.dict(os.environ, XDG_STATE_HOME=self.directory.name),
                              patch('workflow_runner.select_profile', side_effect=lambda profile: profile)]
        for item in self.enter_patches:
            item.start()
            self.addCleanup(item.stop)
        self.action = 'auth'
        self.ready = False
        self.starts = []
        self.commands = []

    def invoke(self, cmd, raw, profile):
        args = json.loads(raw)
        self.commands.append(cmd)
        run_id = args['runId']
        run = dict(runId=run_id, status='waiting', pending=dict(id='action-'+self.action, tag=self.action, stepId='draft'))
        if self.action == 'done':
            run = dict(runId=run_id,status='completed',result={'ok':True})
        elif self.action == 'agent':
            run['context'] = {'instruction':'Generate JSON.'}
        if cmd == 'runs.start':
            self.starts.append(run_id)
        if cmd == 'runs.checkConnection' and self.ready:
            self.action = 'agent'
            run.pop('pending')
        if cmd == 'runs.agentReview':
            run = dict(attachments=[], inputs={})
        if cmd == 'runs.agent':
            run = dict(text='{"ok":true}')
        if cmd == 'runs.resume':
            self.assertEqual(args['answer'], {'value':{'ok':True}})
            self.action = 'done'
        return dict(result=run)

    def run_job(self, **options):
        return run_preset('example', self.preset, None, self.invoke, **options)

    def test_resume_same_run_after_login_and_rate_limit_completed_jobs(self):
        first = self.run_job()
        self.assertEqual(first, self.run_job())
        self.assertEqual(self.commands.count('runs.notify'),1)
        self.ready = True
        result = self.run_job()
        self.assertEqual(result['runId'],first['runId'])
        self.assertEqual(result['result'], {'ok':True})
        self.assertEqual(len(set(self.starts)),1)
        self.assertEqual(self.run_job(if_due=True)['status'],'up-to-date')
        self.assertEqual(self.commands.count('runs.agent'),1)

    def test_uncertain_write_waits_even_with_model_opt_in(self):
        self.action = 'uncertain-write'
        self.assertEqual(self.run_job()['pending'],'uncertain-write')
        self.assertNotIn('runs.resume',self.commands)
        self.assertNotIn('runs.agent',self.commands)


    def test_focus_and_resume_without_desktop_notifications(self):
        config = json.loads(self.preset.read_text())
        config.update(focusOnAttention=True, notify=False)
        self.preset.write_text(json.dumps(config))
        def invoke(cmd, raw, profile):
            response = self.invoke(cmd, raw, profile)
            pending = response['result'].get('pending')
            if pending:
                pending['reviewUrl'] = 'chrome-extension://example/runs.html#' + json.loads(raw)['runId']
            return response
        for _ in range(2):
            run_preset('example', self.preset, None, invoke)
        self.assertEqual(self.commands.count('runs.focus'), 1)
        self.assertNotIn('runs.notify', self.commands)
        self.ready = True
        self.assertEqual(run_preset('example', self.preset, None, invoke)['status'], 'completed')
