import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mindmine/modules/patterns/domain/models/pattern_problem.dart';
import 'package:mindmine/modules/patterns/domain/usecases/problems_at.dart';

const _width = PatternProblem(path: '/params/width', message: 'too wide');
const _widthMinimum = PatternProblem(
  path: '/params/width/min',
  message: 'below zero',
);
const _widthTwo = PatternProblem(path: '/params/width2', message: 'unknown');
const _problems = IListConst([_width, _widthMinimum, _widthTwo]);

void main() {
  group('isUnder', () {
    test('takes the path itself and the paths below it', () {
      expect(isUnder(_width, '/params/width'), isTrue);
      expect(isUnder(_widthMinimum, '/params/width'), isTrue);
    });

    test('does not take a path that only starts with the same letters', () {
      expect(isUnder(_widthTwo, '/params/width'), isFalse);
    });

    test('does not take a path above the problem', () {
      expect(isUnder(_width, '/params/width/min'), isFalse);
    });
  });

  test('problemsUnder keeps the problems under the path', () {
    expect(
      problemsUnder(_problems, '/params/width'),
      equals([_width, _widthMinimum]),
    );
    expect(problemsUnder(_problems, '/steps'), isEmpty);
  });

  group('problemText', () {
    test('joins the messages under the path, one a line', () {
      expect(
        problemText(_problems, '/params/width'),
        equals('too wide\nbelow zero'),
      );
    });

    test('gives nothing when no problem is under the path', () {
      expect(problemText(_problems, '/steps'), isNull);
      expect(problemText(const IList.empty(), '/params'), isNull);
    });
  });

  test('exactProblemText keeps the problems of the path only', () {
    expect(exactProblemText(_problems, '/params/width'), equals('too wide'));
    expect(exactProblemText(_problems, '/params'), isNull);
  });

  test('the path functions write the paths of the checker', () {
    expect(parameterPath('width'), equals('/params/width'));
    expect(parameterPath('width', 'min'), equals('/params/width/min'));
    expect(structurePath('house'), equals('/structures/house'));
    expect(boxesPath('house'), equals('/structures/house/boxes'));
    expect(basePath('house'), equals('/structures/house/base'));
    expect(argPath('width'), equals('/args/width'));
    expect(argsPath, equals('/args'));
    expect(
      below('/structures/house/boxes', 3),
      equals('/structures/house/boxes/3'),
    );
  });

  group('problemBox', () {
    PatternProblem at(String path) =>
        PatternProblem(path: path, message: 'wrong');

    test('reads the box of a problem on a box or below it', () {
      expect(problemBox(at('/structures/house/boxes/3')), equals(3));
      expect(problemBox(at('/structures/house/boxes/0/block')), equals(0));
    });

    test('gives nothing for a path that is not on a box', () {
      expect(problemBox(at('/structures/house/boxes')), isNull);
      expect(problemBox(at('/structures/house/boxes/top')), isNull);
      expect(problemBox(at('/structures/house/base')), isNull);
      expect(problemBox(at('/params/width')), isNull);
      expect(problemBox(at('')), isNull);
    });
  });
}
