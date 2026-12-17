import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/brick_shape.dart';
import 'package:mindmine/modules/patterns/infra/adapters/pattern_document_edits.dart';

enum ScriptGoalKind { item, block, creatures }

enum ScriptGoalField {
  count('count'),
  item('has'),
  block('block'),
  blocks('is'),
  creatures('creatures'),
  near('near'),
  within('within');

  const ScriptGoalField(this.key);

  final String key;
}

const _ensuresKey = 'ensures';
const _linesKey = 'do';
const _markReference = '@';
const _placeWords = 3;
const _wordSeparator = ' ';
const _noText = '';

typedef ScriptGoal = IMap<String, Object?>;

ScriptGoal scriptGoalOf(StepDocument step) => switch (step[_ensuresKey]) {
  final Map<String, Object?> goal => goal.lock,
  _ => const IMap.empty(),
};

ScriptGoalKind scriptGoalKindOf(ScriptGoal goal) => switch ((
  goal.containsKey(ScriptGoalField.creatures.key),
  goal.containsKey(ScriptGoalField.block.key),
)) {
  (true, _) => .creatures,
  (false, true) => .block,
  (false, false) => .item,
};

ScriptGoal newScriptGoal(ScriptGoalKind kind) => switch (kind) {
  .item => const IMapConst({'has': _noText, 'count': 1}),
  .block => const IMapConst({'block': _markReference, 'is': <Object?>[]}),
  .creatures => const IMapConst({
    'creatures': _noText,
    'near': _markReference,
    'within': 3,
    'count': 1,
  }),
};

String scriptGoalText(ScriptGoal goal, ScriptGoalField field) =>
    switch (goal[field.key]) {
      null => _noText,
      final value => '$value',
    };

ScriptGoal withScriptGoalText(
  ScriptGoal goal,
  ScriptGoalField field,
  String text,
) => goal.add(field.key, switch (field) {
  .count || .within => int.tryParse(text.trim()) ?? text.trim(),
  .item || .block || .blocks || .creatures || .near => text.trim(),
});

IList<String> expectedBlocksOf(ScriptGoal goal) =>
    switch (goal[ScriptGoalField.blocks.key]) {
      final List<Object?> blocks => blocks.whereType<String>().toIList(),
      _ => const IList.empty(),
    };

ScriptGoal withExpectedBlocks(ScriptGoal goal, IList<String> blocks) =>
    goal.add(ScriptGoalField.blocks.key, blocks.unlock);

StepDocument withScriptGoal(StepDocument step, ScriptGoal goal) =>
    step.add(_ensuresKey, goal.unlock);

IList<String> scriptLinesOf(StepDocument step) => switch (step[_linesKey]) {
  final List<Object?> lines => lines.whereType<String>().toIList(),
  _ => const IList.empty(),
};

StepDocument withScriptLines(StepDocument step, IList<String> lines) =>
    step.add(_linesKey, lines.unlock);

String brickOfLine(String line) =>
    line.trim().split(_wordSeparator).firstOrNull ?? _noText;

IList<String> lineArguments(String line, BrickShape brick) {
  final words = line
      .trim()
      .split(_wordSeparator)
      .where((word) => word.isNotEmpty)
      .skip(1)
      .toIList();

  return brick.arguments.fold((taken: 0, values: const IList<String>.empty()), (
    read,
    argument,
  ) {
    final rest = words.skip(read.taken);
    final count = switch ((argument.kind, rest.firstOrNull)) {
      (.text, _) => rest.length,
      (.place, final word?) when !isMarkReference(word) => _placeWords,
      _ => 1,
    };

    return (
      taken: read.taken + count,
      values: read.values.add(rest.take(count).join(_wordSeparator)),
    );
  }).values;
}

String lineOf(String brick, IList<String> arguments) => [
  brick,
  ...arguments.takeWhile((argument) => argument.trim().isNotEmpty),
].join(_wordSeparator);

int shownArgumentCount(BrickShape brick, IList<String> arguments) => brick
    .arguments
    .indexed
    .takeWhile(
      (entry) =>
          entry.$1 == 0 ||
          (arguments.getOrNull(entry.$1 - 1) ?? _noText).trim().isNotEmpty,
    )
    .length;

String markReference(String name) => '$_markReference$name';

bool isMarkReference(String value) => value.startsWith(_markReference);
