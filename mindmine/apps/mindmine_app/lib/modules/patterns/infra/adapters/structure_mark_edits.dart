import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/structure_edits.dart';

const _marksKey = 'marks';
const _newMark = 'mark_';
const _noText = '';
final _markName = RegExp(r'^[a-z][a-z0-9_]{0,39}$');

IMap<String, Object?> marksOf(StructureDocument structure) =>
    switch (structure[_marksKey]) {
      final Map<String, Object?> marks => marks.lock,
      _ => const IMap.empty(),
    };

StructureDocument _withMarks(
  StructureDocument structure,
  IMap<String, Object?> marks,
) => marks.isEmpty
    ? structure.remove(_marksKey)
    : structure.add(_marksKey, marks.unlock);

StructureDocument withMark(
  StructureDocument structure,
  String name,
  CellPosition position,
) => _withMarks(
  structure,
  marksOf(structure).add(name, [position.right, position.up, position.forward]),
);

StructureDocument withoutMark(StructureDocument structure, String name) =>
    _withMarks(structure, marksOf(structure).remove(name));

bool isMarkName(StructureDocument structure, String name) =>
    _markName.hasMatch(name) && !marksOf(structure).containsKey(name);

// ignore: mindmine_lints/avoid_comments, a workaround
// A rename keeps the place of the mark in the map, so the JSON does not move.
StructureDocument withMarkRenamed(
  StructureDocument structure,
  String name,
  String renamed,
) => isMarkName(structure, renamed)
    ? _withMarks(
        structure,
        {
          for (final MapEntry(:key, :value) in marksOf(structure).entries)
            key == name ? renamed : key: value,
        }.lock,
      )
    : structure;

String freeMarkName(StructureDocument structure) =>
    Iterable<int>.generate(marksOf(structure).length + 1, (index) => index + 1)
        .map((number) => '$_newMark$number')
        .firstWhere(
          (name) => !marksOf(structure).containsKey(name),
          orElse: () => '$_newMark${marksOf(structure).length + 1}',
        );

String markText(StructureDocument structure, String name, int axis) =>
    switch (marksOf(structure)[name]) {
      final List<Object?> corner when axis >= 0 => switch (corner
          .elementAtOrNull(axis)) {
        null => _noText,
        final value => '$value',
      },
      final Object written => axis == 0 ? '$written' : _noText,
      null => _noText,
    };

StructureDocument withMarkAxis(
  StructureDocument structure,
  String name,
  int axis,
  String text,
) {
  final corner = switch (marksOf(structure)[name]) {
    final List<Object?> written => [...written],
    _ => <Object?>[0, 0, 0],
  };
  final trimmed = text.trim();
  if (axis >= 0 && axis < corner.length) {
    corner[axis] = int.tryParse(trimmed) ?? trimmed;
  }

  return _withMarks(structure, marksOf(structure).add(name, corner));
}

IList<String> markNamesOf(PatternDocument document) =>
    structureNames(document)
        .expand((name) => marksOf(structureOf(document, name)).keys)
        .toIList();
