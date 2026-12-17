import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/l10n/l10n.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/problem_cause.dart';
import 'package:mindmine/modules/patterns/view/problems/problem_texts.dart';

final _l10n = lookupAppLocalizations(const Locale('en'));

const _unknown = 'unknown';

String _other(String text, Enum kind) => text.replaceAll(_unknown, kind.name);

PatternProblem _problem(ProblemCause cause) =>
    PatternProblem(path: '/steps/0', message: 'from the bot', cause: cause);

void main() {
  group('problemText', () {
    test('words a name that the bot does not know, with the close names', () {
      expect(
        _problem(
          UnknownName(
            name: 'stone_axee',
            expected: .item,
            known: ['stone_axe'].lock,
          ),
        ).text(_l10n),
        equals('"stone_axee" is not an item. Close names: stone_axe.'),
      );
    });

    test('says that an item is not a block', () {
      expect(
        _problem(
          const UnknownName(
            name: 'stick',
            expected: .block,
            actual: .item,
            known: IListConst([]),
          ),
        ).text(_l10n),
        equals('"stick" is an item, not a block.'),
      );
    });

    test('gives the possible names of a field', () {
      expect(
        _problem(
          UnknownName(
            name: 'gate',
            expected: .mark,
            known: ['door', 'bed'].lock,
          ),
        ).text(_l10n),
        equals('"gate" is not a mark. Possible: door, bed.'),
      );
    });

    test('adds the values of the parameters', () {
      expect(
        PatternProblem(
          path: '/params/width/max',
          message: 'from the bot',
          cause: const TooBig(structure: 'pen', limit: .cells, max: 600),
          values: {'width': '64'}.lock,
        ).text(_l10n),
        equals(
          'With width 64: "pen" has too many blocks: '
          'the bot puts down 600 at most.',
        ),
      );
    });

    test('words the problem of a called pattern', () {
      expect(
        _problem(
          const InPattern(
            pattern: 'pen',
            problem: PatternProblem(
              path: '/args',
              message: 'no width',
              cause: MissingValue(parameter: 'width'),
            ),
          ),
        ).text(_l10n),
        equals('In "pen": Give a value to "width": it has no default value.'),
      );
    });

    test('says who has the name already', () {
      expect(
        _problem(const NameTaken(name: 'farm', agentName: 'andy')).text(_l10n),
        equals('A pattern "farm" exists already for andy.'),
      );
      expect(
        _problem(const NameTaken(name: 'farm', agentName: null)).text(_l10n),
        equals('A pattern "farm" exists already for all the bots.'),
      );
    });

    test('names the parameter of a wrong value', () {
      expect(
        _problem(
          const OutOfRange(value: 99, min: 1, max: 16, parameter: 'width'),
        ).text(_l10n),
        equals('"width": 99 is not between 1 and 16.'),
      );
      expect(
        _problem(const WrongType(expected: .choice, parameter: 'crop'))
            .text(_l10n),
        equals('"crop": The value must be one of the choices.'),
      );
    });

    test('has a wording for each kind of name and of value', () {
      for (final l10n in [_l10n, lookupAppLocalizations(const Locale('fr'))]) {
        for (final kind in NameKind.values) {
          expect(
            l10n.problemUnknownName('x', kind.name),
            isNot(equals(_other(l10n.problemUnknownName('x', _unknown), kind))),
          );
        }
        for (final kind in ValueKind.values) {
          expect(
            l10n.problemWrongType(kind.name),
            isNot(equals(_other(l10n.problemWrongType(_unknown), kind))),
          );
        }
        expect(
          l10n.problemTooBig('pen', SizeLimit.cells.name, '1'),
          isNot(equals(l10n.problemTooBig('pen', SizeLimit.reach.name, '1'))),
        );
      }
    });

    test('shows the message of the bot for a problem with no cause', () {
      expect(
        _problem(const UntypedCause()).text(_l10n),
        equals('from the bot'),
      );
    });
  });

  test('a list of problems puts one problem a line, and nothing for none', () {
    expect(
      [
        _problem(const UntypedCause()),
        _problem(const NotBuilt(structure: 'pen')),
      ].text(_l10n),
      equals('from the bot\nNo step builds "pen". Add a structure step.'),
    );
    expect(const <PatternProblem>[].text(_l10n), isNull);
  });
}
