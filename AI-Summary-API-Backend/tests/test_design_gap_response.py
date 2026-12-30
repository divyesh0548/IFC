import json
import unittest
from unittest.mock import Mock, patch

from services.design_gap.design_gap_lib import openrouter_client as client
from services.design_gap.design_gap_lib.config import Settings, load_column_map
from services.design_gap.design_gap_lib.service import analyze_control


KEY = "key_control_classification"
TYPE = "nature_of_control_classification"
SETTINGS = Settings("test", 0.2, 3500, 2000, "https://example.invalid", "", "", "test")


def response(*items, content=None, finish="stop"):
    if content is None:
        content = json.dumps({"results": items, "summary": "Partial reply"})
    result = Mock(status_code=200)
    result.json.return_value = {
        "choices": [{"message": {"content": content}, "finish_reason": finish}],
        "usage": {"prompt_tokens": 8, "completion_tokens": 4, "total_tokens": 12},
    }
    return result


@patch.dict("os.environ", {"DESIGN_GAP_DRY_RUN": "false"})
@patch.object(client.requests, "post")
class DesignGapTests(unittest.TestCase):
    def analyze(self, **options):
        config = load_column_map()
        config["checks"] = [c for c in config["checks"] if c["id"] in (KEY, TYPE)]
        control = {
            "form_id": "F1", "key_control": "No", "control_type_ma": "Manual",
            "risk_description": "Invoices may be paid twice.",
            "standard_control_description": "The accountant compares invoice numbers before payment.",
        }
        control.update(options)
        return analyze_control(control, settings=SETTINGS, column_map=config)

    def test_missing_no_is_retried_without_overwriting_first_verdict(self, post):
        post.side_effect = [
            response({"check_id": TYPE, "adequacy": "Adequate"}, {"check_id": KEY}),
            response({"check_id": TYPE, "status": "flagged"},
                     {"check_id": KEY, "adequacy": "Inadequate", "rationale": "Material exposure."}),
        ]
        output = self.analyze()
        prompt = post.call_args.kwargs["json"]["messages"][1]["content"]
        payload = json.loads(prompt.split("Payload:\n")[-1])
        self.assertEqual([c["id"] for c in payload["checks"]], [KEY])
        self.assertIn("No", payload["fields"]["key_control"])
        self.assertEqual([r["status"] for r in output["results"]], ["ok", "flagged"])
        self.assertEqual(output["control_design_status"], "has_gaps")
        self.assertNotEqual(output["summary"], "Partial reply")
        self.assertEqual(output["usage"]["total_tokens"], 24)
        self.assertEqual(len(output["ai_response_json"]["results"]), 2)

    def test_precheck_and_explicit_insufficient_data_are_not_retried(self, post):
        post.return_value = response({"check_id": KEY, "adequacy": "Information Not Available"})
        output = self.analyze(control_type_ma="Manual/IT")
        self.assertEqual([r["source"] for r in output["results"]], ["precheck", "openrouter"])
        self.assertEqual(post.call_count, 1)

    def test_exhausted_retries_keep_other_results(self, post):
        post.return_value = response({"check_id": TYPE, "status": "ok"}, {"id": "other", "status": "ok"})
        output = self.analyze()
        self.assertEqual(post.call_count, 3)
        self.assertEqual(output["control_design_status"], "insufficient_data")
        self.assertEqual([r["source"] for r in output["results"]], ["openrouter", "openrouter_missing"])

    def test_truncated_json_then_complete(self, post):
        post.side_effect = [response(content='{"results":[', finish="length"),
                            response({"id": TYPE, "status": "ok"}, {"id": KEY, "alignment": "Strong"})]
        output = self.analyze()
        self.assertEqual(output["control_design_status"], "good_design")
        self.assertGreater(post.call_args.kwargs["json"]["max_tokens"], SETTINGS.max_tokens)

    def test_permanent_error_does_not_repeat(self, post):
        post.return_value = Mock(status_code=401)
        output = self.analyze()
        self.assertEqual(post.call_count, 1)
        self.assertEqual(output["results"][0]["source"], "openrouter_error")

    def test_no_request_for_ineligible_fields(self, post):
        self.analyze(key_control="", control_type_ma="")
        post.assert_not_called()

    def test_single_answer_on_retry(self, post):
        post.side_effect = [
            response({"check_id": TYPE, "status": "ok"}),
            response(content=json.dumps({"check_id": KEY, "adequacy": "Adequate"})),
        ]
        self.assertEqual(self.analyze()["control_design_status"], "good_design")
        self.assertEqual(post.call_count, 2)

    def test_time_budget_stops_retry_and_keeps_completed_check(self, post):
        post.return_value = response({"check_id": TYPE, "status": "flagged"})
        with patch.object(client, "time") as clock:
            clock.monotonic.side_effect = [0, 0, 162]
            output = self.analyze()
        self.assertEqual(post.call_count, 1)
        self.assertEqual(output["control_design_status"], "has_gaps")
        self.assertEqual(output["results"][1]["source"], "openrouter_missing")

    def test_invalid_responses_still_count_usage(self, post):
        post.return_value = response(content="invalid")
        output = self.analyze()
        self.assertEqual(output["usage"]["total_tokens"], 36)
        self.assertEqual(output["results"][0]["source"], "openrouter_error")
