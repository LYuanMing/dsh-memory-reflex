import unittest

from slug import slugify


class SlugifyTests(unittest.TestCase):
    def test_lowercases_and_collapses_spaces(self):
        self.assertEqual(slugify("  Hello   World  "), "hello-world")

    def test_collapses_existing_hyphens(self):
        self.assertEqual(slugify("A -- B"), "a-b")

    def test_removes_punctuation(self):
        self.assertEqual(slugify("Release: v1.2!"), "release-v12")

    def test_keeps_digits(self):
        self.assertEqual(slugify("T3 Task 06"), "t3-task-06")

    def test_empty_input(self):
        self.assertEqual(slugify("   "), "")

    def test_rejects_non_string(self):
        with self.assertRaises(TypeError):
            slugify(None)
