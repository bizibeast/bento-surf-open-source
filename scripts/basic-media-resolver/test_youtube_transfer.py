"""Offline regressions for interrupted and throttled YouTube CDN transfers."""
import importlib.util
import io
from pathlib import Path
import time
import unittest
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError

spec = importlib.util.spec_from_file_location('youtube_media_service', Path(__file__).with_name('service.py'))
service = importlib.util.module_from_spec(spec)
spec.loader.exec_module(service)
URL = 'https://rr1.example.googlevideo.com/videoplayback?id=fixture'


class Response(io.BytesIO):
    def __init__(self, body, start=0, last=3, size=8, status=206, headers=None):
        super().__init__(body)
        self.status = status
        self.headers = headers if headers is not None else {
            'Content-Range': f'bytes {start}-{last}/{size}',
            'Content-Length': str(last - start + 1),
        }

    def geturl(self):
        return URL


class YouTubeTransferTests(unittest.TestCase):
    def run_download(self, responses, remaining=100, deadline=None):
        opener = MagicMock()
        opener.open.side_effect = responses
        output = io.BytesIO()
        self.opener = opener
        self.output = output
        with patch.object(service, 'build_opener', return_value=opener), patch.object(service, 'YOUTUBE_CHUNK_BYTES', 4):
            size = service.download_media('youtube', {
                'url': URL,
                'headers': {'User-Agent': 'fixture', 'Cookie': 'never-send', 'Authorization': 'never-send'},
            }, output, remaining, time.monotonic() + 30 if deadline is None else deadline)
        return size, output.getvalue()

    def ranges(self):
        return [call.args[0].get_header('Range') for call in self.opener.open.call_args_list]

    def test_downloads_consecutive_bounded_ranges_without_account_credentials(self):
        result = self.run_download([Response(b'abcd'), Response(b'efgh', 4, 7)])
        self.assertEqual(result, (8, b'abcdefgh'))
        self.assertEqual(self.ranges(), ['bytes=0-3', 'bytes=4-7'])
        for call in self.opener.open.call_args_list:
            headers = dict(call.args[0].header_items())
            self.assertNotIn('Cookie', headers)
            self.assertNotIn('Authorization', headers)
            self.assertEqual(headers['Accept-encoding'], 'identity')

    def test_resumes_truncated_response_without_duplicate_or_missing_bytes(self):
        result = self.run_download([
            Response(b'ab'), Response(b'cdef', 2, 5), Response(b'gh', 6, 7),
        ])
        self.assertEqual(result, (8, b'abcdefgh'))
        self.assertEqual(self.ranges(), ['bytes=0-3', 'bytes=2-5', 'bytes=6-7'])

    def test_resumes_after_socket_timeout(self):
        result = self.run_download([
            Response(b'abcd'), TimeoutError('temporary stall'), Response(b'efgh', 4, 7),
        ])
        self.assertEqual(result, (8, b'abcdefgh'))
        self.assertEqual(self.ranges(), ['bytes=0-3', 'bytes=4-7', 'bytes=4-7'])

    def test_retries_are_bounded_for_the_entire_file(self):
        with self.assertRaises(service.Failure):
            self.run_download([TimeoutError()] * 5)
        self.assertEqual(self.opener.open.call_count, 3)
        self.assertEqual(self.output.getvalue(), b'')

    def test_partial_file_is_never_returned_as_a_completed_download(self):
        with self.assertRaises(service.Failure):
            self.run_download([
                Response(b'ab', status=200, headers={'Content-Length': '8'}),
                Response(b'', 2, 5), Response(b'', 2, 5),
            ])
        self.assertEqual(self.opener.open.call_count, 3)

    def test_resumes_a_truncated_initial_full_response(self):
        result = self.run_download([
            Response(b'ab', status=200, headers={'Content-Length': '8'}),
            Response(b'cdef', 2, 5), Response(b'gh', 6, 7),
        ])
        self.assertEqual(result, (8, b'abcdefgh'))

    def test_accepts_complete_initial_response_when_server_ignores_range(self):
        self.assertEqual(self.run_download([
            Response(b'abcdefgh', status=200, headers={'Content-Length': '8'}),
        ]), (8, b'abcdefgh'))

    def test_does_not_append_a_full_response_to_a_partial_file(self):
        with self.assertRaises(service.Failure):
            self.run_download([
                Response(b'ab'),
                Response(b'abcdefgh', status=200, headers={'Content-Length': '8'}),
            ])
        self.assertEqual(self.output.getvalue(), b'ab')

    def test_rejects_mismatched_or_oversized_ranges_before_writing(self):
        for response in [
            Response(b'bad!', 1, 4),
            Response(b'bad!', 0, 5),
            Response(b'bad!', 0, 3, 101),
            Response(b'bad!', headers={'Content-Range': 'bytes 0-3/*'}),
            Response(b'bad!', headers={'Content-Range': 'bytes 0-3/8', 'Content-Length': '3'}),
            Response(b'bad!', headers={'Content-Range': 'bytes 0-3/8', 'Content-Encoding': 'gzip'}),
        ]:
            with self.subTest(headers=response.headers), self.assertRaises(service.Failure):
                self.run_download([response])
            self.assertEqual(self.output.getvalue(), b'')
            self.assertEqual(self.opener.open.call_count, 1)

    def test_rejects_a_changed_file_length_during_resume(self):
        with self.assertRaises(service.Failure):
            self.run_download([Response(b'abcd'), Response(b'efgh', 4, 7, 9)])
        self.assertEqual(self.output.getvalue(), b'abcd')

    def test_rejects_declared_size_over_remaining_aggregate_budget(self):
        with self.assertRaises(service.Failure) as error:
            self.run_download([Response(b'abcd')], remaining=7)
        self.assertEqual(error.exception.code, 'error.api.content.too_large')
        self.assertEqual(self.output.getvalue(), b'')

    def test_expired_deadline_does_not_start_another_request(self):
        with self.assertRaises(service.Failure):
            self.run_download([], deadline=time.monotonic() - 1)
        self.opener.open.assert_not_called()

    def test_does_not_retry_expired_private_or_rate_limited_urls(self):
        for status in [401, 403, 404, 429]:
            with self.subTest(status=status), self.assertRaises(service.Failure):
                self.run_download([HTTPError(URL, status, 'rejected', {}, None)])
            self.assertEqual(self.opener.open.call_count, 1)

    def test_transient_server_error_can_resume(self):
        self.assertEqual(self.run_download([
            HTTPError(URL, 503, 'temporary', {}, None),
            Response(b'abcd'), Response(b'efgh', 4, 7),
        ]), (8, b'abcdefgh'))

    def test_rejects_unsafe_redirect_targets(self):
        response = Response(b'abcd')
        response.geturl = lambda: 'https://127.0.0.1/private'
        with self.assertRaises(service.Failure):
            self.run_download([response])
        self.assertEqual(self.output.getvalue(), b'')
        with self.assertRaises(service.Failure):
            service.SafeRedirect('youtube').redirect_request(None, None, 302, '', {}, 'https://example.com/private')


if __name__ == '__main__':
    unittest.main()
