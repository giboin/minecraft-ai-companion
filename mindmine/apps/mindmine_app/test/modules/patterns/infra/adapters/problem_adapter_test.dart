import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/models/problem_cause.dart';
import 'package:mindmine/modules/patterns/infra/adapters/problem_adapter.dart';

ProblemCause? _causeOf(Map<String, Object?> fields) =>
    adaptProblem({'path': '/steps/0', 'message': 'text', ...fields})?.cause;

void main() {
  group('adaptProblem', () {
    test('reads a name the bot does not know', () {
      expect(
        _causeOf({
          'code': 'unknown_name',
          'name': 'stone_axe',
          'expected': 'block',
          'actual': 'item',
          'known': ['stone', 'cobblestone'],
        }),
        equals(
          UnknownName(
            name: 'stone_axe',
            expected: .block,
            actual: .item,
            known: ['stone', 'cobblestone'].lock,
          ),
        ),
      );
    });

    test('reads the other codes of the bot', () {
      expect(
        _causeOf({
          'code': 'invalid_choice',
          'value': 'oak',
          'choices': ['wheat'],
        }),
        equals(InvalidChoice(value: 'oak', choices: ['wheat'].lock)),
      );
      expect(
        _causeOf({'code': 'out_of_range', 'value': 64, 'min': 3, 'max': 15}),
        equals(const OutOfRange(value: 64, min: 3, max: 15)),
      );
      expect(
        _causeOf({'code': 'wrong_type', 'value': 'big', 'expected': 'number'}),
        equals(const WrongType(expected: .number)),
      );
      expect(
        _causeOf({'code': 'missing_value', 'parameter': 'width'}),
        equals(const MissingValue(parameter: 'width')),
      );
      expect(
        _causeOf({
          'code': 'calls_itself',
          'chain': ['farm', 'pen', 'farm'],
        }),
        equals(CallsItself(chain: ['farm', 'pen', 'farm'].lock)),
      );
      expect(
        _causeOf({
          'code': 'too_big',
          'structure': 'pen',
          'limit': 'cells',
          'max': 600,
        }),
        equals(const TooBig(structure: 'pen', limit: .cells, max: 600)),
      );
      expect(
        _causeOf({'code': 'not_built', 'structure': 'pen'}),
        equals(const NotBuilt(structure: 'pen')),
      );
      expect(
        _causeOf({'code': 'name_taken', 'name': 'farm', 'bot': 'andy'}),
        equals(const NameTaken(name: 'farm', agentName: 'andy')),
      );
      expect(
        _causeOf({'code': 'name_taken', 'name': 'farm', 'bot': null}),
        equals(const NameTaken(name: 'farm', agentName: null)),
      );
    });

    test('reads the parameter of a wrong value', () {
      expect(
        _causeOf({
          'code': 'out_of_range',
          'parameter': 'width',
          'value': 99,
          'min': 1,
          'max': 16,
        }),
        equals(
          const OutOfRange(value: 99, min: 1, max: 16, parameter: 'width'),
        ),
      );
      expect(
        _causeOf({
          'code': 'invalid_choice',
          'parameter': 'crop',
          'value': 'oak',
          'choices': ['wheat'],
        }),
        equals(
          InvalidChoice(
            value: 'oak',
            choices: ['wheat'].lock,
            parameter: 'crop',
          ),
        ),
      );
    });

    test('reads a problem of a called pattern with its own problem', () {
      expect(
        _causeOf({
          'code': 'in_pattern',
          'pattern': 'pen',
          'problem': {
            'path': '/args',
            'code': 'missing_value',
            'parameter': 'width',
            'message': 'no width',
          },
        }),
        equals(
          const InPattern(
            pattern: 'pen',
            problem: PatternProblem(
              path: '/args',
              message: 'no width',
              cause: MissingValue(parameter: 'width'),
            ),
          ),
        ),
      );
    });

    test('keeps only the message of a code it does not know', () {
      expect(_causeOf({'code': 'refused'}), equals(const UntypedCause()));
      expect(_causeOf({'code': 'new_code'}), equals(const UntypedCause()));
      expect(_causeOf({}), equals(const UntypedCause()));
      expect(
        _causeOf({
          'code': 'unknown_name',
          'name': 'x',
          'expected': 'planet',
          'known': <Object?>[],
        }),
        equals(const UntypedCause()),
      );
      expect(
        _causeOf({'code': 'out_of_range', 'value': '64'}),
        equals(const UntypedCause()),
      );
    });

    test('reads the values of the parameters as texts', () {
      expect(
        adaptProblem({
          'path': '/params/width/max',
          'message': 'text',
          'with': {'width': 64, 'roof': true},
        })?.values,
        equals({'width': '64', 'roof': 'true'}.lock),
      );
    });

    test('drops a problem with no path or no message', () {
      expect(adaptProblem({'message': 'text'}), isNull);
      expect(adaptProblem('text'), isNull);
      expect(
        adaptProblems([
          {'path': '/', 'message': 'text'},
          4,
        ]),
        equals([const PatternProblem(path: '/', message: 'text')]),
      );
      expect(adaptProblems(null), isEmpty);
    });
  });
}
