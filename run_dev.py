"""Local dev server launcher.

Plain `uvicorn main:app --reload` watches the whole project directory
recursively, including `.venv` -- any write inside the venv (pip installs,
some tools touching package files) triggers a full server reload mid-request,
which showed up today as the server accepting a connection and then never
responding. Excluding `.venv` via `--reload-exclude` on the command line runs
into the shell glob-expanding `.venv/*` before uvicorn ever sees it (happens
in this environment's background-task shell regardless of quoting), so the
exclude is passed programmatically here instead, argv-free.
"""
import uvicorn

if __name__ == "__main__":
    uvicorn.run("main:app", reload=True, reload_excludes=[".venv/*", "*.pyc"])
