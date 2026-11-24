"""predict job: scoping a pre-annotation run to a list of images."""
import sys
import types
import unittest

# predict.py imports requests/ultralytics lazily at call time; _scope_images needs neither,
# but importing the module pulls worker.dataset (requests). Stub requests if it is absent.
try:  # pragma: no cover
    import requests  # noqa: F401
except ImportError:  # pragma: no cover
    sys.modules["requests"] = types.ModuleType("requests")

from worker.jobs.predict import _scope_images  # noqa: E402

IMAGES = [{"id": "a"}, {"id": "b"}, {"id": "c"}]


class ScopeImagesTest(unittest.TestCase):
    def test_no_list_keeps_every_image(self):
        self.assertEqual(_scope_images(IMAGES, None), IMAGES)
        self.assertEqual(_scope_images(IMAGES, []), IMAGES)

    def test_list_keeps_only_requested_images_in_dataset_order(self):
        self.assertEqual(_scope_images(IMAGES, ["c", "a"]), [{"id": "a"}, {"id": "c"}])

    def test_unknown_ids_are_ignored_when_some_match(self):
        self.assertEqual(_scope_images(IMAGES, ["b", "zzz"]), [{"id": "b"}])

    def test_no_match_fails_instead_of_predicting_on_everything(self):
        with self.assertRaises(RuntimeError):
            _scope_images(IMAGES, ["zzz"])


if __name__ == "__main__":
    unittest.main()
