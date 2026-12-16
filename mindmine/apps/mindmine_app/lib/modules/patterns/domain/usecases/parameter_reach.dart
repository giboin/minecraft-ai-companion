import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_mark_edits.dart';

typedef CornerAxis = ({String corner, int axis});

typedef BoxReach = ({int box, IList<CornerAxis> corners, bool isBlockChosen});

typedef StructureReach = ({IList<BoxReach> boxes, IList<String> marks});

const _formulaMark = '=';
const _axisCount = 3;
final _word = RegExp('[A-Za-z_][A-Za-z0-9_]*');
final _braced = RegExp(r'\{([a-z][a-z0-9_]*)\}');

const _corners = IListConst([fromKey, toKey]);

ISet<String> parametersRead(String written) =>
    switch (written.startsWith(_formulaMark)) {
      true =>
        _word
            .allMatches(written.substring(_formulaMark.length))
            .map((match) => match.group(0))
            .nonNulls
            .toISet(),
      false =>
        _braced
            .allMatches(written)
            .map((match) => match.group(1))
            .nonNulls
            .toISet(),
    };

IList<CornerAxis> _cornersOf(BoxDocument box, String parameter) => [
  for (final corner in _corners)
    for (var axis = 0; axis < _axisCount; axis++)
      if (parametersRead(cornerText(box, corner, axis)).contains(parameter))
        (corner: corner, axis: axis),
].lock;

ISet<String> boxParameters(BoxDocument box) => {
  ...parametersRead(boxText(box, blockKey)),
  for (final corner in _corners)
    for (var axis = 0; axis < _axisCount; axis++)
      ...parametersRead(cornerText(box, corner, axis)),
}.lock;

StructureReach structureReach(StructureDocument structure, String parameter) {
  final boxes = boxesOf(structure);

  return (
    boxes:
        [
              for (final (index, box) in boxes.indexed)
                (
                  box: index,
                  corners: _cornersOf(box, parameter),
                  isBlockChosen: parametersRead(boxText(box, blockKey))
                      .contains(parameter),
                ),
            ]
            .where((reach) => reach.corners.isNotEmpty || reach.isBlockChosen)
            .toIList(),
    marks: marksOf(structure).keys
        .where(
          (name) => Iterable<int>.generate(_axisCount).any(
            (axis) =>
                parametersRead(markText(structure, name, axis))
                    .contains(parameter),
          ),
        )
        .toIList(),
  );
}

IList<String> cornerFormulas(String parameter) => [
  '$_formulaMark$parameter - 1',
  '$_formulaMark$parameter - 2',
  '$_formulaMark$parameter / 2',
].lock;

String formulaLabel(String formula) => formula.startsWith(_formulaMark)
    ? formula.substring(_formulaMark.length)
    : formula;

int? cornerValue(CellSpan span, CornerAxis corner) {
  final position = corner.corner == fromKey ? span.from : span.to;

  return switch (corner.axis) {
    0 => position.right,
    1 => position.up,
    2 => position.forward,
    _ => null,
  };
}
