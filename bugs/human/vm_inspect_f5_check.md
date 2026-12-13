# Live app inspection: F5 check

Where: VS Code with this extension running, on a Flutter app.

1. Open a Flutter app folder and press F5 (debug or profile run, not release).
2. Trigger a Flutter error, for example a layout overflow.
3. In the Saropa Capture log, find the line starting with the magnifier icon and "Flutter error:". It shows heap size and the failed web request count.
4. Next to the log file, open `<log>.vm-inspect.json`. It should hold the error with its stack trace, a memory snapshot and the web requests.

Success: the marker line and the file both exist, and no request headers or query values appear in the file.
Failure: open the Saropa Capture output channel and look for lines starting with "vm-inspect:". Report them in a new bug.
