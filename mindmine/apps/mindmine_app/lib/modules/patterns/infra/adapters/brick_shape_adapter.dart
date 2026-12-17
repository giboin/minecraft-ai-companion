import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/brick_shape.dart';

IList<BrickShape> adaptBrickShapes(Object? response) => switch (response) {
  {'schema': {'bricks': final List<Object?> bricks}} =>
    bricks.map(_adaptBrick).nonNulls.toIList(),
  _ => const IList.empty(),
};

const _nameKey = 'name';

BrickShape? _adaptBrick(Object? json) => switch (json) {
  {_nameKey: final String name, 'args': final List<Object?> arguments} =>
    BrickShape(
      name: name,
      arguments: arguments.map(_adaptArgument).nonNulls.toIList(),
    ),
  _ => null,
};

BrickArgumentShape? _adaptArgument(Object? json) => switch (json) {
  {
    _nameKey: final String name,
    'kind': final String kind,
    'optional': final bool isOptional,
  } =>
    BrickArgumentShape(
      name: name,
      kind: BrickArgumentKind.values.asNameMap()[kind] ?? .word,
      isOptional: isOptional,
    ),
  _ => null,
};
