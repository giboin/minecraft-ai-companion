import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/brick_shape.dart';
import 'package:mindmine/modules/patterns/infra/adapters/script_edits.dart';

const _place = BrickShape(
  name: 'place',
  arguments: IListConst([
    BrickArgumentShape(name: 'block', kind: .name, isOptional: false),
    BrickArgumentShape(name: 'at', kind: .place, isOptional: false),
  ]),
);
const _say = BrickShape(
  name: 'say',
  arguments: IListConst([
    BrickArgumentShape(name: 'text', kind: .text, isOptional: false),
  ]),
);

void main() {
  test('reads a place as one mark or as three numbers', () {
    expect(
      lineArguments('place torch @door', _place),
      equals(['torch', '@door']),
    );
    expect(
      lineArguments('place torch 1 2 3', _place),
      equals(['torch', '1 2 3']),
    );
  });

  test('takes the rest of the line for a text', () {
    expect(lineArguments('say I am here', _say), equals(['I am here']));
  });

  test('writes a line from its brick and its arguments', () {
    expect(lineOf('place', IList(const ['torch', ' '])), equals('place torch'));
    expect(brickOfLine('  say hello'), equals('say'));
  });

  test('keeps the spaces of an argument the player types', () {
    expect(lineOf('say', IList(const ['hello '])), equals('say hello '));
  });

  test('shows an argument only once the ones before it are given', () {
    expect(shownArgumentCount(_place, const IList.empty()), equals(1));
    expect(shownArgumentCount(_place, IList(const ['torch'])), equals(2));
    expect(
      shownArgumentCount(_place, IList(const ['torch', '@gate'])),
      equals(2),
    );
    expect(shownArgumentCount(_place, IList(const [' ', '@gate'])), equals(1));
  });

  test('writes no argument after an empty one', () {
    expect(
      lineOf('craft', IList(const ['bread', '', '@table'])),
      equals('craft bread'),
    );
  });

  test('reads the kind of a goal from its keys', () {
    for (final kind in ScriptGoalKind.values) {
      expect(scriptGoalKindOf(newScriptGoal(kind)), equals(kind));
    }
  });

  test('types the numbers of a goal', () {
    final goal = withScriptGoalText(newScriptGoal(.creatures), .within, ' 5 ');

    expect(goal['within'], equals(5));
    expect(scriptGoalText(goal, .within), equals('5'));
    expect(
      expectedBlocksOf(withExpectedBlocks(goal, IList(const ['farmland']))),
      equals(['farmland']),
    );
  });
}
