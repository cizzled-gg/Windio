# Feature Tracker — guide for AI readers

Feature Tracker exports (Markdown from the app's **Export for AI**, or the raw project folder) describe an application's
screens and behaviour. This file explains how to interpret them. The same short guide is embedded at the top of every export.

## Hierarchy
Project → Block (feature area) → Sequence (a flow) → Frame (one visual state) → Element.

## Reading a frame
* Elements have a type (Panel, Shape, Button, Text, Text box, Image, Graphic, **Sketch**), pixel position/size on the frame canvas
  (children relative to their parent Panel), a sketch-level look, optional behaviour, animations, and **Notes**.
* A frame may have a background image; an element marked "locked in the editor" is only locked against accidental editing — it is a normal part of the design.
* A **Sketch** is a freehand drawing (a hand-drawn idea). You cannot see its strokes in a text export: its **Notes** say what it means — treat them as the specification, and ask if there are none.
* **Notes are requirements**; read them before the look. A Text box with **DynamicEdit** means the app must inspect
  the box's live content for the purpose given in its note.
* **Behaviour**: "When <trigger> on <element>:" followed by ordered actions. Actions: go to frame, next step / go to step,
  show / hide / toggle element, set text, start / stop timer, HTTP request, file edit, go back, play animation on an element,
  set variable, open URL, custom. Triggers also include right click, long press and key press.
* **Variables** (a "Variables" section in the export) are project-wide state. An action may carry a structured guard
  ("only if <variable> <operator> <value>"); that one *is* machine-evaluated, unlike the free-text condition. `{{name}}` inside a
  text is replaced by the variable's value at runtime.
* **Conditions** (`condition`) and **notes** on actions are free text: this is where if/else logic and intent live. They are not
  machine-executable; interpret them. When ambiguous, ask the user instead of guessing.
* **Steps**: like PowerPoint. Step 0 = when the frame appears. Step N animations/reveals happen when step N is reached.
* Frames are states, not necessarily separate pages: two frames can be the same page before/after an interaction.
* **Timing**: "When this frame appears" runs as soon as the frame is shown. An action may have "wait N seconds first". "Show/Hide … for N seconds" shows or hides an element temporarily, then restores it (like PowerPoint timings).
* Any element can be attached to any other (a child is positioned relative to its parent and moves with it). A **hyperlink** on an element means clicking it opens that address. Fills may be partly transparent and may be an image; shapes include arrows, lines, stars, speech bubbles and polygons.

## Raw project folder
```
project.json  →  blocks/<id>/block.json  →  sequences/<id>/sequence.json  →  frames/<id>.json
```
Items with `forgotten: true` in their parent's index are hidden by the user; ignore them unless asked.
Frame JSON schema is documented in `architecture.md` §5.
