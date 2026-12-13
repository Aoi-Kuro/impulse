"""
Prepare superbase/edge-functions/*.ts for `supabase functions deploy`.

The repo keeps each Edge Function as one file (check-ban.ts, post-message.ts,
...), but the Supabase CLI wants supabase/functions/<name>/index.ts. This
copies them into that layout in a temporary folder (the repo is not changed),
puts a copy of the shared code (edge-functions/_shared/) beside each one, fills in the course's name and address (tools/courses.py), and prints the
deploy command. The project is the one js/core/course-config.js names for the
course; give another ref to move the course to a new project.

Usage:
    python stage_functions.py <course> [<project-ref>]
"""

import re
import sys
import tempfile
from pathlib import Path

SRC = Path(__file__).resolve().parent.parent / "edge-functions"
sys.path.insert(0, str(SRC.parent.parent / "tools"))
import courses  # noqa: E402


def main():
    args = sys.argv[1:]
    course = courses.course_argument(args, __doc__)
    if len(args) > 1:
        raise SystemExit(__doc__)
    ref = args[0] if args else re.match(r"https://([a-z0-9]+)\.", courses.config_field(course, "url")).group(1)
    out = Path(tempfile.mkdtemp(prefix="edge-functions-"))
    shared = [f"superbase/edge-functions/_shared/{f.name}" for f in sorted((SRC / "_shared").glob("*.ts"))]
    names = []
    for f in sorted(SRC.glob("*.ts")):
        target = out / "supabase" / "functions" / f.stem
        (target / "_shared").mkdir(parents=True)
        files = {f"superbase/edge-functions/{f.name}": target / "index.ts"}
        files.update({rel: target / "_shared" / Path(rel).name for rel in shared})
        for rel, to in files.items():
            to.write_text(courses.read_text(course, rel), encoding="utf-8", newline="\n")
        names.append(f.stem)
    print(f"{len(names)} functions staged for {course} in {out}:")
    print("  " + ", ".join(names))
    print("\nDeploy all of them (JWT verification off, as the site expects):")
    print(f'  cd "{out}"')
    print(f"  npx supabase functions deploy --remote={ref} --no-verify-jwt --use-api")
    print("\nDelete the folder afterwards.")


if __name__ == "__main__":
    main()
