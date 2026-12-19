"""Tiny HTML sanity checker for the ROVA static site.

It does not replace a validator: it only reports unclosed / mismatched tags so
typos in hand-written pages are caught early. Run:

    python tools/check.py
"""
import os
import sys
from html.parser import HTMLParser

VOID = {
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
    "meta", "param", "source", "track", "wbr",
}
OPTIONAL = {"li", "p", "td", "th", "tr", "option", "dt", "dd", "thead", "tbody"}


class Checker(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.errors = []

    def handle_starttag(self, tag, attrs):
        if tag in VOID:
            return
        self.stack.append((tag, self.getpos()))

    def handle_endtag(self, tag):
        if tag in VOID:
            return
        if not self.stack:
            self.errors.append("line %d: closing </%s> with empty stack" % (self.getpos()[0], tag))
            return
        if self.stack[-1][0] == tag:
            self.stack.pop()
            return
        # try to find it deeper (recover)
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i][0] == tag:
                skipped = [t for t, _ in self.stack[i + 1:]]
                self.errors.append(
                    "line %d: </%s> closes while %s still open (opened line %d)"
                    % (self.getpos()[0], tag, ", ".join("<%s>" % s for s in skipped), self.stack[i][1][0])
                )
                del self.stack[i:]
                return
        self.errors.append("line %d: stray </%s>" % (self.getpos()[0], tag))


def check(path):
    parser = Checker()
    with open(path, "r", encoding="utf-8") as fh:
        parser.feed(fh.read())
    parser.close()
    errors = list(parser.errors)
    for tag, pos in parser.stack:
        if tag not in OPTIONAL:
            errors.append("line %d: <%s> never closed" % (pos[0], tag))
    return errors


def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    pages = sorted(f for f in os.listdir(root) if f.endswith(".html"))
    failed = False
    for page in pages:
        errors = check(os.path.join(root, page))
        if errors:
            failed = True
            print("FAIL %s" % page)
            for e in errors:
                print("     " + e)
        else:
            print("ok   %s" % page)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
