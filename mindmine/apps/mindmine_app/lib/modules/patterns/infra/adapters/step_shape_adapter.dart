import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';

const _nullType = 'null';
const _kindsByType = IMapConst<String, StepFieldKind>({
  'string': .text,
  'integer': .integer,
  'number': .number,
  'boolean': .flag,
});

const _stepTypeKey = 'type';
// ignore: mindmine_lints/avoid_comments, a workaround
// The number of whole trees of `obtain`: left out until the player knows it.
const _hiddenFields = ISetConst({_stepTypeKey, 'trees'});

IList<StepShape> adaptStepShapes(Object? response) => switch (response) {
  {'schema': {'steps': final List<Object?> steps}} =>
    steps.map(_adaptStepShape).nonNulls.toIList(),
  _ => const IList.empty(),
};

StepShape? _adaptStepShape(Object? json) => switch (json) {
  {'properties': {_stepTypeKey: {'const': final String type}}}
      when json is Map<String, Object?> =>
    StepShape(type: type, fields: _adaptFields(json)),
  _ => null,
};

IList<StepFieldShape> _adaptFields(Map<String, Object?> json) {
  final required = switch (json['required']) {
    final List<Object?> names => names.whereType<String>().toISet(),
    _ => const ISet<String>.empty(),
  };

  return switch (json['properties']) {
    final Map<String, Object?> properties =>
      properties.entries
          .where((property) => !_hiddenFields.contains(property.key))
          .map(
            (property) => _adaptField(
              property.key,
              property.value,
              isRequired: required.contains(property.key),
            ),
          )
          .toIList(),
    _ => const IList.empty(),
  };
}

StepFieldShape _adaptField(
  String name,
  Object? json, {
  required bool isRequired,
}) {
  final variants = switch (json) {
    {'anyOf': final List<Object?> anyOf} => anyOf,
    _ => [json],
  };
  final isNullable = variants.any(
    (variant) => switch (variant) {
      {_stepTypeKey: _nullType} => true,
      _ => false,
    },
  );
  final present = variants
      .where((variant) => variant is! Map || variant[_stepTypeKey] != _nullType)
      .toList();
  final choices = present
      .map(
        (variant) => switch (variant) {
          {'const': final String choice} => choice,
          _ => null,
        },
      )
      .nonNulls
      .toIList();

  return StepFieldShape(
    name: name,
    kind: _kindOf(present, hasChoices: choices.isNotEmpty),
    choices: choices,
    isNullable: isNullable,
    isRequired: isRequired,
  );
}

StepFieldKind _kindOf(Iterable<Object?> variants, {required bool hasChoices}) {
  if (hasChoices) return .choice;

  return switch (variants) {
    [{_stepTypeKey: final String type}] => _kindsByType[type] ?? .other,
    _ => .other,
  };
}
