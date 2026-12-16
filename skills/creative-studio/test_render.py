"""Local renderer boundaries; no network or paid providers. Run with unittest."""
import copy
import json
import pathlib
import tempfile
import unittest
from unittest.mock import patch
import render

class RendererBoundaryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.tmp.name)
        self.source = self.root / 'source.mp4'
        self.source.write_bytes(b'fixture')
        self.doc = {
            'schemaVersion': 1, 'kind': 'video',
            'style': {'background': '#f7f4ed', 'foreground': '#17213a', 'typography': 'editorial'},
            'clips': [{'start': 0, 'end': 3}], 'captions': [], 'format': 'portrait', 'muted': False,
        }
        self.probe = patch.object(render.subprocess, 'check_output', return_value=json.dumps({
            'format': {'duration': '600'},
            'streams': [{'codec_type': 'video', 'width': 320, 'height': 240}, {'codec_type': 'audio'}],
        }).encode())
        self.probe.start()
        self.runner = patch.object(render, 'run')
        self.run_mock = self.runner.start()

    def tearDown(self):
        self.runner.stop()
        self.probe.stop()
        self.tmp.cleanup()

    def reject(self, changes):
        doc = {**copy.deepcopy(self.doc), **changes}
        with self.assertRaises(ValueError):
            render.render({'project': {'id': 'test', 'revision': 1, 'document': doc}}, self.source, self.root / 'out')
        self.run_mock.assert_not_called()

    def test_rejects_unbounded_or_invalid_source_cuts(self):
        for cuts in [[], [{'start': 0, 'end': 301}], [{'start': -1, 'end': 2}], [{'start': 0, 'end': float('nan')}], [{'start': 599, 'end': 601}], [{'start': 0, 'end': 1}] * 25]:
            with self.subTest(cuts=cuts): self.reject({'clips': cuts})

    def test_rejects_invalid_caption_timing(self):
        for captions in [[{'start': 0, 'end': 4, 'text': 'Outside'}], [{'start': 0, 'end': 2, 'text': 'One'}, {'start': 1, 'end': 3, 'text': 'Overlap'}]]:
            with self.subTest(captions=captions): self.reject({'captions': captions})

    def test_rejects_filter_arguments_in_style_or_format(self):
        self.reject({'style': {**self.doc['style'], 'foreground': 'white;movie=https://bad.test'}})
        self.reject({'format': 'portrait;arbitrary'})
        self.reject({'muted': 'false'})

    def test_never_overwrites_an_existing_export(self):
        output = self.root / 'out'
        output.mkdir()
        original = output / 'video.mp4'
        original.write_bytes(b'keep this')
        self.reject({})
        self.assertEqual(original.read_bytes(), b'keep this')

if __name__ == '__main__':
    unittest.main()
