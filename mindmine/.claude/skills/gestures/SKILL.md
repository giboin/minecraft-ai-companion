---
name: gestures
description: Use whenever you add or change a gesture that is not a simple tap (drag, pinch, swipe, scroll, long press), or a scroll view inside or around another gesture.
---

# Gestures

## Rule: read the gestures around before you add one

The gesture arena gives each finger to one recognizer only. Before you add a
complex gesture, find each recognizer that the same fingers reach:

1. Read the parents up to the screen: scroll views, sheets, page views, the
   nav bar, a `GestureDetector`.
2. Read the children: the scroll views, the tap widgets, the drag handles.
3. For each recognizer, write its axis and when it wins (its slop).
4. When two recognizers act on the same axis or on the same fingers, one
   recognizer owns all these movements. Do not put a second recognizer on
   top and fix the conflict after.

A test that sends ideal events (fingers that start together, straight moves)
always passes. Also test a real order: a finger that moves before the next
finger touches, a gesture that starts during a scroll or a fling.

## Ways to scroll and their pitfalls

- **`ListView`, `SingleChildScrollView`, `CustomScrollView`**: a vertical
  `ListView` or `CustomScrollView` with no controller scrolls also when its
  content fits. The others scroll only when the content overflows. A
  `physics` that you give replaces this default.
- **`DraggableScrollableSheet`**: the sheet takes the drag until it is fully
  open. Give its `scrollController` to the list, or the list takes the drags.
- **Scroll views in each other**: on one axis, the inner view takes the
  drag (`NestedScrollView` links them). On two axes, a diagonal drag goes to
  the first view that moves enough.
- **`PageView`**: a scroll view with page physics. A horizontal list in a
  page takes the swipe from the page. Do not use `PageView` when a carousel
  package fits better.
- **`InteractiveViewer`**: one recognizer does the pan and the zoom, so they
  do not compete. It scales the two axes and the texts.
- **`GestureDetector`**: quick access to many recognizers of the arena. It
  gives no accessibility flags: use `AppTap` for a tap.
- **`Listener`**: it is not in the arena, so it gets each pointer, also when
  another gesture wins. It is a low level API: use it only when you are sure
  that you need it.
