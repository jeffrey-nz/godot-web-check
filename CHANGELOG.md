# Changelog

## 1.2.0 - 2026-12-30

- A `pad` step: `{"pad": "a"}` presses a gamepad button by its standard mapping name. (#7, for #2)
- The npm package has LF line endings in every file; 1.1.0 was packed with Windows ones.

## 1.1.0 - 2026-12-29

- A `drag` step: `{"drag": "card", "to": "slot"}` drags with the mouse button held, between two controls or positions. (#4)
- `--junit FILE` writes the results as JUnit XML, which most CI services can show as a test report. (#5, for #3)
- The example game has a volume slider, and its cases drag it.

## 1.0.0

The first version.
