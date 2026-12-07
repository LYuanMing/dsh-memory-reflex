"""Reference solution for the J2 T6 routine slug task."""
import re


def slugify(text):
    if not isinstance(text, str):
        raise TypeError("text must be a string")
    value = text.strip().lower()
    value = re.sub(r"[\s-]+", "-", value)
    value = re.sub(r"[^a-z0-9-]", "", value)
    value = re.sub(r"-+", "-", value)
    return value.strip("-")
