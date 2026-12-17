import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/structure_layout.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_change_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';

typedef StructureDocument = IMap<String, Object?>;
typedef BoxDocument = IMap<String, Object?>;

const _structuresKey = 'structures';
const _boxesKey = 'boxes';
const _layersKey = 'layers';
const blockKey = 'block';
const fromKey = 'from';
const toKey = 'to';
const facingKey = 'facing';
const airBlock = 'air';
const keepBlock = 'keep';
const _noText = '';

IList<String> structureNames(PatternDocument document) =>
    switch (document[_structuresKey]) {
      final Map<String, Object?> structures => structures.keys.toIList(),
      _ => const IList.empty(),
    };

StructureDocument structureOf(PatternDocument document, String name) =>
    switch (document[_structuresKey]) {
      final Map<String, Object?> structures => switch (structures[name]) {
        final Map<String, Object?> structure => structure.lock,
        _ => const IMap.empty(),
      },
      _ => const IMap.empty(),
    };

PatternDocument withStructure(
  PatternDocument document,
  String name,
  StructureDocument structure,
) {
  final structures = switch (document[_structuresKey]) {
    final Map<String, Object?> written => written,
    _ => const <String, Object?>{},
  };

  return document.add(_structuresKey, {...structures, name: structure.unlock});
}

bool hasLayers(StructureDocument structure) =>
    structure.containsKey(_layersKey);

IList<BoxDocument> boxesOf(StructureDocument structure) =>
    switch (structure[_boxesKey]) {
      final List<Object?> boxes => [
        for (final box in boxes)
          if (box case final Map<String, Object?> written) written.lock,
      ].lock,
      _ => const IList.empty(),
    };

StructureDocument withBoxes(
  StructureDocument structure,
  IList<BoxDocument> boxes,
) => boxes.isEmpty
    ? structure.remove(_boxesKey)
    : structure.add(_boxesKey, [for (final box in boxes) box.unlock]);

BoxDocument cellBox(
  String block,
  CellPosition position, {
  required String? facing,
}) => {
  blockKey: block,
  fromKey: [position.right, position.up, position.forward],
  toKey: [position.right, position.up, position.forward],
  facingKey: ?facing,
}.lock;

String boxText(BoxDocument box, String key) => switch (box[key]) {
  final String text => text,
  null => _noText,
  final value => value.toString(),
};

String cornerText(BoxDocument box, String key, int axis) => switch (box[key]) {
  final List<Object?> corner when axis >= 0 => switch (corner.elementAtOrNull(
    axis,
  )) {
    null => _noText,
    final value => value.toString(),
  },
  _ => _noText,
};

BoxDocument withCorner(BoxDocument box, String key, int axis, String text) {
  final corner = switch (box[key]) {
    final List<Object?> written => [...written],
    _ => <Object?>[0, 0, 0],
  };
  final trimmed = text.trim();
  if (axis >= 0 && axis < corner.length) {
    corner[axis] = int.tryParse(trimmed) ?? trimmed;
  }

  return box.add(key, corner);
}

BoxDocument withBoxText(BoxDocument box, String key, String text) =>
    text.isEmpty ? box.remove(key) : box.add(key, text);

const _baseKey = 'base';

String baseText(StructureDocument structure) => switch (structure[_baseKey]) {
  null => _noText,
  final value => value.toString(),
};

StructureDocument withBase(StructureDocument structure, String text) =>
    switch (text.trim()) {
      _noText => structure.remove(_baseKey),
      final trimmed => structure.add(
        _baseKey,
        int.tryParse(trimmed) ?? trimmed,
      ),
    };

const _structureStepType = 'structure';
const _stepNameKey = 'name';
final _structureName = RegExp(r'^[a-z][a-z0-9_]{0,39}$');

bool isStructureName(PatternDocument document, String name) =>
    _structureName.hasMatch(name) && !structureNames(document).contains(name);

PatternDocument withNewStructure(PatternDocument document, String name) =>
    withSteps(
      withStructure(document, name, const IMap.empty()),
      [
        ...stepsOf(document),
        {stepTypeKey: _structureStepType, _stepNameKey: name}.lock,
      ].lock,
    );

PatternDocument withStructureRenamed(
  PatternDocument document,
  String from,
  String to,
) => withSteps(
  document.add(_structuresKey, {
    for (final name in structureNames(document))
      name == from ? to : name: structureOf(document, name).unlock,
  }),
  stepsOf(document)
      .map(
        (step) =>
            _buildsStructure(step, from) ? step.add(_stepNameKey, to) : step,
      )
      .toIList(),
);

PatternDocument withoutStructure(PatternDocument document, String name) {
  final kept = {
    for (final other in structureNames(document))
      if (other != name) other: structureOf(document, other).unlock,
  };

  return withSteps(
    kept.isEmpty
        ? document.remove(_structuresKey)
        : document.add(_structuresKey, kept),
    stepsOf(document).where((step) => !_buildsStructure(step, name)).toIList(),
  );
}

bool _buildsStructure(StepDocument step, String name) =>
    step[stepTypeKey] == _structureStepType && step[_stepNameKey] == name;
