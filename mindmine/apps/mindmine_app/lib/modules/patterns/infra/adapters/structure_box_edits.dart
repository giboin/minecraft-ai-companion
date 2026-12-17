import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';

const _stateKey = 'state';

typedef PutBy = int? Function(CellPosition position);

Iterable<int> _corner(CellPosition position) => [
  position.right,
  position.up,
  position.forward,
];

bool _isOneCellAt(BoxDocument? box, CellPosition position) =>
    switch ((box?[fromKey], box?[toKey])) {
      (final List<Object?> from, final List<Object?> to) =>
        const IterableEquality<Object?>().equals(from, _corner(position)) &&
            const IterableEquality<Object?>().equals(to, _corner(position)),
      _ => false,
    };

BoxDocument spanBox(String block, CellSpan span, {required String? facing}) => {
  blockKey: block,
  fromKey: _corner(span.from).toList(),
  toKey: _corner(span.to).toList(),
  facingKey: ?facing,
}.lock;

// ignore: mindmine_lints/avoid_comments, a workaround
// A cell put again: the box of one cell that put it before is written over,
// so that clicks on one cell do not pile boxes up.
IList<BoxDocument> _withCell(
  IList<BoxDocument> boxes,
  CellPosition position,
  BoxDocument box,
  PutBy putBy,
) => switch (putBy(position)) {
  final index? when _isOneCellAt(boxes.getOrNull(index), position) =>
    boxes.replace(index, box),
  _ => boxes.add(box),
};

StructureDocument withPut(
  StructureDocument structure, {
  required CellPosition position,
  required String block,
  required String? facing,
  required PutBy putBy,
}) => withBoxes(
  structure,
  _withCell(
    boxesOf(structure),
    position,
    cellBox(block, position, facing: facing),
    putBy,
  ),
);

StructureDocument withSpans(
  StructureDocument structure, {
  required IList<CellSpan> spans,
  required String block,
  required PutBy putBy,
}) => withBoxes(
  structure,
  spans.fold(
    boxesOf(structure),
    (boxes, span) => span.from == span.to
        ? _withCell(
            boxes,
            span.from,
            cellBox(block, span.from, facing: null),
            putBy,
          )
        : boxes.add(spanBox(block, span, facing: null)),
  ),
);

IMap<String, String> boxState(BoxDocument box) => switch (box[_stateKey]) {
  final Map<String, Object?> state => {
    for (final MapEntry(:key, :value) in state.entries)
      if (value != null) key: '$value',
  }.lock,
  _ => const IMap.empty(),
};

BoxDocument withoutStateKey(BoxDocument box, String key) =>
    switch (boxState(box).remove(key)) {
      final state when state.isEmpty => box.remove(_stateKey),
      final state => box.add(_stateKey, state.unlock),
    };

IList<BoxDocument> withBoxCopied(IList<BoxDocument> boxes, int index) =>
    switch (boxes.getOrNull(index)) {
      null => boxes,
      final box => boxes.insert(index + 1, box),
    };

IList<BoxDocument> withBoxMoved(IList<BoxDocument> boxes, int from, int to) =>
    switch (boxes.getOrNull(from)) {
      null => boxes,
      final box =>
        boxes.removeAt(from).insert(to.clamp(0, boxes.length - 1), box),
    };

// ignore: mindmine_lints/avoid_comments, a workaround
// The block as the pattern writes it ("{wood}_planks"), not as the preview
// fills it: a box knows it, the layers only give the filled one.
String writtenBlock(StructureDocument structure, StructureCell cell) =>
    switch (cell.box) {
      final index? => switch (boxesOf(structure).getOrNull(index)) {
        final box? => boxText(box, blockKey),
        null => cell.block,
      },
      null => cell.block,
    };

BoxDocument withStateValue(BoxDocument box, String key, String value) =>
    box.add(_stateKey, boxState(box).add(key, value).unlock);
