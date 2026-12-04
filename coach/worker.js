// Runs the coach (the same Python code as the daily GitHub run) inside the phone, off the main thread.
importScripts("py/pyodide.js");
// Note: the site host does not serve files whose names start with "_", so the empty package file is created here.
const FILES = ["athlete", "estimates", "plan", "workouts", "light", "core", "settings", "priors"];
const ready = (async () => {
  const py = await loadPyodide({ indexURL: new URL("py/", self.location).href });
  py.FS.mkdirTree("/engine/coach");
  py.FS.writeFile("/engine/coach/__init__.py", "");
  await Promise.all(FILES.map(async (f) => {
    const r = await fetch(`engine/coach/${f}.py${self.location.search}`, { cache: "no-cache" });
    if (!r.ok) throw new Error("coach file missing: " + f);
    py.FS.writeFile(`/engine/coach/${f}.py`, await r.text());
  }));
  py.runPython('import sys; sys.path.insert(0, "/engine"); from coach import core');
  return py;
})();
self.onmessage = async (e) => {
  const { id, payload } = e.data;
  try {
    const py = await ready;
    py.globals.set("payload", payload);
    self.postMessage({ id, result: JSON.parse(py.runPython("core.build_json(payload)")) });
  } catch (err) {
    self.postMessage({ id, error: String((err && err.message) || err).split("\n").slice(-3).join(" ") });
  }
};
