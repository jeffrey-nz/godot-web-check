# godot-web-check

Plays your Godot web export in a real browser and tells you what is broken.

A web build can fail in ways the editor never shows: a file missing from the upload, a black page
because of two HTTP headers, a button under the phone's notch, music that no browser will start.
This opens the export in headless Chrome, plays it if you tell it how, and exits non-zero when
something is wrong, so you can run it before every upload or in CI.

```
$ npx godot-web-check build --cases cases.json --out shots
> boot
  ok   the engine starts
  ok   there is a canvas
  ok   no errors on the console
  ok   every file the page asks for is there
> play
  ok   reached {"screen":"title"}
  ok   silent
  ok   pressing start reaches {"screen":"game"}
  ok   sound reaches the speakers
  ...
PASSED: 22 checks, 0 failed, 0 skipped
```

## Install

It needs Node 20 or later, and Chrome, Chromium or Edge on the machine.

```
npm install --save-dev godot-web-check
```

## Without touching your game

```
npx godot-web-check path/to/export
```

This works on any Godot 4 web export, debug or release. It checks that the engine starts, that there
is a canvas, that every file the page asks for exists, and that there are no errors on the console,
script errors included. Godot's warnings are listed and do not fail the check.

## Playing the game

To press buttons and check what happens, the checker has to know what the game is doing. Copy
[`godot/web_status.gd`](godot/web_status.gd) into your project and report whatever you want to check:

```gdscript
func _process(_delta: float) -> void:
	WebStatus.report({
		"screen": screen,                    # "title", "game", ...
		"hp": player.hp,
		"start": WebStatus.rect($Start),     # where the button is on the page
	})
```

It prints a line to the browser's console, and only when the page's address has `?web_check=1`, which
the checker adds. In a release export it prints nothing unless you set `WebStatus.in_release = true`,
so **use a debug export for this part**.

Then say what to do and what to expect:

```json
{
  "cases": [
    {
      "name": "play",
      "until": { "screen": "title" },
      "steps": [
        { "audio": "silent" },
        { "press": "start", "until": { "screen": "game" } },
        { "audio": "plays" },
        { "key": "Escape", "until": { "paused": true } }
      ],
      "expect": [{ "key": "hp", "gt": 0 }]
    },
    {
      "name": "phone",
      "iphone": true, "width": 390, "height": 844, "safeArea": [0, 47, 0, 34],
      "until": { "screen": "title" },
      "steps": [
        { "check": { "key": "start", "insideSafe": true } },
        { "touch": "start", "until": { "screen": "game" } }
      ]
    }
  ]
}
```

[`example/`](example) is a whole small project with its cases.

### A case

Each case gets a fresh browser profile, so there are no saves from the case before.

| Key | What it does |
|---|---|
| `name` | Needed. Also the name of its screenshot and log. |
| `query` | Added to the page's address, for a game that reads its own switches. |
| `width`, `height` | The page's size. 540 by 960 if you leave them out. |
| `mobile`, `iphone` | A touch screen and that phone's user agent. It is still Chrome, not Safari. |
| `userAgent` | Another browser's. |
| `standalone` | Looks as if it was opened from the phone's home screen. |
| `safeArea` | `[left, top, right, bottom]`: a notch and a home bar, as CSS `env(safe-area-inset-*)`. |
| `until`, `timeout` | Wait for this status before the first step. 60000 ms if you leave `timeout` out. |
| `steps`, `expect` | What to do, and what must be true at the end. |

### A step

| Step | What it does |
|---|---|
| `{"press": "start"}` | Clicks the middle of a control you reported with `rect()`, waiting for it to appear. |
| `{"touch": "start"}` | Taps it with a finger. |
| `{"key": "Escape"}` | Presses a key, by [its browser name](https://developer.mozilla.org/docs/Web/API/UI_Events/Keyboard_event_key_values). |
| `{"pad": "a"}` | Presses a gamepad button, by its [standard mapping](https://developer.mozilla.org/docs/Web/API/Gamepad/mapping) name: `a`, `b`, `x`, `y`, `lb`, `rb`, `lt`, `rt`, `back`, `start`, `l3`, `r3`, `dpad-up`, `dpad-down`, `dpad-left`, `dpad-right`. The pad connects itself first, as a real one would. |
| `{"click": [x, y]}`, `{"tap": [x, y]}` | The same at a place on the page. |
| `{"drag": "card", "to": "slot"}` | Drags with the mouse button held. Each end is a control you reported, or `[x, y]`. |
| `{"fingers": "start", "points": [...]}` | Several fingers at once: `start`, `move`, `end` or `cancel`. `points` lists every finger still down, each `{"at": "stick", "dx": 40, "id": 1}` or `{"xy": [x, y], "id": 2}`. |
| `{"reload": true}` | Loads the page again. Saves in `user://` should survive it. |
| `{"until": {...}}` | Waits for a status. It can be added to any step above. |
| `{"check": {...}}` | An expectation, or a list, judged now rather than at the end. |
| `{"audio": "plays"}` | Something reaches the speakers. `again` is a step to repeat before another try, for a short sound. |
| `{"audio": "silent"}` | Nothing does. Put it before the first press. |
| `{"canvas": "covers"}` | The canvas fills the page, with no black bar, at full resolution. |
| `{"wait": 500}` | Milliseconds. |
| `{"shot": "_menu"}` | A screenshot, with this added to its name. |

### What to compare

`until` takes values, or operators: `{"screen": "game", "hp": {"lt": 5}}`. `expect` and `check` take a `key`
and any of `eq`, `ne`, `gt`, `ge`, `lt`, `le`, `match` (a regular expression), and `truthy`, `empty`, `rect`,
`inside` (wholly on the page) and `insideSafe` (and clear of the notch), which are `true` or `false`.
Keys can be dotted: `player.hp`, `list.0`.

A misspelt key or operator stops the check with exit code 2 or fails. It never passes quietly.

## Slow machines

Software graphics on a busy machine can draw two frames a second, and a check that waits "5 seconds"
then fails a game that is fine. So waits are counted in frames too: a wait ends when its time is up
**and** the game has had as many frames as that time holds at 15 a second, up to 8 times as long.

If the game still did not get its frames and the processor was over 85% busy, the result is `SKIP`,
not `FAIL`, and the case is run once more at the end. Frame rates (`"key": "fps"`) and sounds that were
started and not heard are treated the same way. With skips and no failures the exit code is 3, so a
script does not mistake "not judged" for "passed". `--allow-skips` makes it 0.

These numbers can be set beside `cases`: `refFps`, `slowCap`, `busyAt`, `quietWait`.

## In CI

GitHub's `ubuntu-latest` has Chrome already:

```yaml
- run: npx godot-web-check build --cases cases.json --out shots
- uses: actions/upload-artifact@v4
  if: failure()
  with: { name: shots, path: shots }
```

`--junit results.xml` also writes the results as a JUnit file, which GitLab and Jenkins show as a test report.

[This repo's own workflow](.github/workflows/ci.yml) exports the example with Godot and checks it.

## From JavaScript

```js
import { check } from 'godot-web-check';

const report = await check('build', { config: { cases: [/* ... */] }, out: 'shots', log: console.log });
// { status: 'passed' | 'failed' | 'skipped', failed, skipped, results: [{ case, verdict, what, detail }] }
```

`npx godot-web-check --help` lists the command's options. `--serve` only serves the folder, with the headers a
threaded export needs, so you can look at it yourself.

## What it cannot tell you

- **It is Chrome.** Safari has its own faults with sound, memory and full screen, and `"iphone": true` only
  changes the user agent, the size and the touch screen. Try a real iPhone before a release.
- **The frame rate is this machine's**, not a phone's. It is good for noticing that a change made the game much
  slower, and no more than that.
- **`"plays"` means some sound**, not the right one.
- **It serves the files itself**, with the headers set. If your host does not send them, a threaded export
  will pass here and fail there. `--no-isolation` shows you what that looks like.

It has been run with Godot 4.6.2 exports, with and without threads.

## Contributing

`npm test` needs Chrome and not Godot: the tests use a page that behaves like an export and can be told
to go wrong. Issues marked [good first issue](https://github.com/jeffrey-nz/godot-web-check/labels/good%20first%20issue) name the file to change.

MIT.
