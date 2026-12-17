import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';

const _ifCarriedKey = 'if_carried';
const _argumentsKey = 'args';
const _patternKey = 'pattern';
const _enchantmentsKey = 'enchantments';
const _boxesKey = 'boxes';
const _itemKey = 'item';
const callStepType = 'do';
const scriptStepType = 'script';

enum StepFieldUse { calledPattern, enchantments, zones, value }

String? ifCarriedOf(StepDocument step) => switch (step[_ifCarriedKey]) {
  final String item => item,
  _ => null,
};

StepDocument withIfCarried(StepDocument step, String? item) =>
    item == null ? step.remove(_ifCarriedKey) : step.add(_ifCarriedKey, item);

bool isHiddenInSummary(String key) => key == _ifCarriedKey;

StepFieldUse fieldUseOf(StepDocument step, StepFieldShape field) =>
    switch ((field.name, field.kind)) {
      (_patternKey, _) when step[stepTypeKey] == callStepType => .calledPattern,
      (_enchantmentsKey, .other) => .enchantments,
      (_boxesKey, .other) => .zones,
      _ => .value,
    };

Iterable<StepFieldShape> shownFieldsOf(
  StepDocument step,
  Iterable<StepFieldShape> fields,
) => fields.where(
  (field) => step[stepTypeKey] != callStepType || field.name != _argumentsKey,
);

String? calledPatternOf(StepDocument step) => switch (step[_patternKey]) {
  final String name when name.isNotEmpty => name,
  _ => null,
};

IMap<String, Object?> argumentsOf(StepDocument step) =>
    switch (step[_argumentsKey]) {
      final Map<String, Object?> arguments => arguments.lock,
      _ => const IMap.empty(),
    };

StepDocument withArgument(StepDocument step, String name, Object? value) {
  final arguments = value == null
      ? argumentsOf(step).remove(name)
      : argumentsOf(step).add(name, value);

  return step.add(_argumentsKey, arguments.unlock);
}

StepDocument withCalledPattern(StepDocument step, String name) =>
    step.add(_patternKey, name).add(_argumentsKey, const <String, Object?>{});

String enchantedItemOf(StepDocument step) => fieldText(step, _itemKey);

IList<String> enchantmentsOf(StepDocument step) =>
    switch (step[_enchantmentsKey]) {
      final List<Object?> values => values.whereType<String>().toIList(),
      _ => const IList.empty(),
    };

StepDocument withEnchantments(StepDocument step, IList<String> values) =>
    step.add(_enchantmentsKey, values.unlock);

int zoneCountOf(StepDocument step) => switch (step[_boxesKey]) {
  final List<Object?> boxes => boxes.length,
  _ => 0,
};
