import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/domain/usecases/stroke_spans.dart';
import 'package:mindmine/modules/patterns/domain/usecases/structure_grid.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_box_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_mark_edits.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_editor_controller.dart';
import 'package:mindmine/modules/patterns/view/structure_editor/structure_scene.dart';

const _forward = 'forward';
const _turnOrder = IListConst([_forward, 'right', 'back', 'left']);

// ignore: mindmine_lints/avoid_comments, a workaround
// A quarter turn clockwise seen from above; no facing turns to forward.
String nextFacing(String? facing) =>
    _turnOrder.getOrNull(
      (facing == null ? -1 : _turnOrder.indexOf(facing)) + 1,
    ) ??
    _forward;

// ignore: mindmine_lints/avoid_comments, a workaround
// What a click, a stroke or a rectangle on the grid writes in the
// structure, for the tool in hand.
class PlaneActions {
  const PlaneActions({
    required this.scene,
    required this.layout,
    required this.controller,
  });

  final StructureScene scene;
  final StructureLayout layout;
  final StructureEditorController controller;

  StructureDocument get _structure => scene.structure;

  int? _putBy(CellPosition position) => cellAt(layout, position)?.box;

  String? get _block => switch (controller.tool) {
    .paint || .rectangle => controller.brush.isEmpty ? null : controller.brush,
    .dig => airBlock,
    .keep => keepBlock,
    .select || .pick || .mark => null,
  };

  void _edit(StructureDocument after) => controller.edit(_structure, after);

  void tap(CellPosition position) {
    final cell = cellAt(layout, position);
    final mark = markAt(layout, position);
    switch ((controller.tool, _block, cell, mark)) {
      case (.pick, _, final picked?, _) when !isDug(picked):
        controller.pickBrush(writtenBlock(_structure, picked));
      case (.mark, _, _, final named?) || (.select, _, null, final named?):
        controller.select(MarkSelected(named));
      case (.mark, _, _, null):
        final name = freeMarkName(_structure);
        _edit(withMark(_structure, name, position));
        controller.select(MarkSelected(name));
      case (_, final block?, _, _):
        _edit(
          withPut(
            _structure,
            position: position,
            block: block,
            facing: null,
            putBy: _putBy,
          ),
        );
        controller.select(CellSelected(position));
      case _:
        controller.select(CellSelected(position));
    }
  }

  void stroke(IList<CellPosition> cells) => switch (_block) {
    final block? => _edit(
      withSpans(
        _structure,
        spans: strokeSpans(cells),
        block: block,
        putBy: _putBy,
      ),
    ),
    null => null,
  };

  void rectangle(CellPosition start, CellPosition end) => switch (_block) {
    final block? => _edit(
      withSpans(
        _structure,
        spans: [spanBetween(start, end)].lock,
        block: block,
        putBy: _putBy,
      ),
    ),
    null => null,
  };

  void turnSelection() => switch (controller.selection) {
    CellSelected(:final position) => switch (cellAt(layout, position)) {
      final cell? when !isDug(cell) => _edit(
        withPut(
          _structure,
          position: position,
          block: writtenBlock(_structure, cell),
          facing: nextFacing(cell.facing),
          putBy: _putBy,
        ),
      ),
      _ => null,
    },
    ZoneSelected(:final box) => switch (boxesOf(_structure).getOrNull(box)) {
      final written? => _edit(
        withBoxes(
          _structure,
          boxesOf(_structure).replace(
            box,
            withBoxText(
              written,
              facingKey,
              nextFacing(boxText(written, facingKey)),
            ),
          ),
        ),
      ),
      null => null,
    },
    MarkSelected() || NothingSelected() => null,
  };

  void removeSelection() {
    switch (controller.selection) {
      case ZoneSelected(:final box):
        _edit(withBoxes(_structure, boxesOf(_structure).removeAt(box)));
      case MarkSelected(:final name):
        _edit(withoutMark(_structure, name));
      case CellSelected() || NothingSelected():
        return;
    }
    controller.select(const NothingSelected());
  }
}
