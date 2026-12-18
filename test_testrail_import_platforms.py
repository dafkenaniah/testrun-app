import io
import json
import sys
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock


BASE_DIR = Path(__file__).resolve().parent / "Base"
sys.path.insert(0, str(BASE_DIR))

import testrail_import  # noqa: E402


class Ns2PlatformTests(unittest.TestCase):
    def test_switch_only_option_resolves_to_nsw_filter(self):
        self.assertEqual(
            testrail_import.resolve_run_platform_filter({"nswRunsOnly": True}),
            "NSW",
        )
        self.assertEqual(
            testrail_import.resolve_run_platform_filter(
                {
                    "nswRunsOnly": True,
                    "ps5RunsOnly": True,
                    "xboxNswFallbackRuns": True,
                }
            ),
            "NSW",
        )

    def test_ns2_is_a_nintendo_switch_platform(self):
        self.assertTrue(testrail_import.platform_text_has_nsw("NS2"))
        self.assertEqual(
            testrail_import.select_priority_run_platforms("NS2", ["NSW"]),
            (["NSW"], "NSW"),
        )

    @mock.patch.object(testrail_import, "api_request")
    def test_ns2_gets_the_nintendo_switch_component_tag(self, api_request):
        api_request.return_value = {"id": 101}
        config = {
            "url": "https://testrail.invalid/",
            "username": "user",
            "password": "password",
            "projectId": 1,
        }

        with redirect_stdout(io.StringIO()):
            result = testrail_import.create_test_case(
                config,
                10,
                {"title": "NS2 bug", "platforms": "NS2"},
                {"nintendo switch": "124"},
            )

        self.assertEqual(result, {"id": 101})
        payload = api_request.call_args.args[-1]
        self.assertEqual(payload["custom_comptags"], ["124"])

    @mock.patch.object(testrail_import, "add_run_to_plan")
    def test_ns2_case_is_added_to_priority_nsw_run(self, add_run_to_plan):
        add_run_to_plan.return_value = {"id": 201, "runs": [{"id": 301}]}
        cases = {
            101: {
                "class": "A",
                "platforms": "NS2",
                "builds_verified": "",
                "times_in_confirmation": "",
            }
        }

        with redirect_stdout(io.StringIO()):
            created_runs = testrail_import.create_test_runs_for_class(
                {},
                1,
                "A",
                2,
                cases,
                run_platform_filter="PS5_XBOX_NSW",
            )

        self.assertEqual(len(created_runs), 1)
        self.assertEqual(created_runs[0]["platform"], "NSW")
        self.assertEqual(created_runs[0]["case_ids"], [101])
        self.assertEqual(add_run_to_plan.call_args.args[-1], [101])

    @mock.patch.object(testrail_import, "add_run_to_plan")
    def test_ns2_only_creates_only_nsw_grouped_run(self, add_run_to_plan):
        add_run_to_plan.return_value = {"id": 201, "runs": [{"id": 301}]}
        cases = {
            101: {
                "class": "A",
                "platforms": "NS2",
                "builds_verified": "",
                "times_in_confirmation": "",
            }
        }

        with redirect_stdout(io.StringIO()):
            created_runs = testrail_import.create_test_runs_for_class(
                {}, 1, "A", 2, cases
            )

        self.assertEqual([run["platform"] for run in created_runs], ["NSW"])

    @mock.patch.object(testrail_import, "add_run_to_plan")
    def test_mixed_ns2_case_is_in_the_nsw_grouped_run(self, add_run_to_plan):
        add_run_to_plan.return_value = {"id": 201, "runs": [{"id": 301}]}
        cases = {
            101: {
                "class": "A",
                "platforms": "PS5, NS2, Xbox Series S, Xbox Series X, PC",
                "builds_verified": "",
                "times_in_confirmation": "",
            }
        }

        with redirect_stdout(io.StringIO()):
            created_runs = testrail_import.create_test_runs_for_class(
                {}, 1, "A", 2, cases
            )

        self.assertEqual(
            {run["platform"] for run in created_runs},
            {"PS5", "XBS", "XBX", "NSW", "PC"},
        )
        nsw_run = next(run for run in created_runs if run["platform"] == "NSW")
        self.assertEqual(nsw_run["case_ids"], [101])

    @mock.patch.object(testrail_import, "add_run_to_plan")
    def test_switch_only_mode_keeps_switch_family_and_drops_other_runs(
        self, add_run_to_plan
    ):
        add_run_to_plan.return_value = {"id": 201, "runs": [{"id": 301}]}
        cases = {
            101: {"class": "A", "platforms": "NS2, PC"},
            102: {"class": "A", "platforms": "NSW"},
            103: {"class": "A", "platforms": "Nintendo Switch"},
            104: {"class": "A", "platforms": "PC"},
            105: {"class": "A", "platforms": "PS5"},
            106: {"class": "A", "platforms": "Xbox Series X"},
        }

        with redirect_stdout(io.StringIO()):
            created_runs = testrail_import.create_test_runs_for_class(
                {}, 1, "A", 2, cases, run_platform_filter="NSW"
            )

        self.assertEqual(len(created_runs), 1)
        self.assertEqual(created_runs[0]["platform"], "NSW")
        self.assertEqual(set(created_runs[0]["case_ids"]), {101, 102, 103})
        self.assertEqual(add_run_to_plan.call_count, 1)

    @mock.patch.object(testrail_import, "add_run_to_plan")
    def test_switch_only_mode_applies_to_every_bug_class(self, add_run_to_plan):
        add_run_to_plan.return_value = {"id": 201, "runs": [{"id": 301}]}

        for bug_class in ("A", "B", "C"):
            with self.subTest(bug_class=bug_class):
                cases = {
                    101: {
                        "class": bug_class,
                        "platforms": "PS5, NS2, Xbox Series X, PC",
                    }
                }
                with redirect_stdout(io.StringIO()):
                    created_runs = testrail_import.create_test_runs_for_class(
                        {}, 1, bug_class, 2, cases, run_platform_filter="NSW"
                    )

                self.assertEqual(len(created_runs), 1)
                self.assertEqual(created_runs[0]["platform"], "NSW")
                self.assertEqual(created_runs[0]["case_ids"], [101])

    @mock.patch.object(testrail_import, "add_run_to_plan")
    def test_switch_only_mode_honors_switch_builds_verified(
        self, add_run_to_plan
    ):
        cases = {
            101: {
                "class": "A",
                "platforms": "NS2, PC",
                "builds_verified": "NS2",
                "times_in_confirmation": "",
            }
        }

        with redirect_stdout(io.StringIO()):
            created_runs = testrail_import.create_test_runs_for_class(
                {}, 1, "A", 2, cases, run_platform_filter="NSW"
            )

        self.assertEqual(created_runs, [])
        add_run_to_plan.assert_not_called()

    @mock.patch.object(testrail_import, "add_run_to_plan")
    def test_switch_only_mode_keeps_switch_when_only_pc_is_verified(
        self, add_run_to_plan
    ):
        add_run_to_plan.return_value = {"id": 201, "runs": [{"id": 301}]}
        cases = {
            101: {
                "class": "A",
                "platforms": "NS2, PC",
                "builds_verified": "PC",
                "times_in_confirmation": "",
            }
        }

        with redirect_stdout(io.StringIO()):
            created_runs = testrail_import.create_test_runs_for_class(
                {}, 1, "A", 2, cases, run_platform_filter="NSW"
            )

        self.assertEqual(len(created_runs), 1)
        self.assertEqual(created_runs[0]["platform"], "NSW")
        self.assertEqual(created_runs[0]["case_ids"], [101])

    @mock.patch.object(testrail_import, "add_run_to_plan")
    def test_switch_only_mode_respects_explicit_nsw_exclusion(
        self, add_run_to_plan
    ):
        cases = {101: {"class": "A", "platforms": "NS2, PC"}}

        with redirect_stdout(io.StringIO()):
            created_runs = testrail_import.create_test_runs_for_class(
                {},
                1,
                "A",
                2,
                cases,
                run_platform_filter="NSW",
                excluded_platforms=["NSW"],
            )

        self.assertEqual(created_runs, [])
        add_run_to_plan.assert_not_called()

    def test_ns2_in_builds_verified_removes_ns2_from_import(self):
        csv_content = (
            "Issue Key,Summary,Description,Platform,Class,Builds Verified\n"
            "BUG-1,Already verified,Steps,NS2,A,NS2\n"
        )

        with redirect_stdout(io.StringIO()):
            bugs = testrail_import.process_csv_data(csv_content)

        self.assertFalse(bugs)


class BuildsVerifiedImportTests(unittest.TestCase):
    def test_csv_excludes_verified_platforms_without_confirmation_count(self):
        csv_content = (
            "Issue Key,Summary,Platform,Class,Builds Verified,Times in Confirmation\n"
            'CB-26414,PC and Xbox verified,"PS5, Xbox Series X, PC",B,"PC, Xbox Series X",\n'
            'CB-22781,PS5 and Xbox verified,"PS5, Nintendo Switch, Xbox Series X",B,"PS5, Xbox Series X",\n'
            'BUG-3,Generic Xbox verified,"PS5, Xbox Series S, Xbox Series X",B,Xbox,\n'
            'BUG-4,Entire Class C case verified,PC,C,PC,\n'
            'BUG-5,One Xbox variant verified,Xbox Series S/X,B,Xbox Series S,\n'
        )

        with redirect_stdout(io.StringIO()):
            bugs = testrail_import.process_csv_data(csv_content)

        self.assertEqual(
            [(bug['refs'], bug['platforms']) for bug in bugs['B']],
            [
                ('CB-26414', 'PS5'),
                ('CB-22781', 'Nintendo Switch'),
                ('BUG-3', 'PS5'),
                ('BUG-5', 'Xbox Series X'),
            ],
        )
        self.assertNotIn('C', bugs)

        with mock.patch.object(testrail_import, 'api_request', return_value={'id': 101}) as api_request:
            with redirect_stdout(io.StringIO()):
                testrail_import.create_test_case(
                    {'url': 'https://testrail.invalid/', 'username': 'user', 'password': 'secret'},
                    10,
                    bugs['B'][0],
                    {},
                )
        self.assertEqual(api_request.call_args.args[-1]['custom_comptags'], ['119'])

    @mock.patch.object(testrail_import, 'add_run_to_plan')
    def test_verified_platforms_without_counter_do_not_enter_class_b_runs(self, add_run_to_plan):
        add_run_to_plan.return_value = {'id': 201, 'runs': [{'id': 301}]}
        cases = {
            101: {
                'class': 'B', 'platforms': 'PS5, Xbox Series X, PC',
                'builds_verified': 'PC, Xbox Series X', 'times_in_confirmation': '',
            },
            102: {
                'class': 'B', 'platforms': 'PS5, Nintendo Switch, Xbox Series X',
                'builds_verified': 'PS5, Xbox Series X', 'times_in_confirmation': '',
            },
            103: {
                'class': 'B', 'platforms': 'Xbox Series S, Xbox Series X',
                'builds_verified': 'Xbox Series S', 'times_in_confirmation': '',
            },
        }

        with redirect_stdout(io.StringIO()):
            created_runs = testrail_import.create_test_runs_for_class({}, 1, 'B', 2, cases)

        self.assertEqual(
            {run['platform']: run['case_ids'] for run in created_runs},
            {'PS5': [101], 'NSW': [102], 'XBX': [103]},
        )
        self.assertEqual(add_run_to_plan.call_count, 3)

    @mock.patch.object(testrail_import, 'add_run_to_plan')
    def test_priority_run_does_not_restore_verified_xbox_variant(self, add_run_to_plan):
        add_run_to_plan.return_value = {'id': 201, 'runs': [{'id': 301}]}
        cases = {
            101: {
                'class': 'B', 'platforms': 'Xbox Series S, Xbox Series X',
                'builds_verified': 'Xbox Series S', 'times_in_confirmation': '',
            }
        }

        with redirect_stdout(io.StringIO()):
            created_runs = testrail_import.create_test_runs_for_class(
                {}, 1, 'B', 2, cases, run_platform_filter='PS5_XBOX_NSW'
            )

        self.assertEqual([(run['platform'], run['case_ids']) for run in created_runs], [('XBX', [101])])

    @mock.patch.object(testrail_import, 'add_run_to_plan')
    def test_fully_verified_class_c_case_creates_no_run(self, add_run_to_plan):
        cases = {
            101: {
                'class': 'C', 'platforms': 'PC',
                'builds_verified': 'PC', 'times_in_confirmation': '',
            }
        }

        with redirect_stdout(io.StringIO()):
            created_runs = testrail_import.create_test_runs_for_class({}, 1, 'C', 2, cases)

        self.assertEqual(created_runs, [])
        add_run_to_plan.assert_not_called()

    def test_missing_builds_verified_header_stops_before_testrail_call(self):
        for csv_content in (
            'Issue Key,Summary,Platform,Class\nBUG-1,Missing field,PS5,B\n',
            'Issue Key,Summary,Platform,Class,Verified At\nBUG-1,Wrong field,PS5,B,today\n',
        ):
            with self.subTest(csv_content=csv_content):
                self._assert_main_rejects_csv_without_api(csv_content, 'CSV is missing Builds Verified')

    def test_all_verified_rows_stop_before_testrail_call(self):
        csv_content = (
            'Issue Key,Summary,Platform,Class,Builds Verified,Times in Confirmation\n'
            'BUG-1,Already verified,PC,C,PC,\n'
        )
        self._assert_main_rejects_csv_without_api(csv_content, 'No eligible cases found in CSV')

    def test_csv_retains_verified_platforms_for_each_confirmation_count(self):
        for count in ('0', '1', '2', '3', ' 2 '):
            with self.subTest(count=count), redirect_stdout(io.StringIO()):
                content = (
                    'Issue Key,Summary,Platform,Class,Builds Verified,Times in Confirmation\n'
                    f'BUG-B,Repeat B,"PS5, Xbox Series S/X, Nintendo Switch, PC",B,"PS5, Xbox Series S/X, Nintendo Switch, PC",{count}\n'
                    f'BUG-C,Repeat C,PC,C,PC,{count}\n'
                )
                bugs = testrail_import.process_csv_data(content)
                self.assertEqual(bugs['B'][0]['platforms'], 'PS5, Xbox Series S/X, Nintendo Switch, PC')
                self.assertEqual(bugs['C'][0]['platforms'], 'PC')

    def test_whitespace_confirmation_count_still_filters_verified_platforms(self):
        self._assert_main_rejects_csv_without_api(
            'Issue Key,Summary,Platform,Class,Builds Verified,Times in Confirmation\n'
            'BUG-1,Already verified,PC,C,PC,   \n',
            'No eligible cases found in CSV',
        )

    @mock.patch.object(testrail_import, 'add_run_to_plan')
    def test_counted_class_b_bugs_keep_verified_platform_runs(self, add_run_to_plan):
        add_run_to_plan.return_value = {'id': 201, 'runs': [{'id': 301}]}
        for count in (0, '0', '1', '2', '3'):
            with self.subTest(count=count), redirect_stdout(io.StringIO()):
                cases = {101: {
                    'class': 'B', 'platforms': 'PS5, Xbox Series S, Xbox Series X, Nintendo Switch, PC',
                    'builds_verified': 'PS5, Xbox Series S, Xbox Series X, Nintendo Switch, PC',
                    'times_in_confirmation': count,
                }}
                runs = testrail_import.create_test_runs_for_class({}, 1, 'B', 2, cases)
                self.assertEqual({run['platform']: run['case_ids'] for run in runs}, {
                    'PS5': [101], 'XBS/XBX': [101], 'NSW': [101], 'PC': [101],
                })

    @mock.patch.object(testrail_import, 'add_run_to_plan')
    def test_counted_priority_xbox_bug_uses_combined_run(self, add_run_to_plan):
        add_run_to_plan.return_value = {'id': 201, 'runs': [{'id': 301}]}
        cases = {101: {
            'class': 'B', 'platforms': 'Xbox Series S, Xbox Series X',
            'builds_verified': 'Xbox Series S', 'times_in_confirmation': '1',
        }}
        with redirect_stdout(io.StringIO()):
            runs = testrail_import.create_test_runs_for_class(
                {}, 1, 'B', 2, cases, run_platform_filter='PS5_XBOX_NSW'
            )
        self.assertEqual([(run['platform'], run['case_ids']) for run in runs], [('XBS/XBX', [101])])

    @mock.patch.object(testrail_import, 'add_run_to_plan')
    def test_counted_fully_verified_class_c_bug_still_creates_run(self, add_run_to_plan):
        add_run_to_plan.return_value = {'id': 201, 'runs': [{'id': 301}]}
        cases = {101: {
            'class': 'C', 'platforms': 'PC', 'builds_verified': 'PC', 'times_in_confirmation': '2',
        }}
        with redirect_stdout(io.StringIO()):
            runs = testrail_import.create_test_runs_for_class({}, 1, 'C', 2, cases)
        self.assertEqual([(run['platform'], run['case_ids']) for run in runs], [('All Platforms', [101])])

    @mock.patch.object(testrail_import, 'add_run_to_plan')
    def test_counted_bugs_still_honor_platform_filter_and_exclusions(self, add_run_to_plan):
        add_run_to_plan.return_value = {'id': 201, 'runs': [{'id': 301}]}
        cases = {101: {
            'class': 'B', 'platforms': 'PS5, PC', 'builds_verified': 'PS5, PC', 'times_in_confirmation': '1',
        }}
        with redirect_stdout(io.StringIO()):
            runs = testrail_import.create_test_runs_for_class({}, 1, 'B', 2, cases, run_platform_filter='PS5')
        self.assertEqual([(run['platform'], run['case_ids']) for run in runs], [('PS5', [101])])

        with redirect_stdout(io.StringIO()):
            runs = testrail_import.create_test_runs_for_class({}, 1, 'B', 2, cases, excluded_platforms=['PS5'])
        self.assertEqual([(run['platform'], run['case_ids']) for run in runs], [('PC', [101])])

    def _assert_main_rejects_csv_without_api(self, csv_content, expected_error):
        import_data = {
            'testrailConfig': {
                'url': 'https://testrail.invalid/', 'username': 'user',
                'password': 'secret', 'projectId': 1,
            },
            'csvContent': csv_content,
            'options': {'createTestPlan': True},
        }
        output = io.StringIO()
        with mock.patch('builtins.open', mock.mock_open(read_data=json.dumps(import_data))):
            with mock.patch.object(testrail_import.sys, 'argv', ['testrail_import.py', 'input.json']):
                with mock.patch.object(testrail_import, 'api_request') as api_request:
                    with redirect_stdout(output), self.assertRaises(SystemExit) as exit_result:
                        testrail_import.main()

        self.assertEqual(exit_result.exception.code, 1)
        self.assertIn(expected_error, output.getvalue())
        api_request.assert_not_called()


if __name__ == "__main__":
    unittest.main()
